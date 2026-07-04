-- Invite ledger for The Diwaniya — القايد-only.
--
-- Auth is invite-only (enable_signup = false): a member cannot exist until an
-- admin (القايد) provisions them. This table is the audit trail of those
-- invites — who was invited, by whom, and the current state. The actual auth
-- user is created server-side by the `invite-member` Edge Function (service
-- role); this row is the record of that act, not the gate for it.
--
-- Security model (RLS is the whole boundary):
--   * anon          → no access at all.
--   * authenticated → no access UNLESS they are an admin. Every operation is
--                     gated on public.is_admin() (a JWT app_metadata claim, not
--                     a column). Ordinary members can neither see nor touch the
--                     invite ledger — it is sensitive access-control data.
--
-- Emails are stored lower-cased (normalized at the application boundary) and a
-- unique index on lower(email) prevents duplicate invites regardless of casing.

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  invited_by uuid references public.profiles (id),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked')),
  created_at timestamptz not null default now()
);

comment on table public.invitations is 'Audit ledger of member invites (القايد-only). Auth user creation happens in the invite-member Edge Function.';
comment on column public.invitations.email is 'Invited email, stored lower-cased; uniqueness enforced via the lower(email) index.';
comment on column public.invitations.invited_by is 'The admin (profile id) who issued the invite.';
comment on column public.invitations.status is 'Invite lifecycle: pending | accepted | revoked.';

-- One invite per email, case-insensitive.
create unique index invitations_email_unique on public.invitations (lower(email));

-- Row-Level Security. The auto_enable_rls event trigger also enables this; the
-- explicit statement here is intentional (the trigger is a backstop, not a
-- substitute) and documents the posture inline.
alter table public.invitations enable row level security;

-- Admin-only on every operation. No predicate beyond is_admin() — this table
-- has no per-member rows; either you are the القايد or you see nothing.
create policy "invitations_select_admin"
  on public.invitations for select
  to authenticated
  using (public.is_admin());

create policy "invitations_insert_admin"
  on public.invitations for insert
  to authenticated
  with check (public.is_admin());

create policy "invitations_update_admin"
  on public.invitations for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "invitations_delete_admin"
  on public.invitations for delete
  to authenticated
  using (public.is_admin());

-- Explicit, least-privilege grants. anon gets nothing; authenticated gets the
-- table-level privileges but RLS still gates every row to admins only.
revoke all on public.invitations from anon, authenticated;
grant select, insert, update, delete on public.invitations to authenticated;
