// remove-member — remove a Diwaniya member (القايد-only).
//
// Removing a member means deleting the auth.users row, which requires the Auth
// admin API and the service role — so it lives here, mirroring invite-member.
// The function (1) verifies the caller is an admin from their JWT, (2) refuses
// self-removal, (3) deletes the profile row then the auth user (profile-first
// so an FK violation from domain rows reports precisely; auth.users → profiles
// is `on delete cascade` so the order is safe either way), and (4) marks any
// invitation row for that email 'revoked' so the ledger reflects the removal.
//
// A member who has authored domain rows (votes, spending, requests — FKs with
// no cascade) cannot be hard-deleted; that surfaces as `member_has_activity`
// rather than a silent failure. Removing a freshly-invited member always works.
//
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY are
// auto-injected by the edge runtime. The service-role key is used ONLY inside
// this function and is never logged or returned to the client.

import { createClient } from 'jsr:@supabase/supabase-js@2';

// Only the app's own origins may invoke this from a browser. The admin JWT is the
// real authz; restricting CORS just shrinks the surface (mirrors additional_redirect_urls).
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

interface RemoveBody {
  user_id?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return json(req, { ok: false, error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    // Misconfiguration — never leak which secret is missing.
    return json(req, { ok: false, error: 'server_misconfigured' }, 500);
  }

  // --- 1. Verify the caller is an admin, straight from their JWT. ---------
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return json(req, { ok: false, error: 'missing_authorization' }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();

  if (userError || !user) {
    return json(req, { ok: false, error: 'invalid_token' }, 401);
  }

  // Admin is an app_metadata claim (server-set), never user_metadata.
  if (user.app_metadata?.is_admin !== true) {
    return json(req, { ok: false, error: 'forbidden' }, 403);
  }

  // --- 2. Parse and validate the body. ------------------------------------
  let body: RemoveBody;
  try {
    body = (await req.json()) as RemoveBody;
  } catch {
    return json(req, { ok: false, error: 'invalid_json' }, 400);
  }

  const targetId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
  if (!UUID_RE.test(targetId)) {
    return json(req, { ok: false, error: 'user_id_required' }, 400);
  }

  // An admin can never remove themselves — the diwaniya must keep its قايد.
  if (targetId === user.id) {
    return json(req, { ok: false, error: 'cannot_remove_self' }, 400);
  }

  // --- 3. Resolve the target user (we need their email for the ledger). ---
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetId);
  if (targetError || !target?.user) {
    return json(req, { ok: false, error: 'member_not_found' }, 404);
  }
  const targetEmail = target.user.email?.toLowerCase() ?? null;

  // --- 4. Delete the profile first, then the auth user. -------------------
  // Domain FKs (votes/spending/requests authorship, no cascade by design) hang
  // off public.profiles. Deleting the profile through PostgREST surfaces an FK
  // violation as code 23503 — GoTrue's deleteUser would only say "database
  // error" — so we delete profile-first to report `member_has_activity`
  // precisely. If the auth delete then fails (transient), a retry is safe: the
  // profile delete is a no-op and deleteUser runs again.
  const { error: profileDeleteError } = await admin.from('profiles').delete().eq('id', targetId);
  if (profileDeleteError) {
    const hasActivity = profileDeleteError.code === '23503';
    return json(
      req,
      { ok: false, error: hasActivity ? 'member_has_activity' : 'delete_failed' },
      hasActivity ? 409 : 500,
    );
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(targetId);
  if (deleteError) {
    return json(req, { ok: false, error: 'delete_failed' }, 500);
  }

  // --- 5. Mark the invitation revoked (idempotent; ledger, not a gate). ---
  if (targetEmail) {
    const { error: inviteError } = await admin
      .from('invitations')
      .update({ status: 'revoked' })
      .eq('email', targetEmail);
    if (inviteError) {
      // The member IS removed; the ledger update failing shouldn't undo that.
      return json(req, { ok: true, warning: 'invite_ledger_not_updated' });
    }
  }

  return json(req, { ok: true });
});
