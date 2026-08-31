/**
 * Web Push client flow — subscribe / unsubscribe / re-sync a device.
 *
 * Every optional Web API (Notification, navigator.serviceWorker, PushManager via
 * `registration.pushManager`) is reached only behind a `can.webPush()` guard (or a
 * `typeof` check) — never raw. The VAPID public key is the publishable half and
 * comes from `VITE_VAPID_PUBLIC_KEY`; the private key lives only in the send-push
 * Edge Function.
 *
 * TRUTH MODEL (this is the whole point of this module)
 * ----------------------------------------------------
 * "Notifications are on" is NOT `Notification.permission === 'granted'`. Permission
 * is one of three independent facts:
 *
 *   1. OS/browser permission — grantable by the member, and NOT revocable by us.
 *   2. A live `PushSubscription` in this browser (survives reloads, can be pruned
 *      by the browser, and disappears on reinstall).
 *   3. A row in `public.push_subscriptions` for THIS member and THIS endpoint —
 *      the only thing send-push can actually deliver to.
 *
 * Push arrives only when all three hold. The old code reported state from (1)
 * alone, so a member whose row was missing (see below) saw «مفعّلة» forever and
 * never got a push, and "turn it off" could never change the displayed state.
 *
 * WHY A ROW GOES MISSING
 *   • The old registration was a PostgREST upsert `on conflict (endpoint)` that
 *     never set `member_id`; when the endpoint row belonged to a previous
 *     member/session, RLS rejected the update outright ("new row violates
 *     row-level security policy (USING expression)") — the member ended up with no
 *     endpoint row at all. Registration now goes through the
 *     `upsert_push_subscription` RPC, which sets the owner from `auth.uid()` on
 *     both branches (see migration 20260831130551).
 *   • send-push prunes endpoints the push service reports as 404/410. The browser
 *     may still hand back that dead subscription forever, so nothing ever
 *     recreated the row — `syncPushSubscription()` now detects exactly that case
 *     (we registered this endpoint before, the row is gone) and rotates the
 *     subscription instead of re-registering a corpse.
 *
 * `syncPushSubscription()` runs on every app launch when permission is already
 * granted: cheap, idempotent, and it NEVER prompts.
 */

import { can } from '~/lib/capabilities';
import { supabase } from '~/lib/supabase/client';
import { pushSubscriptionInputSchema, type PushSubscriptionInput } from './schema';

export type { PushSubscriptionInput, PushSubscriptionRow } from './schema';

/** Why a subscribe attempt didn't end with a live, recorded subscription. */
export type PushFailure = 'unsupported' | 'denied' | 'no-service-worker' | 'failed';

export interface SubscribeResult {
  ok: boolean;
  reason?: PushFailure;
}

export interface UnsubscribeResult {
  ok: boolean;
  reason?: Extract<PushFailure, 'unsupported' | 'failed'>;
}

/**
 * The honest state of push on this device:
 *   • `unsupported` — no Web Push here (or, on iOS, not an installed PWA).
 *   • `denied`      — OS permission is blocked; we cannot re-prompt.
 *   • `on`          — live browser subscription AND a row for this member.
 *   • `off`         — no live subscription for us (permission may still be granted).
 *   • `unknown`     — we couldn't reach the DB (or the service worker) to check.
 */
export type PushState = 'unsupported' | 'denied' | 'on' | 'off' | 'unknown';

export interface PushStatus {
  state: PushState;
  /** The raw OS permission, so the UI can explain «الإذن باقي معطى». */
  permission: NotificationPermission;
}

/** Is Web Push usable on this device/browser? Delegates to the capability gate. */
export function pushSupported(): boolean {
  return can.webPush();
}

/** Current notification permission, or 'default' when the API is unavailable. */
export function getPermission(): NotificationPermission {
  if (!can.webPush()) return 'default';
  return Notification.permission;
}

/** Standard VAPID applicationServerKey conversion (URL-safe base64 → Uint8Array). */
export function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(normalized);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

