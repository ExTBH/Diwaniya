/**
 * Web Push client flow — subscribe / unsubscribe a device.
 *
 * Every optional Web API (Notification, navigator.serviceWorker, PushManager via
 * `registration.pushManager`) is reached only behind a `can.webPush()` guard (or a
 * `typeof` check) — never raw. The VAPID public key is the publishable half and
 * comes from `VITE_VAPID_PUBLIC_KEY`; the private key lives only in the send-push
 * Edge Function.
 *
 * The subscription is upserted into `public.push_subscriptions` (RLS: a member may
 * insert/update only their own rows; `member_id` defaults to `auth.uid()` server-
 * side, so we never send it from the client). `endpoint` is UNIQUE → onConflict.
 */

import { can } from '~/lib/capabilities';
import { supabase } from '~/lib/supabase/client';

export interface SubscribeResult {
  ok: boolean;
  reason?: 'unsupported' | 'denied' | 'failed';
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

/**
 * Full subscribe flow: guard → request permission → get SW registration →
 * pushManager.subscribe → upsert into push_subscriptions.
 */
export async function subscribeToPush(): Promise<SubscribeResult> {
  if (!can.webPush()) {
    return { ok: false, reason: 'unsupported' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, reason: 'denied' };
  }

  const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (!vapidPublicKey) {
    return { ok: false, reason: 'failed' };
  }

  try {
    const registration = await navigator.serviceWorker.ready;

    // Reuse an existing subscription if the device already has one.
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        // .buffer is a plain ArrayBuffer here; cast satisfies the BufferSource type.
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer,
      }));

    const json = subscription.toJSON();
    const endpoint = json.endpoint;
    const p256dh = json.keys?.p256dh;
    const auth = json.keys?.auth;

    if (!endpoint || !p256dh || !auth) {
      return { ok: false, reason: 'failed' };
    }

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : null;

    // member_id defaults to auth.uid() server-side and is locked by RLS, so it is
    // deliberately omitted from the insert surface. endpoint is UNIQUE → upsert.
    const { error } = await supabase
      .from('push_subscriptions')
      .upsert({ endpoint, p256dh, auth, ua }, { onConflict: 'endpoint' });

    if (error) {
      return { ok: false, reason: 'failed' };
    }

    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Unsubscribe this device: drop the browser subscription and the DB row. */
export async function unsubscribeFromPush(): Promise<void> {
  if (!can.webPush()) return;

  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;

    const endpoint = subscription.endpoint;
    await subscription.unsubscribe();
    await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  } catch {
    // Best-effort: a failed unsubscribe must not throw into the caller's UI.
  }
}
