-- Identity foundation for The Diwaniya.
--
-- A `profile` is one row per member, mirroring auth.users. The Diwaniya is a
-- single closed group of friends, so "having a profile" is membership. Profiles
-- are auto-created on signup by a trigger — clients never insert them.
--
-- Security model (RLS is the whole boundary):
--   * anon       → no access at all.
--   * authenticated → read every member profile; update ONLY their own, and only
--                     the self-service columns (display_name/phone/avatar_url).
--   * is_employed is domain data (rotation eligibility) and is server-managed —
--     not client-writable, enforced via column-level GRANTs.
--
-- Authorization (admin) is NOT stored here. Admin is an access-control attribute,
-- so it lives in auth app_metadata (surfaced in the JWT) — see public.is_admin()
-- below. That keeps it server-only by construction and lets RLS read it straight
-- from the token with no table lookup or recursion.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  phone text,
  avatar_url text,
  is_employed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'Diwaniya members; one row per auth user.';
comment on column public.profiles.is_employed is 'Eligible for the major-split rotation draw (دوران الكبار). Server-managed.';

-- Keep updated_at fresh on every update.
create function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Auto-create a profile when a new auth user is created.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', ''));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- These are trigger-only; no role should be able to call them directly.
revoke execute on function public.set_updated_at() from public;
revoke execute on function public.handle_new_user() from public;

-- Admin check, read from the JWT app_metadata claim (set server-side only).
-- Use this in RLS policies on admin-gated tables, e.g. `using (public.is_admin())`.
-- Grant admin with: update auth.users set raw_app_meta_data =
--   raw_app_meta_data || '{"is_admin": true}' where id = '<uid>';
create function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    ((select auth.jwt()) -> 'app_metadata' ->> 'is_admin')::boolean,
    false
  );
$$;

-- Row-Level Security.
alter table public.profiles enable row level security;

-- Members can read all member profiles.
create policy "profiles_select_all_members"
  on public.profiles for select
  to authenticated
  using (true);

-- A user can update only their own profile row (column scope set by GRANTs below).
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Explicit, least-privilege grants. anon gets nothing.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, phone, avatar_url) on public.profiles to authenticated;