// --- last-registered endpoint -----------------------------------------------
// We remember the endpoint we successfully recorded, for two reasons:
//   • unsubscribe can still delete the DB row when the browser subscription has
//     already vanished (the old code returned early and orphaned the row, so the
//     member kept receiving pushes they had just turned off), and
//   • sync can tell "server pruned my dead endpoint" apart from "first run".
// localStorage is baseline on every target browser, but it throws in some
// privacy modes — every access is wrapped.

const LAST_ENDPOINT_KEY = 'diwaniya:push:endpoint';

function readLastEndpoint(): string | null {
  try {
    return localStorage.getItem(LAST_ENDPOINT_KEY);
  } catch {
    return null;
  }
}

function writeLastEndpoint(endpoint: string | null): void {
  try {
    if (endpoint === null) localStorage.removeItem(LAST_ENDPOINT_KEY);
    else localStorage.setItem(LAST_ENDPOINT_KEY, endpoint);
  } catch {
    // Non-fatal: it's a hint, never a source of truth.
  }
}

// --- service worker / subscription plumbing ---------------------------------

/**
 * `navigator.serviceWorker.ready` never settles when no service worker is
 * registered — which is exactly the case in `pnpm dev` (the SW is a production
 * concern, see vite.config.ts). Awaiting it raw would hang the settings row and
 * the launch sync forever, so every caller gets a bounded wait and a `null` it
 * can report honestly.
 */
async function swRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!can.webPush()) return null;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

/** Turn a PushSubscription into the RPC's write surface, or null if malformed. */
function toInput(subscription: PushSubscription): PushSubscriptionInput | null {
  const json = subscription.toJSON();
  const parsed = pushSubscriptionInputSchema.safeParse({
    endpoint: json.endpoint,
    p256dh: json.keys?.p256dh,
    auth: json.keys?.auth,
    ua: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 512) : null,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Record this device's subscription against the CURRENT member.
 *
 * Goes through the security-definer `upsert_push_subscription` RPC: it sets
 * `member_id` from `auth.uid()` on the insert AND the endpoint-conflict path, so a
 * row left behind by another member/session on this device is reclaimed instead of
 * being rejected by RLS. Returns whether the row is now ours.
 */
async function recordSubscription(subscription: PushSubscription): Promise<boolean> {
  const input = toInput(subscription);
  if (!input) return false;

  const { error } = await supabase.rpc('upsert_push_subscription', {
    p_endpoint: input.endpoint,
    p_p256dh: input.p256dh,
    p_auth: input.auth,
    ...(input.ua === null ? {} : { p_ua: input.ua }),
  });

  if (error) return false;
  writeLastEndpoint(input.endpoint);
  return true;
}

/** Does the current member own a row for this endpoint? (RLS scopes the read.) */
async function hasRowFor(endpoint: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('endpoint')
    .eq('endpoint', endpoint)
    .maybeSingle();
  if (error) return null;
  return data !== null;
}

/** Create a browser subscription (assumes permission is already granted). */
async function createSubscription(
  registration: ServiceWorkerRegistration,
): Promise<PushSubscription | null> {
  const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!vapidPublicKey) return null;
  try {
    return await registration.pushManager.subscribe({
      userVisibleOnly: true,
      // .buffer is a plain ArrayBuffer here; cast satisfies the BufferSource type.
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer,
    });
  } catch {
    return null;
  }
}

// --- public API --------------------------------------------------------------

/**
 * The real state of push on this device — browser subscription AND DB row, not
 * permission. Never prompts. Safe to call from a `createResource`.
 */
export async function getPushStatus(): Promise<PushStatus> {
  if (!can.webPush()) return { state: 'unsupported', permission: 'default' };

  const permission = Notification.permission;
  if (permission === 'denied') return { state: 'denied', permission };

  const registration = await swRegistration();
  if (!registration) return { state: 'unknown', permission };

  let subscription: PushSubscription | null = null;
  try {
    subscription = await registration.pushManager.getSubscription();
  } catch {
    return { state: 'unknown', permission };
  }
  if (!subscription) return { state: 'off', permission };

  const owned = await hasRowFor(subscription.endpoint);
  if (owned === null) return { state: 'unknown', permission };
  return { state: owned ? 'on' : 'off', permission };
}

/**
 * Full subscribe flow: guard → request permission → service worker →
 * pushManager.subscribe (or reuse) → record the row for this member.
 */
export async function subscribeToPush(): Promise<SubscribeResult> {
  if (!can.webPush()) return { ok: false, reason: 'unsupported' };

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };

  if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) return { ok: false, reason: 'failed' };

  try {
    const registration = await swRegistration();
    if (!registration) return { ok: false, reason: 'no-service-worker' };

    // Reuse an existing subscription if the device already has one.
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await createSubscription(registration));
    if (!subscription) return { ok: false, reason: 'failed' };

    const recorded = await recordSubscription(subscription);
    return recorded ? { ok: true } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * Unsubscribe this device: drop the browser subscription AND every DB row we can
 * attribute to it (the live endpoint plus the last one we recorded, which is the
 * only handle left when the browser has already dropped the subscription).
 *
 * Non-throwing by design — but it now REPORTS failure so the UI can say so
 * instead of pretending the member turned notifications off.
 */
