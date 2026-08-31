-- Member presence (معزوم — ما دش بعد) + invite acceptance.
--
-- Problem: an invited member is provisioned by the invite-member Edge Function
-- (auth user + auto-created profile) but never marked as "entered" anywhere the
-- client can read — auth.users.last_sign_in_at is not client-readable, and
-- public.invitations.status never flipped off 'pending'. The members list could
-- not distinguish a real member from an invitee who has never signed in, and a
-- blank display_name rendered as an empty row.
--
-- Fix, three parts:
--   1. profiles.has_entered — a server-managed boolean (like is_employed) that
--      any member can READ via the existing profiles select policy, but no
--      client can WRITE (it is deliberately absent from the column-level UPDATE
--      grant). Flipped only by the auth trigger below.
--   2. handle_new_user now falls back to the email local part when the invite
--      carried no display_name, so a profile can never be created with a blank
--      name again (the invite UI also requires a name now — this is the DB
--      backstop).
--   3. An auth.users trigger: the first (and every) sign-in sets has_entered
--      and flips the matching invitations row 'pending' → 'accepted', giving
--      the ledger a real lifecycle.
--
-- Security: both trigger functions are SECURITY DEFINER with a locked
-- search_path (they must write columns/tables no client role holds grants
-- for), EXECUTE revoked from public — they are trigger-only, never callable.

------------------------------------------------------------------------------
-- 1. profiles.has_entered — server-managed presence flag.
------------------------------------------------------------------------------
alter table public.profiles
  add column has_entered boolean not null default false;

comment on column public.profiles.has_entered is
  'True once the member has signed in at least once. Server-managed (auth trigger); not client-writable — deliberately absent from the column-level UPDATE grant.';

-- Backfill: anyone who has ever signed in has entered.
update public.profiles p
set has_entered = true
from auth.users u
where u.id = p.id
  and u.last_sign_in_at is not null;

-- Reconcile the invite ledger for members who already entered before this
-- migration existed (status was stuck on 'pending' forever).
update public.invitations i
set status = 'accepted'
from auth.users u
where u.last_sign_in_at is not null
  and lower(i.email) = lower(u.email)
  and i.status = 'pending';

------------------------------------------------------------------------------
-- 2. handle_new_user — never create a blank display_name.
------------------------------------------------------------------------------
-- Same trigger as the profiles migration, with one change: when the invite
-- carried no display_name (or an empty one), fall back to the email local part
-- instead of ''. The invitee can still rename themselves on first login.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'display_name', ''),
      split_part(new.email, '@', 1),
      ''
    )
  );
  return new;
end;
$$;

------------------------------------------------------------------------------
-- 3. Sign-in trigger — flip has_entered + accept the invitation.
------------------------------------------------------------------------------
create function public.handle_user_entered()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set has_entered = true
  where id = new.id
    and has_entered = false;

  update public.invitations
  set status = 'accepted'
  where lower(email) = lower(new.email)
    and status = 'pending';

  return new;
end;
$$;

comment on function public.handle_user_entered() is
  'Auth trigger: on a sign-in (last_sign_in_at change) mark the profile has_entered and flip the matching invitation to accepted. Trigger-only; EXECUTE revoked.';

create trigger on_auth_user_entered
  after update of last_sign_in_at on auth.users
  for each row
  when (
    new.last_sign_in_at is not null
    and new.last_sign_in_at is distinct from old.last_sign_in_at
  )
  execute function public.handle_user_entered();

-- Trigger-only; no role may call it directly.
revoke execute on function public.handle_user_entered() from public;
