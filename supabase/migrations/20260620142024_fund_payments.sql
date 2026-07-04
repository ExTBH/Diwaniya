-- Fund & Payments core for The Diwaniya (صندوق الشهر · الأقساط · دوران الكبار).
--
-- This migration introduces the money model: the single diwaniya config row, the
-- monthly fund (fund_months), per-member payments, and the major-split rotation
-- draw (دوران الكبار). Money state is ADMIN-AUTHORITATIVE — القايد is the source
-- of truth for what has actually been paid. A member can only *claim* their own
-- payment (دفعت); only an admin confirms it as 'paid'.
--
-- Security model (RLS is the whole boundary):
--   * anon          → no access at all (revoked on every table).
--   * authenticated → read everything (the group is a single closed circle, all
--                     members see the month's status board). Writes are gated:
--                       - diwaniya / fund_months / major_rotation: admin-only
--                         writes via public.is_admin().
--                       - payments: admins manage everything; a member may only
--                         advance THEIR OWN row to 'claimed' and nothing else.
--                         This member/admin asymmetry is too fine-grained for
--                         column GRANTs alone (a member with UPDATE(status) could
--                         set status='paid'), so it is enforced by a BEFORE UPDATE
--                         trigger — see public.enforce_payment_update() below.
--
-- Reuses public.set_updated_at() and public.is_admin() from the profiles migration.
--
-- NOTE: this migration defines structure only. Seed data (the diwaniya config row,
-- the current fund_month, per-member payment rows) lives in supabase/seed.sql.

------------------------------------------------------------------------------
-- 1) public.diwaniya — single config row for the whole group.
------------------------------------------------------------------------------
-- Singleton enforced via a `singleton` boolean that is always true and UNIQUE:
-- only one row can ever satisfy `singleton = true`, and the CHECK forbids false,
-- so a second insert collides on the unique constraint. Cleaner than a magic id
-- and self-documenting.
create table public.diwaniya (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  name text not null default 'الديوانية',
  location_name text,
  location_address text,
  location_lat double precision,
  location_lng double precision,
  base_split numeric(10, 3) not null default 60 check (base_split >= 0),
  major_count int not null default 3 check (major_count >= 0),
  major_extra numeric(10, 3) not null default 30 check (major_extra >= 0),
  member_target int not null default 10 check (member_target >= 0),
  vote_majority numeric not null default 0.5 check (vote_majority > 0 and vote_majority <= 1),
  approval_threshold int not null default 4 check (approval_threshold >= 0),
  benefit_collector_name text,
  benefit_iban text,
  benefit_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.diwaniya is 'Single config row for the group (singleton). Member-readable; admin-writable.';
comment on column public.diwaniya.singleton is 'Always true + unique → enforces exactly one config row exists.';
comment on column public.diwaniya.base_split is 'Fixed equal share per member, BHD (القسط). Default 60.';
comment on column public.diwaniya.major_count is 'How many members are drawn each month for the major split (دوران الكبار). Default 3.';
comment on column public.diwaniya.major_extra is 'Extra amount each drawn member pays, BHD. Default 30.';
comment on column public.diwaniya.vote_majority is 'Fraction of members needed to pass a vote. Default 0.5.';
comment on column public.diwaniya.approval_threshold is 'Approvals needed to promote a request to planned spending. Default 4.';

create trigger diwaniya_set_updated_at
  before update on public.diwaniya
  for each row execute function public.set_updated_at();

-- RLS. (The auto_enable_rls event trigger also enables this; the explicit
-- statement is the documented posture, not a substitute.)
alter table public.diwaniya enable row level security;

create policy "diwaniya_select_all_members"
  on public.diwaniya for select
  to authenticated
  using (true);

create policy "diwaniya_insert_admin"
  on public.diwaniya for insert
  to authenticated
  with check (public.is_admin());

create policy "diwaniya_update_admin"
  on public.diwaniya for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "diwaniya_delete_admin"
  on public.diwaniya for delete
  to authenticated
  using (public.is_admin());

revoke all on public.diwaniya from anon, authenticated;
grant select on public.diwaniya to authenticated;
-- RLS gates these to admins; the grant only makes the op reachable at all.
grant insert, update, delete on public.diwaniya to authenticated;

------------------------------------------------------------------------------
-- 2) public.fund_months — one row per month (صندوق الشهر).
------------------------------------------------------------------------------
-- `month` is stored as the first day of the month and is the natural key
-- referenced by payments and major_rotation.
create table public.fund_months (
  month date not null,
  target numeric(10, 3) not null check (target >= 0),
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  constraint fund_months_month_unique unique (month)
);