export async function unsubscribeFromPush(): Promise<UnsubscribeResult> {
  if (!can.webPush()) return { ok: false, reason: 'unsupported' };

  try {
    const registration = await swRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;

    const endpoints = new Set<string>();
    if (subscription) endpoints.add(subscription.endpoint);
    const remembered = readLastEndpoint();
    if (remembered) endpoints.add(remembered);

    if (subscription) {
      // If the browser refuses to drop it we must not claim success: the device
      // would keep an endpoint the member believes is gone.
      const dropped = await subscription.unsubscribe();
      if (!dropped) return { ok: false, reason: 'failed' };
    }

    if (endpoints.size > 0) {
      const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .in('endpoint', [...endpoints]);
      if (error) return { ok: false, reason: 'failed' };
    }

    writeLastEndpoint(null);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * Launch-time self-heal. Called once per app launch (the `_app` shell) for a
 * signed-in member. Cheap, idempotent, and it NEVER prompts — if permission isn't
 * already granted we do nothing at all.
 *
 * Cases it repairs:
 *   • row missing because the old endpoint-conflict upsert was rejected by RLS →
 *     re-record through the RPC, which reclaims ownership.
 *   • row missing because send-push pruned this endpoint as 404/410 while the
 *     browser still hands it back → rotate to a fresh subscription, then record.
 *   • permission granted but no browser subscription (PWA reinstalled, browser
 *     dropped it) → create one silently and record it.
 */
export async function syncPushSubscription(): Promise<PushStatus> {
  if (!can.webPush()) return { state: 'unsupported', permission: 'default' };

  const permission = Notification.permission;
  // Never prompt from a launch effect: 'default' and 'denied' are left untouched.
  if (permission !== 'granted') {
    return { state: permission === 'denied' ? 'denied' : 'off', permission };
  }

  try {
    const registration = await swRegistration();
    if (!registration) return { state: 'unknown', permission };

    let subscription = await registration.pushManager.getSubscription();

    if (subscription) {
      const owned = await hasRowFor(subscription.endpoint);
      if (owned === null) return { state: 'unknown', permission };

      if (owned) {
        writeLastEndpoint(subscription.endpoint);
        return { state: 'on', permission };
      }

      // No row for a subscription we had already recorded → send-push pruned it as
      // gone (404/410). Re-recording the same dead endpoint would just get pruned
      // again, so rotate the subscription first.
      if (readLastEndpoint() === subscription.endpoint) {
        if (await subscription.unsubscribe()) {
          writeLastEndpoint(null);
          subscription = null;
        }
      }
    }

    subscription ??= await createSubscription(registration);
    if (!subscription) return { state: 'off', permission };

    const recorded = await recordSubscription(subscription);
    return { state: recorded ? 'on' : 'unknown', permission };
  } catch {
    return { state: 'unknown', permission };
  }
}
