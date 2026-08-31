-- Admin display flag (قايد badge) — profiles.is_admin, DISPLAY ONLY.
--
-- Problem: admin (القايد) is a JWT app_metadata claim, so a member can only ever
-- know it about *themselves* — the members list/detail could not show who the
-- قايد is, and the new set-admin Edge Function (promote/demote) had nothing
-- client-readable to reflect its result.
--
-- Fix: mirror the claim into a server-managed profiles column, exactly the way
-- has_entered is done (20260831112625): readable through the existing profiles
-- SELECT policy, writable by NO client role (deliberately absent from the
-- column-level UPDATE grant — the grant list stays display_name/phone/avatar_url),
-- maintained only by SECURITY DEFINER auth triggers.
--
-- ⚠️ This column is DISPLAY ONLY. It is never an authorization input: every RLS
-- policy and admin-gated function keeps using public.is_admin() (the JWT claim,
-- set server-side only via app_metadata). If this column and the JWT ever
-- disagree (e.g. a demoted admin whose token hasn't refreshed yet), the JWT is
-- the truth for access; this column is the truth for what the roster *shows*.
--
-- Three parts:
--   1. profiles.is_admin column + backfill from auth.users.raw_app_meta_data.
--   2. handle_new_user seeds it at creation (invite-member can create admins).
--   3. An auth.users trigger syncs it whenever raw_app_meta_data changes
--      (the set-admin Edge Function updates app_metadata via the Auth admin API).

------------------------------------------------------------------------------
-- 1. profiles.is_admin — server-managed display mirror of the JWT claim.
------------------------------------------------------------------------------
alter table public.profiles
  add column is_admin boolean not null default false;

comment on column public.profiles.is_admin is
  'DISPLAY ONLY mirror of the auth.users app_metadata is_admin claim, for the قايد badge. Server-managed (auth triggers); not client-writable — deliberately absent from the column-level UPDATE grant. Authorization always uses public.is_admin() (the JWT), never this column.';

-- Backfill from the claim's source of truth.
update public.profiles p
set is_admin = true
from auth.users u
where u.id = p.id
  and (u.raw_app_meta_data ->> 'is_admin')::boolean is true;

------------------------------------------------------------------------------
-- 2. handle_new_user — seed the display flag at creation.
------------------------------------------------------------------------------
-- Same trigger as 20260831112625, with one addition: invite-member can create a
-- user already flagged is_admin in app_metadata, so the profile row mirrors it
-- from the start instead of waiting for a later app_metadata update.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, is_admin)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'display_name', ''),
      split_part(new.email, '@', 1),
      ''
    ),
    coalesce((new.raw_app_meta_data ->> 'is_admin')::boolean, false)
  );
  return new;
end;
$$;

------------------------------------------------------------------------------
-- 3. app_metadata sync trigger — keep the mirror fresh on promote/demote.
------------------------------------------------------------------------------
create function public.handle_admin_flag_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set is_admin = coalesce((new.raw_app_meta_data ->> 'is_admin')::boolean, false)
  where id = new.id
    and is_admin is distinct from coalesce((new.raw_app_meta_data ->> 'is_admin')::boolean, false);

  return new;
end;
$$;

comment on function public.handle_admin_flag_change() is
  'Auth trigger: mirror app_metadata.is_admin into profiles.is_admin (display only) whenever raw_app_meta_data changes. Trigger-only; EXECUTE revoked.';

create trigger on_auth_user_admin_flag_change
  after update of raw_app_meta_data on auth.users
  for each row
  when (
    coalesce((new.raw_app_meta_data ->> 'is_admin')::boolean, false)
    is distinct from
    coalesce((old.raw_app_meta_data ->> 'is_admin')::boolean, false)
  )
  execute function public.handle_admin_flag_change();

-- Trigger-only; no role may call it directly.
revoke execute on function public.handle_admin_flag_change() from public;