comment on table public.fund_months is 'Monthly shared pot (صندوق الشهر). Member-readable; admin-managed.';
comment on column public.fund_months.month is 'First day of the month; natural key for payments and rotation.';
comment on column public.fund_months.status is 'open while collecting | closed once the month is settled.';

alter table public.fund_months enable row level security;

create policy "fund_months_select_all_members"
  on public.fund_months for select
  to authenticated
  using (true);

create policy "fund_months_insert_admin"
  on public.fund_months for insert
  to authenticated
  with check (public.is_admin());

create policy "fund_months_update_admin"
  on public.fund_months for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "fund_months_delete_admin"
  on public.fund_months for delete
  to authenticated
  using (public.is_admin());

revoke all on public.fund_months from anon, authenticated;
grant select on public.fund_months to authenticated;
grant insert, update, delete on public.fund_months to authenticated;

------------------------------------------------------------------------------
-- 3) public.payments — per-member, per-month payment (القسط). THE MONEY TABLE.
------------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  month date not null references public.fund_months (month) on delete cascade,
  member_id uuid not null references public.profiles (id) on delete cascade,
  base_amount numeric(10, 3) not null check (base_amount >= 0),
  major_extra numeric(10, 3) not null default 0 check (major_extra >= 0),
  status text not null default 'unpaid'
    check (status in ('unpaid', 'claimed', 'paid')),
  claimed_at timestamptz,
  confirmed_by uuid references public.profiles (id),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_month_member_unique unique (month, member_id)
);

comment on table public.payments is 'Per-member monthly payment (القسط + دوران extra). Money state is admin-authoritative; members may only self-claim. See public.enforce_payment_update().';
comment on column public.payments.status is 'unpaid → claimed (member: دفعت) → paid (admin confirms). Only القايد can set paid.';
comment on column public.payments.claimed_at is 'Set automatically when the member moves their row to claimed.';
comment on column public.payments.confirmed_by is 'Admin who confirmed payment; set automatically when status becomes paid.';
comment on column public.payments.confirmed_at is 'When the admin confirmed payment; set automatically with confirmed_by.';

create index payments_month_idx on public.payments (month);
create index payments_member_id_idx on public.payments (member_id);

create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

-- Money-state enforcement. RLS decides WHICH rows a caller may touch; this
-- trigger decides WHAT a caller may change on a row they can touch. Together
-- they keep money state admin-authoritative no matter what the client sends.
--
-- For a non-admin caller (an ordinary member):
--   * they may only act on their own row (defense-in-depth alongside the RLS
--     using-clause);
--   * they may NOT touch base_amount, major_extra, confirmed_by, confirmed_at,
--     member_id or month (the money/identity columns);
--   * status may only move to 'claimed', and only from 'unpaid' or 'claimed'
--     (idempotent re-claim allowed; they can never set 'paid' or revert a
--     confirmed row); claimed_at is stamped server-side.
-- For an admin (القايد): everything is allowed; setting status='paid' stamps
-- confirmed_by/confirmed_at, and moving away from 'paid' clears them.
--
-- security definer + locked search_path so the JWT-derived is_admin() check and
-- the rewrite run reliably regardless of caller's settings; the function gates
-- itself on the caller's identity (auth.uid()) and is trigger-only (execute
-- revoked from public), so it is not a callable bypass surface.
create function public.enforce_payment_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_admin() then
    -- Admin: keep confirmation columns consistent with the chosen status.
    if new.status = 'paid' and old.status is distinct from 'paid' then
      new.confirmed_by = (select auth.uid());
      new.confirmed_at = now();
    elsif new.status is distinct from 'paid' then
      new.confirmed_by = null;
      new.confirmed_at = null;
    end if;
    return new;
  end if;

  -- Non-admin (ordinary member): tightly constrained self-claim only.
  if old.member_id is distinct from (select auth.uid()) then
    raise exception 'You can only update your own payment.';
  end if;

  if new.member_id is distinct from old.member_id
     or new.month is distinct from old.month
     or new.base_amount is distinct from old.base_amount
     or new.major_extra is distinct from old.major_extra
     or new.confirmed_by is distinct from old.confirmed_by
     or new.confirmed_at is distinct from old.confirmed_at then
    raise exception 'Members cannot edit payment amounts or confirmation fields.';
  end if;

  if old.status = 'paid' then
    raise exception 'A confirmed payment can only be changed by القايد.';
  end if;

  if new.status not in ('unpaid', 'claimed') then
    raise exception 'Members can only mark a payment as claimed; only القايد confirms paid.';
  end if;

  if new.status = 'claimed' then
    -- Stamp claim time server-side; ignore any client-supplied value.
    new.claimed_at = now();
  else
    -- status stayed/returned to 'unpaid' — keep claimed_at unset.
    new.claimed_at = null;
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_payment_update() from public;

