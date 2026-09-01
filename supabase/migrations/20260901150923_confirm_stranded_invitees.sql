-- One-off repair: unstick the members locked out by the inviteUserByEmail change.
--
-- WHAT HAPPENED. `invite-member` briefly used `admin.auth.admin.inviteUserByEmail`,
-- which creates the account email-UNCONFIRMED. With `enable_signup = false`,
-- GoTrue refuses /auth/v1/otp for an unconfirmed address with `signup_disabled`,
-- and the login screen renders that as «تأكد إن إيميلك مدعوّ للديوانية». So every
-- member invited during that window was told they had not been invited — while
-- visibly sitting in the members list. 17 accounts in production.
--
-- The code fix (create the account CONFIRMED, then mail a live login code) puts
-- new invites right and makes a re-invite repair an existing one. This migration
-- is the other half: it repairs the accounts that are ALREADY stranded, so nobody
-- has to be re-invited one at a time to get back in.
--
-- ── WHY THIS IS SAFE ────────────────────────────────────────────────────────
-- It only touches rows that are unambiguously in the broken state:
--
--   * invited_at is not null      — provisioned by القايد through invite-member,
--                                   never a self-signup (which is disabled).
--   * email_confirmed_at is null  — still stranded.
--   * last_sign_in_at is null     — has never got in, so nothing is being
--                                   changed out from under an active session.
--
-- Confirming the address is exactly the state `createUser({ email_confirm: true })`
-- would have produced had the account been created by today's code, which is the
-- state every pre-existing member is already in. It grants nothing beyond the
-- ability to request a login code for an address القايد already vouched for by
-- inviting it — membership itself is still governed by RLS and the profiles row.
--
-- ── WHY IT CANNOT BREAK THE DEPLOY ──────────────────────────────────────────
-- `auth` is GoTrue's schema, not ours. The migration role has UPDATE on
-- auth.users on this project (checked), but that is a platform detail and not a
-- promise, so the whole thing is wrapped: if the grant is ever withdrawn this
-- raises a NOTICE and the deploy continues. The fallback is then simply to
-- re-invite the affected members, which the edge function now repairs.
--
-- Idempotent: a second run matches nothing, because the rows it fixed no longer
-- satisfy `email_confirmed_at is null`.
do $$
declare
  v_fixed integer := 0;
begin
  update auth.users
  set email_confirmed_at = now()
  where invited_at is not null
    and email_confirmed_at is null
    and last_sign_in_at is null;

  get diagnostics v_fixed = row_count;
  raise notice 'confirm_stranded_invitees: repaired % locked-out invitee(s).', v_fixed;
exception
  when insufficient_privilege then
    raise notice 'confirm_stranded_invitees: no UPDATE on auth.users here — skipped. Re-invite the affected members instead; invite-member repairs them.';
  when others then
    raise notice 'confirm_stranded_invitees: skipped (%). Re-invite the affected members instead.', sqlerrm;
end $$;
