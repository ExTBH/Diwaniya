// invite-member — provision a new Diwaniya member (القايد-only).
//
// Auth is invite-only (enable_signup = false), so a member cannot self-register.
// An admin calls this function; it (1) verifies the caller is an admin from
// their JWT, (2) creates the auth user with the service role AND EMAILS THEM the
// invitation, (3) optionally flags them is_employed on their auto-created
// profile, and (4) records the invite in public.invitations.
//
// ── HOW THE INVITE MAIL WORKS, AND WHY IT IS NOT `inviteUserByEmail` ────────
// Two failure modes have been lived through here; this is the shape that
// survives both.
//
// ORIGINALLY this called `createUser({ email_confirm: true })`, which
// provisions the account and sends NOTHING. Invited members existed in the
// database and had no idea — somebody had to tell them out of band.
//
// THE FIX FOR THAT was `inviteUserByEmail`, which creates AND mails the
// `invite` template. It caused a WORSE outage: that call leaves the address
// email-UNCONFIRMED, and with `enable_signup = false` GoTrue refuses
// /auth/v1/otp for an unconfirmed address with `signup_disabled`. The login
// screen renders that as «تأكد إن إيميلك مدعوّ للديوانية», so every newly
// invited member was told they had not been invited — while sitting in the
// members list. Seventeen accounts were locked out this way.
//
// The obvious patch — confirm them right after inviting — does not work
// either: `email_confirm: true` CONSUMES the invite token, so the welcome mail
// ships with a dead button (`otp_expired`). Verified by isolating both
// orderings; there is no ordering that yields a live link AND a usable login.
//
// SO: create the account CONFIRMED (login works immediately and forever, which
// is the property that actually matters), then send a real login code with
// `signInWithOtp`. The member gets mail they can act on the moment it arrives,
// through the same door they will use every day after.
//
// The cost, stated plainly: `supabase/templates/invite.html` («مرحبا فيك
// بالديوانية 👋») is unused again, because GoTrue will only send it via the one
// API that leaves the account unusable. The template is kept, not deleted — the
// real fix is to send a welcome through Resend's HTTP API carrying a
// `generateLink` magiclink, which owes nothing to GoTrue's one-time invite
// token. That is a bigger change than an outage deserves.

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

  // email_confirm: true is the load-bearing part — see the header. is_admin is
  // set as an app_metadata CLAIM, never user_metadata, which is member-writable.
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { is_admin: makeAdmin },
    user_metadata: { display_name: displayName },
  });

  let userId = created?.user?.id ?? null;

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

  // --- 3b. Re-invite doubles as the REPAIR path. ---------------------------
  // An account already in the database may be one of the members stranded
  // unconfirmed by the inviteUserByEmail episode: they cannot request a login
  // code at all until the address is confirmed. So a re-invite confirms them,
  // which turns "invite them again" into the one-tap fix for a locked-out
  // member — no SQL, no support call.
  //
  // Harmless for a member who was already fine: confirming a confirmed address
  // is a no-op.
  if (createError && userId) {
    const { error: repairError } = await admin.auth.admin.updateUserById(userId, {
      email_confirm: true,
    });
    if (repairError) {
      return json(req, { ok: false, error: 'confirm_failed' }, 500);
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
  // on_conflict cannot target by name — so reconcile explicitly: insert a fresh
  // 'pending' when there is no row, and REVIVE an existing non-pending one
  // (see below) rather than leaving a stale 'revoked' on somebody who was just
  // re-invited.
  const { data: existing, error: lookupError } = await admin
    .from('invitations')
    .select('id, status')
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
  } else if (existing.status !== 'pending') {
    // Re-inviting somebody whose invite was REVOKED (or who had accepted and was
    // later removed) used to leave the ledger saying 'revoked' forever, because
    // the row already existed and nothing updated it. The ledger then contradicted
    // reality: a member who had just been invited, filed as revoked. Put it back
    // to pending, and record who did the re-inviting.
    const { error: reviveError } = await admin
      .from('invitations')
      .update({ status: 'pending', invited_by: user.id })
      .eq('id', existing.id);
    if (reviveError) {
      return json(req, { ok: false, error: 'invite_record_failed' }, 500);
    }
  }

  // --- 6. Mail them a live login code. -------------------------------------
  // This is the whole point: pressing "invite" must put something ACTIONABLE in
  // their inbox. It runs for a brand-new member and for a re-invite alike, so
  // "invite them again" is also how you resend to someone who lost the first
  // one. The address is confirmed by now (created that way, or repaired above),
  // which is what makes this call legal at all under `enable_signup = false`.
  //
  // Best-effort by design: the account, the profile and the ledger are the
  // durable part and are all correct by this point, so a mail hiccup must not
  // turn into a failed invite that القايد retries and double-books. It is
  // reported back so the UI can say "created, but the mail didn't go".
  const { error: mailError } = await admin.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });

  if (mailError) {
    console.error('invite mail failed', mailError.message);
    return json(req, { ok: true, user_id: userId, mailed: false });
  }

  return json(req, { ok: true, user_id: userId, mailed: true });
});
