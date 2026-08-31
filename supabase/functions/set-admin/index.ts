// set-admin — grant or revoke قايد (admin) status on a member (القايد-only).
//
// Admin is the auth.users app_metadata.is_admin JWT claim, set ONLY server-side
// — invite-member sets it at creation; this function is the one path to change
// it afterwards, via the Auth admin API with the service role (mirroring
// invite-member / remove-member). The function (1) verifies the caller is an
// admin from their JWT, (2) refuses changing YOURSELF (`cannot_change_self`) —
// self-demotion would lock the diwaniya out of its قايد, and self-promotion is
// moot since you're already admin, (3) updates the target's app_metadata, and
// (4) returns the new state.
//
// Last-admin note: no explicit "is the target the last admin?" count is needed
// when demoting. The self-rule guarantees caller ≠ target, and step (1)
// guarantees the caller IS an admin — so after demoting the target, at least
// one admin (the caller) always remains.
//
// JWT freshness: the TARGET's own token only picks up the new claim on their
// next token refresh (~1h) or re-login — the response carries
// `takes_effect: 'on_next_token_refresh'` so the UI can say so. The
// profiles.is_admin DISPLAY column is synced immediately by a DB trigger on
// raw_app_meta_data, so the roster badge updates right away.
//
// app_metadata merge semantics: GoTrue merges the submitted app_metadata into
// the existing object key-by-key (models/user.go UpdateAppMetaData). We do not
// rely on that: the target user is read first and their existing app_metadata
// is spread under the new is_admin, so provider/providers etc. survive under
// either merge or replace semantics (verified end-to-end against the local
// stack: keys preserved after update).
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

interface SetAdminBody {
  member_id?: unknown;
  is_admin?: unknown;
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
  let body: SetAdminBody;
  try {
    body = (await req.json()) as SetAdminBody;
  } catch {
    return json(req, { ok: false, error: 'invalid_json' }, 400);
  }

  const targetId = typeof body.member_id === 'string' ? body.member_id.trim() : '';
  if (!UUID_RE.test(targetId)) {
    return json(req, { ok: false, error: 'member_id_required' }, 400);
  }

  if (typeof body.is_admin !== 'boolean') {
    return json(req, { ok: false, error: 'is_admin_required' }, 400);
  }
  const makeAdmin = body.is_admin;

  // An admin can never change their own flag — demoting yourself could leave
  // the diwaniya without its قايد, and promoting yourself is a no-op. This rule
  // is also what makes a last-admin count unnecessary (see header).
  if (targetId === user.id) {
    return json(req, { ok: false, error: 'cannot_change_self' }, 400);
  }

  // --- 3. Read the target first (404 + preserve their app_metadata). ------
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetId);
  if (targetError || !target?.user) {
    return json(req, { ok: false, error: 'member_not_found' }, 404);
  }

  // --- 4. Flip the claim, keeping every other app_metadata key. -----------
  // Spreading the existing object makes us correct even if GoTrue ever
  // replaced instead of merged (see header note on merge semantics).
  const { error: updateError } = await admin.auth.admin.updateUserById(targetId, {
    app_metadata: { ...target.user.app_metadata, is_admin: makeAdmin },
  });
  if (updateError) {
    return json(req, { ok: false, error: 'update_failed' }, 500);
  }

  // The DB trigger on raw_app_meta_data has already synced profiles.is_admin
  // (display), but the target's own JWT stays stale until it refreshes.
  return json(req, {
    ok: true,
    member_id: targetId,
    is_admin: makeAdmin,
    takes_effect: 'on_next_token_refresh',
  });
});