create trigger payments_enforce_update
  before update on public.payments
  for each row execute function public.enforce_payment_update();

alter table public.payments enable row level security;

-- All members see the month's payment board.
create policy "payments_select_all_members"
  on public.payments for select
  to authenticated
  using (true);

-- Admin (القايد) provisions the month's rows.
create policy "payments_insert_admin"
  on public.payments for insert
  to authenticated
  with check (public.is_admin());

-- A member may update their own row (the trigger constrains WHAT they change).
create policy "payments_update_own_claim"
  on public.payments for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

-- Admin may update any row to any state.
create policy "payments_update_admin"
  on public.payments for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Admin may delete payment rows.
create policy "payments_delete_admin"
  on public.payments for delete
  to authenticated
  using (public.is_admin());

revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;
-- Members need UPDATE on the columns their self-claim touches; admins additionally
-- rewrite major_extra during the rotation draw. The column grant is the same for
-- both roles — the enforce_payment_update() trigger is the real guard: it raises
-- if a non-admin tries to change major_extra (or any money/confirmation column),
-- so granting the column here does not let members edit it.
grant update (status, claimed_at, major_extra) on public.payments to authenticated;
-- Insert/delete reach the table but RLS gates them to admins only.
grant insert, delete on public.payments to authenticated;

------------------------------------------------------------------------------
-- 4) public.major_rotation — the monthly major-split draw (دوران الكبار).
------------------------------------------------------------------------------
-- Each month exactly major_count employed members are drawn to pay major_extra
-- on top of the base split. The draw is performed by القايد (admin-only writes).
create table public.major_rotation (
  id uuid primary key default gen_random_uuid(),
  month date not null references public.fund_months (month) on delete cascade,
  member_id uuid not null references public.profiles (id) on delete cascade,
  extra_amount numeric(10, 3) not null check (extra_amount >= 0),
  created_at timestamptz not null default now(),
  constraint major_rotation_month_member_unique unique (month, member_id)
);

comment on table public.major_rotation is 'Major-split draw (دوران الكبار): the employed members selected to pay extra this month. Member-readable; admin-written. Only employed profiles are eligible — enforced by public.enforce_major_employed().';

create index major_rotation_month_idx on public.major_rotation (month);

-- Eligibility guard: a drawn member must be an employed profile. is_employed is
-- server-managed (see profiles migration), so this cannot be spoofed by a client.
-- security definer + locked search_path so the lookup is reliable; the function
-- is trigger-only (execute revoked from public).
create function public.enforce_major_employed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = new.member_id and is_employed
  ) then
    raise exception 'Only employed members are eligible for the major-split rotation.';
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_major_employed() from public;

create trigger major_rotation_enforce_employed
  before insert or update on public.major_rotation
  for each row execute function public.enforce_major_employed();

alter table public.major_rotation enable row level security;

create policy "major_rotation_select_all_members"
  on public.major_rotation for select
  to authenticated
  using (true);

create policy "major_rotation_insert_admin"
  on public.major_rotation for insert
  to authenticated
  with check (public.is_admin());

create policy "major_rotation_update_admin"
  on public.major_rotation for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "major_rotation_delete_admin"
  on public.major_rotation for delete
  to authenticated
  using (public.is_admin());

revoke all on public.major_rotation from anon, authenticated;
grant select on public.major_rotation to authenticated;
grant insert, update, delete on public.major_rotation to authenticated;
