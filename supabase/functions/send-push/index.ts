// send-push — dispatch a Web Push to all of a member's registered devices.
//
// This is the ONLY place the VAPID private key lives. It is invoked two ways:
//
//   (a) by a DB webhook / pg_net AFTER INSERT on public.notifications — the body
//       is the Supabase webhook envelope { type:'INSERT', record:{...row} }, or
//       (when pg_net posts to_jsonb(new) directly) the bare notification row.
//   (b) directly, server-to-server, with { member_id, title, body, url }.
//
// It looks up the target member's push_subscriptions with the SERVICE ROLE
// (intentionally bypassing RLS — server-only fan-out), then sends each one a
// Web Push whose payload is JSON { title, body, url } to match what the service
// worker's `push` handler reads (src/pwa/sw.ts).
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are auto-injected by the
// edge runtime. VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT come from
// supabase/functions/.env locally (and configured env in prod). The private key
// is NEVER logged or returned.

import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

// Only the app's own origins may invoke this from a browser. Dispatch is
// server-to-server (pg_net / service role) in practice, but we keep CORS
// consistent with invite-member.
const ALLOWED_ORIGINS = new Set([
  'https://diwaniya.extbh.dev',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.has(origin) ? origin : 'null',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });
}

// A push_subscriptions row (the columns we read).
interface SubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// The notification fields we care about, however they arrive.
interface NotificationLike {
  member_id?: unknown;
  title?: unknown;
  body?: unknown;
  url?: unknown;
}

// Supabase DB-webhook envelope (INSERT) wraps the row under `record`.
interface WebhookEnvelope {
  type?: unknown;
  record?: NotificationLike;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A log-safe handle for an endpoint: its push-service host plus the last 8 chars.
 * Enough to correlate a delivery failure with a `push_subscriptions` row from the
 * dashboard logs, without writing the full endpoint (it is a device credential)
 * or any key material.
 */
function endpointTag(endpoint: string): string {
  let host = 'unknown';
  try {
    host = new URL(endpoint).host;
  } catch {
    // keep 'unknown'
  }
  return `${host}/…${endpoint.slice(-8)}`;
}

/** Constant-time string compare so the secret check can't be timing-probed. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * A push deep-link must be a same-app relative path — never an absolute/external
 * URL (it ends up in clients.openWindow on tap). Reject anything else.
 */
function safeUrl(v: unknown): string | undefined {
  const s = asString(v);
  if (!s) return undefined;
  // Must start with a single '/', and not '//' (protocol-relative) — and contain
  // no scheme. This keeps the tap-through inside the app origin.
  if (s.startsWith('/') && !s.startsWith('//') && !s.includes(':')) return s.slice(0, 512);
  return undefined;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return json(req, { ok: false, error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY');
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
  const vapidSubject = Deno.env.get('VAPID_SUBJECT');
  const dispatchSecret = Deno.env.get('SEND_PUSH_SECRET');

  if (
    !supabaseUrl ||
    !serviceRoleKey ||
    !vapidPublic ||
    !vapidPrivate ||
    !vapidSubject ||
    !dispatchSecret
  ) {
    // Misconfiguration — never leak which secret is missing.
    return json(req, { ok: false, error: 'server_misconfigured' }, 500);
  }

  // --- 0. Authorize the caller. This function fans out OS-level pushes with
  // caller-supplied copy + tap-through, so the public anon key is NOT enough —
  // the only legitimate caller is the trusted DB dispatch (the notification
  // trigger / Database Webhook), which presents the shared dispatch secret.
  const presented = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!timingSafeEqual(presented, dispatchSecret)) {
    return json(req, { ok: false, error: 'unauthorized' }, 401);
  }

  // --- 1. Parse the incoming body (webhook envelope OR direct shape). -------
  let raw: WebhookEnvelope & NotificationLike;
  try {
    raw = (await req.json()) as WebhookEnvelope & NotificationLike;
  } catch {
    return json(req, { ok: false, error: 'invalid_json' }, 400);
  }

  // DB webhook nests the row under `record`; a direct call passes fields flat.
  const source: NotificationLike = raw && raw.type === 'INSERT' && raw.record ? raw.record : raw;

  const memberId = asString(source.member_id);
  // Cap copy lengths defensively; restrict the deep-link to a relative path.
  const title = (asString(source.title) ?? 'الديوانية').slice(0, 120);
  const body = asString(source.body)?.slice(0, 300);
  const url = safeUrl(source.url);

  if (!memberId || !UUID_RE.test(memberId)) {
    return json(req, { ok: false, error: 'member_id_required' }, 400);
  }

  // --- 2. Configure VAPID (private key stays in memory; never echoed). ------
  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  // --- 3. Look up the member's subscriptions with the service role. ---------
  // This intentionally bypasses RLS: server-only fan-out across the member's
  // devices. No member-facing read of another member's subscriptions exists.
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: subs, error: subsError } = await admin
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('member_id', memberId);

  if (subsError) {
    return json(req, { ok: false, error: 'subscriptions_lookup_failed' }, 500);
  }

  const subscriptions = (subs ?? []) as SubscriptionRow[];

  // Observability: "no pushes arrive for one member" is impossible to diagnose
  // from prod without knowing whether the fan-out found any endpoint at all. Log
  // the member + endpoint COUNT (no payload copy, no endpoint, no keys).
  console.log(
    JSON.stringify({
      event: 'send_push.dispatch',
      member_id: memberId,
      endpoints: subscriptions.length,
    }),
  );

  if (subscriptions.length === 0) {
    return json(req, { ok: true, sent: 0, failed: 0 });
  }

  // --- 4. Fan out. The SW reads event.data.json() → { title, body, url }. ---
  const payload = JSON.stringify({ title, body, url });

  let sent = 0;
  let failed = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      try {
        await webpush.sendNotification(pushSubscription, payload);
        sent++;
      } catch (err) {
        failed++;
        // 404 / 410 → the subscription is gone; prune it (service role).
        const statusCode = (err as { statusCode?: number }).statusCode;
        const pruned = statusCode === 404 || statusCode === 410;
        if (pruned) {
          await admin.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        }
        // Other failures are per-subscription and must not abort the rest.
        // We deliberately do NOT log the error object (it can echo headers) —
        // only the status code and a log-safe endpoint handle. A pruned row here
        // is what the client's launch-time `syncPushSubscription` repairs.
        console.log(
          JSON.stringify({
            event: 'send_push.failed',
            member_id: memberId,
            endpoint: endpointTag(sub.endpoint),
            status: statusCode ?? null,
            pruned,
          }),
        );
      }
    }),
  );

  return json(req, { ok: true, sent, failed });
});
