// invite-member — provision a new Diwaniya member (القايد-only).
//
// Auth is invite-only (enable_signup = false), so a member cannot self-register.
// An admin calls this function; it (1) verifies the caller is an admin from
// their JWT, (2) creates the auth user with the service role AND EMAILS THEM the
// invitation, (3) optionally flags them is_employed on their auto-created
// profile, and (4) records the invite in public.invitations.
//
// ── WHY inviteUserByEmail AND NOT createUser ────────────────────────────────
// This used to call `createUser({ email_confirm: true })`, which provisions the
// account and sends NOTHING. The invited member existed in the database and had
// no idea — somebody had to tell them out of band before they would ever open
// the app. The `invite` email template (supabase/templates/invite.html, subject
// «مرحبا فيك بالديوانية 👋») was written and deployed and had never once been
// sent, because nothing called the API that uses it.
//
// `inviteUserByEmail` creates the user AND sends that template with a
// {{ .ConfirmationURL }} first-entry link.
//
// ── WHY THE ACCOUNT IS LEFT UNCONFIRMED ─────────────────────────────────────
// inviteUserByEmail leaves the address email-UNCONFIRMED until the link is
// clicked. The obvious "improvement" is to confirm it immediately so OTP login
// also works from minute one — and that is WRONG, measured against the local
// stack rather than guessed: `email_confirm: true` CONSUMES the invite token, so
// the welcome email ships with a dead button (`otp_expired`). A welcome mail
// whose one call-to-action fails is worse than no mail at all.
//
// Leaving it unconfirmed is safe because clicking the link confirms them, and
// from that moment ordinary OTP login works everywhere — including inside the
// installed PWA, even though the link itself very likely opened in Safari and
// left its session there. The link-click is self-healing in exactly the way this
// install-gated app needs.
//
// The one stuck case is a member who never clicks at all: with
// `enable_signup = false`, /auth/v1/otp refuses an unconfirmed address with
// `signup_disabled`, so they cannot log themselves in. That is what re-invite is
// for — inviting an already-invited, still-unconfirmed member sends a FRESH
// invite (verified: it returns 200 and mails again, it does not 422).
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

interface InviteBody {
  email?: unknown;
  display_name?: unknown;
  is_admin?: unknown;
  is_employed?: unknown;
}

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
  let body: InviteBody;
  try {
    body = (await req.json()) as InviteBody;
  } catch {
    return json(req, { ok: false, error: 'invalid_json' }, 400);
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  if (!rawEmail) {
    return json(req, { ok: false, error: 'email_required' }, 400);
  }
  const email = rawEmail.toLowerCase();

  const displayName = typeof body.display_name === 'string' ? body.display_name : '';
  const makeAdmin = body.is_admin === true;
  const isEmployed = body.is_employed === true;

  // --- 3. Create the auth user AND send the invitation. -------------------
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: created, error: createError } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { display_name: displayName },
  });

  let userId = created?.user?.id ?? null;

  // is_admin must live in app_metadata: inviteUserByEmail's `data` lands in
  // user_metadata, which is member-writable, so trusting it there would let
  // anyone crown themselves. Note this deliberately does NOT touch email_confirm
  // — see the header for why that would break the invite link.
  if (userId && makeAdmin) {
    const { error: claimError } = await admin.auth.admin.updateUserById(userId, {
      app_metadata: { is_admin: true },
    });
    if (claimError) {
      return json(req, { ok: false, error: 'claim_update_failed' }, 500);
    }
  }

  if (createError) {
    // Idempotent on re-invite: look up the existing user and continue so the
    // invitations ledger and profile flags still get reconciled.
    const alreadyExists =
      createError.status === 422 ||
      /already.*registered|already been registered|email.*exists/i.test(createError.message);

    if (!alreadyExists) {
      return json(req, { ok: false, error: 'create_user_failed' }, 500);
    }

    // Find the existing auth user by email (paginated listUsers).
    let foundId: string | null = null;
    for (let page = 1; page <= 20 && !foundId; page++) {
      const { data: list, error: listError } = await admin.auth.admin.listUsers({
        page,
        perPage: 200,
      });
      if (listError) break;
      const match = list.users.find((u) => u.email?.toLowerCase() === email);
      if (match) foundId = match.id;
      if (list.users.length < 200) break;
    }
    userId = foundId;
  }

  if (!userId) {
    return json(req, { ok: false, error: 'user_unresolved' }, 500);
  }

  // --- 3b. Re-inviting someone who has ALREADY been through the door. -------
  // inviteUserByEmail only 422s for a member who is already CONFIRMED (an
  // unconfirmed invitee just gets a fresh invite mail, handled above). For a
  // confirmed member the invite template makes no sense — they are not new — so
  // send a login code instead. Either way, pressing "invite" puts something in
  // their inbox, which is the entire point of this fix.
  //
  // Best-effort: a mail failure must not fail the call, because the account and
  // the ledger are the durable part and both are already correct.
  if (createError) {
    const { error: otpError } = await admin.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    if (otpError) {
      console.error('re-invite login code failed', otpError.message);
    }
  }

  // --- 4. Flag employment on the auto-created profile (if requested). -----
  // The handle_new_user trigger creates the profile row on auth user insert.
  if (isEmployed) {
    const { error: profileError } = await admin
      .from('profiles')
      .update({ is_employed: true })
      .eq('id', userId);
    if (profileError) {
      return json(req, { ok: false, error: 'profile_update_failed' }, 500);
    }
  }

  // --- 5. Record the invite in the ledger (idempotent). -------------------
  // Uniqueness lives on the expression index lower(email), which PostgREST's
  // on_conflict cannot target by name — so reconcile explicitly: skip if an
  // invite for this email already exists, otherwise insert a fresh 'pending'.
  const { data: existing, error: lookupError } = await admin
    .from('invitations')
    .select('id')
    .eq('email', email)
    .maybeSingle();
  if (lookupError) {
    return json(req, { ok: false, error: 'invite_record_failed' }, 500);
  }
  if (!existing) {
    const { error: inviteError } = await admin
      .from('invitations')
      .insert({ email, invited_by: user.id, status: 'pending' });
    // A concurrent invite may have raced us to the unique index; that's fine.
    if (inviteError && inviteError.code !== '23505') {
      return json(req, { ok: false, error: 'invite_record_failed' }, 500);
    }
  }

  return json(req, { ok: true, user_id: userId });
});
