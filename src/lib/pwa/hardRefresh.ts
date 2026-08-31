/**
 * Hard refresh — "forget everything you cached and come back new".
 *
 * WHY THIS EXISTS
 * ---------------
 * The app is a precached, `clients.claim()`-ing PWA. In an installed standalone
 * window that never really navigates, a member could sit on a stale precache long
 * after a deploy — the only cure they had was deleting and reinstalling the PWA.
 * This is that cure, without the reinstall.
 *
 * WHAT IT DOES (in order, each step optional and skipped when unsupported)
 *   1. `registration.update()` — refetch the worker script, so a new deploy's
 *      worker is discovered right now instead of on some future cold start.
 *   2. If that produced an installing/waiting worker, tell it to `skipWaiting()`
 *      and wait for it to become the controller.
 *   3. Ask the ACTIVE worker to wipe CacheStorage and re-run its precache
 *      (`SW_PURGE_AND_REPRECACHE`). The worker does the wipe so the precache is
 *      refilled in the same step — see the comment in `src/pwa/sw.ts`. With no
 *      worker to talk to, the page wipes CacheStorage itself.
 *   4. `location.reload()` — always, even if every step above bailed. A reload is
 *      the one thing that is guaranteed to be available, and is exactly the
 *      lightweight refresh the first-stage pull already did.
 *
 * WHAT IT DELIBERATELY DOES NOT TOUCH
 *   • `localStorage` — holds the last recorded push endpoint (`lib/push`), the
 *     theme, and other small facts about this device. Wiping it would orphan the
 *     member's push row.
 *   • The service-worker registration / push subscription — `unregister()` would
 *     destroy the `PushSubscription`, so it is never called. After the reload the
 *     `_app` shell's launch-time `syncPushSubscription()` runs again; it is
 *     idempotent and never prompts.
 *
 * OFFLINE: when `navigator.onLine` is false we skip the purge entirely and just
 * reload — wiping a cache we cannot refill would turn the app into a blank screen.
 *
 * `#available`: every optional Web API here is behind a `can.*` gate from
 * `~/lib/capabilities`, with the plain reload as the graceful fallback.
 */
import { can } from '~/lib/capabilities';
import { SW_PURGE_AND_REPRECACHE, SW_SKIP_WAITING, type SwPurgeResult } from '~/pwa/messages';

/**
 * Every service-worker step is bounded: a wedged worker must never leave the
 * member staring at a spinner. Whatever hasn't finished by then, we reload anyway.
 */
const STEP_TIMEOUT_MS = 6000;
/** Re-precaching refetches the whole shell, so it gets a longer leash. */
const PURGE_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(onTimeout), ms);
    }),
  ]);
}

/** Wait for an `installing` worker to finish installing (or fail). */
function whenInstalled(worker: ServiceWorker): Promise<void> {
  return new Promise<void>((resolve) => {
    const onState = (): void => {
      if (worker.state === 'installing') return;
      worker.removeEventListener('statechange', onState);
      resolve();
    };
    worker.addEventListener('statechange', onState);
  });
}

/** Wait for the page's controller to be swapped for a new worker. */
function whenControllerChanges(): Promise<void> {
  return new Promise<void>((resolve) => {
    const onChange = (): void => {
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      resolve();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onChange);
  });
}

/**
 * Hand control to a freshly installed worker. Our worker calls `skipWaiting()` on
 * evaluation already, so this is belt-and-braces for the case where it ended up
 * parked in `waiting` anyway (a worker that was installed before this code shipped,
 * or a browser that raced the call).
 */
async function activateNewWorker(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.installing) {
    await withTimeout(whenInstalled(registration.installing), STEP_TIMEOUT_MS, undefined);
  }
  const waiting = registration.waiting;
  if (!waiting) return;
  const changed = whenControllerChanges();
  waiting.postMessage({ type: SW_SKIP_WAITING });
  await withTimeout(changed, STEP_TIMEOUT_MS, undefined);
}

/** Ask a worker to wipe + refill its caches. Resolves false if it can't/won't. */
function purgeViaWorker(worker: ServiceWorker): Promise<boolean> {
  const reply = new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event: MessageEvent<SwPurgeResult>): void => {
      channel.port1.close();
      resolve(event.data.ok);
    };
    worker.postMessage({ type: SW_PURGE_AND_REPRECACHE }, [channel.port2]);
  });
  return withTimeout(reply, PURGE_TIMEOUT_MS, false);
}

/**
 * Last-resort wipe from the page, for when there is no worker to delegate to (so
 * there is no precache to leave empty either).
 */
async function purgeFromPage(): Promise<void> {
  if (!can.cacheStorage()) return;
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
}

/** Steps 1–3. Never throws; the caller reloads regardless. */
async function purgeEverything(): Promise<void> {
  if (!can.serviceWorker()) {
    await purgeFromPage();
    return;
  }

  const registration = await withTimeout(
    navigator.serviceWorker.getRegistration(),
    STEP_TIMEOUT_MS,
    undefined,
  );

  if (!registration) {
    await purgeFromPage();
    return;
  }

  await withTimeout(
    registration.update().catch(() => undefined),
    STEP_TIMEOUT_MS,
    undefined,
  );
  await activateNewWorker(registration);

  const worker = navigator.serviceWorker.controller ?? registration.active;
  if (!worker) {
    await purgeFromPage();
    return;
  }

  // A worker predating this protocol will never reply; the timeout covers us and
  // the page-side wipe still gets the stale bytes out of the way.
  if (!(await purgeViaWorker(worker))) await purgeFromPage();
}

/**
 * Purge, update, reload. Always ends in a reload — resolve is never observed by
 * the caller because the page is gone by then.
 */
export async function hardRefresh(): Promise<void> {
  try {
    // `navigator.onLine` is baseline on every target; a false here is reliable
    // enough to refuse to throw away a cache we can't refill.
    if (navigator.onLine) await purgeEverything();
  } catch {
    // Nothing here is worth failing the refresh over.
  } finally {
    window.location.reload();
  }
}
