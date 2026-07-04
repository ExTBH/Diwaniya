-- Admin member management for The Diwaniya (إدارة الأعضاء — القايد).
--
-- profiles.is_employed (rotation eligibility for دوران الكبار) is server-managed by
-- design: the column-level GRANT in 20260619232516_profiles.sql only lets a member
-- update display_name / phone / avatar_url, NOT is_employed. So there is no client
-- write path to flip a member's employment flag at all — not even القايد, who needs
-- it (FEATURES §10 "employment flags per member").
--
-- This migration adds the single audited admin path for that write, mirroring the
-- public.notify_all pattern: a SECURITY DEFINER function with a locked search_path
-- that gates on public.is_admin() INSIDE the body (raises if the caller isn't admin),
-- with EXECUTE revoked from public and granted to authenticated. The grant only makes
-- the function reachable — the internal is_admin() check is the real security gate.
--
-- (Avatar self-update already works: avatar_url is part of the existing per-column
-- profiles UPDATE grant, so no change is needed for it here.)
--
-- Member REMOVAL is intentionally NOT implemented here. Removing a member means
-- deleting the auth.users row (profiles cascades from it), which requires the Auth
-- admin API and the service role — a plain DB function cannot do that safely. It will
-- go through a dedicated edge function (future), not this migration.
--
-- Reuses public.is_admin() from the profiles migration.

------------------------------------------------------------------------------
-- public.set_member_employed — القايد toggles a member's employment flag.
------------------------------------------------------------------------------
-- The audited admin path to write profiles.is_employed (which is not client-writable
-- by design — see header). SECURITY DEFINER + locked search_path so it can update a
-- column no client holds a GRANT for. Gated to القايد inside the body: raises unless
-- public.is_admin(), then EXECUTE is granted to authenticated (same as notify_all —
-- the is_admin() check is the gate, the grant only makes it reachable).
create function public.set_member_employed(target uuid, employed boolean)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  row public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Only القايد can change employment.';
  end if;

  update public.profiles
  set is_employed = employed,
      updated_at = now()
  where id = target
  returning * into row;

  return row;
end;
$$;

comment on function public.set_member_employed(uuid, boolean) is 'Admin-only audited write path for profiles.is_employed, which is server-managed and not client-writable by design. SECURITY DEFINER; raises unless public.is_admin(). Returns the updated profile row.';

revoke execute on function public.set_member_employed(uuid, boolean) from public;
grant execute on function public.set_member_employed(uuid, boolean) to authenticated;
