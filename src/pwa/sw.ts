/// <reference lib="webworker" />
import { cleanupOutdatedCaches, PrecacheController, PrecacheRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { SW_PURGE_AND_REPRECACHE, SW_SKIP_WAITING, type SwPurgeResult } from './messages';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

// --- Precache (offline shell) ---------------------------------------------
self.skipWaiting();
cleanupOutdatedCaches();

// An explicit PrecacheController instead of `precacheAndRoute()` — that helper
// hides the controller inside a module singleton, and the hard-refresh path below
// needs a handle on its URL→cache-key map and cache name to refill the precache on
// demand. `precache()` registers the install/activate listeners itself, so the
// offline behaviour is otherwise exactly what `precacheAndRoute()` gave us.
const precacheController = new PrecacheController();
precacheController.precache(self.__WB_MANIFEST);
registerRoute(new PrecacheRoute(precacheController));

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// --- Hard refresh (see src/lib/pwa/hardRefresh.ts) -------------------------
// The app's second-stage pull-to-refresh asks for a genuinely clean slate, so a
// new deploy can be picked up without deleting and reinstalling the PWA.
//
// The refill happens HERE rather than in the page on purpose: deleting the
// precache from the page would leave this worker routing to an empty cache — the
// app would silently lose offline support until some future deploy shipped a new
// worker. Doing it in the worker means the app is offline-ready again by the time
// the page reloads.
//
// It refills IN PLACE (overwrite each entry, then evict what's no longer in the
// manifest) rather than delete-then-refill, so a refill that dies halfway — flaky
// cellular — degrades to a partially-fresh cache instead of no cache at all.
// Every response is fetched with `cache: 'reload'` so the browser's HTTP cache
// can't hand back the very bytes we're trying to get rid of.
//
// (`PrecacheController.install()` is NOT usable here: PrecacheStrategy only writes
// to the cache when `event.type === 'install'`, so from a message event it quietly
// fetches and caches nothing. Hence the explicit refill below, off the controller's
// public URL→cache-key map.)
//
// Note: only CacheStorage is touched. localStorage (which holds the last recorded
// push endpoint) and the push subscription (which belongs to the registration) are
// deliberately left alone.

/** Run `task` over `items`, at most `limit` in flight. */
async function pool<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) {
      const item = items[i];
      if (item !== undefined) await task(item);
    }
  });
  await Promise.all(runners);
}

/** True when every precached URL came back fresh. */
async function purgeAndReprecache(): Promise<boolean> {
  const cacheName = precacheController.strategy.cacheName;

  // 1. Any other bucket is stale by definition — drop it whole.
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name !== cacheName).map((name) => caches.delete(name)));

  // 2. Refetch every manifest entry from the network, overwriting in place. The
  //    cache key (not the URL) is what PrecacheRoute looks up.
  const cache = await caches.open(cacheName);
  const entries = [...precacheController.getURLsToCacheKeys()];
  let ok = true;
  await pool(entries, 6, async ([url, cacheKey]) => {
    try {
      const response = await fetch(
        new Request(url, { cache: 'reload', credentials: 'same-origin' }),
      );
      if (!response.ok) {
        ok = false;
        return;
      }
      await cache.put(cacheKey, response);
    } catch {
      ok = false;
    }
  });

  // 3. Evict anything this worker's manifest no longer knows about.
  const expected = new Set(entries.map(([, cacheKey]) => cacheKey));
  for (const request of await cache.keys()) {
    if (!expected.has(request.url)) await cache.delete(request);
  }

  return ok;
}

self.addEventListener('message', (event) => {
  const type = (event.data as { type?: unknown } | null)?.type;

  if (type === SW_SKIP_WAITING) {
    void self.skipWaiting();
    return;
  }

  if (type !== SW_PURGE_AND_REPRECACHE) return;

  const port = event.ports[0];
  const reply = (result: SwPurgeResult): void => port?.postMessage(result);
  event.waitUntil(
    purgeAndReprecache().then(
      (ok) => reply({ ok }),
      () => reply({ ok: false }),
    ),
  );
});

// --- Web Push (receive side) ----------------------------------------------
// Dispatch is server-side only (the send-push Edge Function with the VAPID key).
self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {};
  const title = (data.title as string | undefined) ?? 'الديوانية';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body as string | undefined,
      icon: '/icons/pwa-192.png',
      badge: '/icons/pwa-192.png',
      dir: 'rtl',
      lang: 'ar',
      data: data.url ? { url: data.url } : undefined,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only open a same-origin relative path — never an attacker-controlled
  // absolute/external URL from the push payload (defense-in-depth alongside the
  // send-push function, which already restricts url to a relative path).
  const raw = (event.notification.data as { url?: string } | null)?.url;
  const url = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
  event.waitUntil(self.clients.openWindow(url));
});
