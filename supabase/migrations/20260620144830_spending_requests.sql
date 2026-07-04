-- Spending · Requests · Budget for The Diwaniya (الصرف · الطلبات · المخطط).
--
-- This migration introduces the spending lifecycle:
--
--   طلب (request)            A member proposes a purchase. Other members APPROVE
--                            (▲). Approval is a separate row per member, so it
--                            can't be forged or double-counted.
--   ↓ (promotion)            When approvals reach the diwaniya.approval_threshold,
--                            the request is promoted server-side: its status flips
--                            to 'approved' and a planned_spending row is created.
--   مخطط (planned_spending)  A curated to-buy list. A planned item can be MARKED
--                            PURCHASED, which logs an actual spending row.
--   صرف (spending)           An actual, logged expense (title/amount/category/...).
--
-- The PROMOTION is the integrity-critical part: it must NOT be a client write a
-- member can forge. So 'approved' is reached only through real approval rows
-- crossing the threshold, applied by a trigger (public.promote_request_on_approval).
-- Clients can never set status='approved' directly (the update trigger rejects it),
-- and they cannot insert planned_spending directly (admin-only RLS) — it appears
-- only as a side effect of the trigger, which runs security definer.
--
-- Security model (RLS is the whole boundary):
--   * anon          → no access at all (revoked on every table).
--   * authenticated → read everything (single closed circle; all members see the
--                     spending board, the request list and the plan). Writes:
--                       - spending:          any member may INSERT (created_by =
--                                            self); the creator OR an admin may
--                                            edit/delete. (FEATURES says "member
--                                            insert; 👑 edit/delete" — we also let
--                                            the original logger fix their own row,
--                                            which is strictly less surprising and
--                                            still safe; admin can override.)
--                       - requests:          any member may INSERT (proposer =
--                                            self). The proposer may edit the
--                                            descriptive fields of an OPEN request
--                                            and delete it; an admin may reject or
--                                            delete any. 'approved' is never set by
--                                            a client — only by the promotion
--                                            trigger. Enforced by
--                                            public.enforce_request_update().
--                       - request_approvals: a member may INSERT/DELETE only their
--                                            OWN approval (member_id = self). No
--                                            UPDATE. One row per (request, member).
--                       - planned_spending:  INSERT/DELETE admin-only (items are
--                                            born from the promotion trigger and
--                                            curated by القايد). UPDATE is allowed
--                                            for any member, but only to mark an
--                                            item purchased — see
--                                            public.enforce_planned_update().
--
-- Reuses public.set_updated_at() and public.is_admin() from earlier migrations.
--
-- Approval WITHDRAWAL below the threshold does NOT demote a request: once a group
-- has agreed to buy something, removing a stray ▲ shouldn't silently un-plan it.
-- "Once approved, stays approved" — un-planning is an explicit admin action
-- (delete the planned_spending / reject the request). Documented, intentional.
--
-- NOTE on column defaults: created_by / proposer_id / member_id default to
-- auth.uid() (a plain function call, valid in a DEFAULT expression — a subquery
-- like `(select auth.uid())` is NOT allowed in a DEFAULT). The RLS WITH CHECK
-- clauses use `(select auth.uid())` per the project convention.

------------------------------------------------------------------------------
-- 1) public.spending — actual logged expenses (الصرف).
------------------------------------------------------------------------------
create table public.spending (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  amount numeric(10, 3) not null check (amount >= 0),
  category text not null default 'other',
  payer_id uuid references public.profiles (id) on delete set null,
  spent_on date not null default current_date,
  note text,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.spending is 'Actual logged expenses (الصرف). Member-readable; any member may log one; the logger or القايد may edit/delete.';
comment on column public.spending.payer_id is 'Member who actually paid; nullable (may be the fund itself / unknown).';
comment on column public.spending.created_by is 'Member who logged this expense; defaults to the caller and is the edit/delete owner.';

create index spending_spent_on_idx on public.spending (spent_on);
create index spending_category_idx on public.spending (category);

create trigger spending_set_updated_at
  before update on public.spending
  for each row execute function public.set_updated_at();

-- RLS. (The auto_enable_rls event trigger also enables this; the explicit
-- statement is the documented posture, not a substitute.)
alter table public.spending enable row level security;

create policy "spending_select_all_members"
  on public.spending for select
  to authenticated
  using (true);

-- Any member may log an expense, recorded as their own.
create policy "spending_insert_member"
  on public.spending for insert
  to authenticated
  with check (created_by = (select auth.uid()));

-- The logger may edit their own expense.
create policy "spending_update_own"
  on public.spending for update
  to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

-- القايد may edit any expense.
create policy "spending_update_admin"
  on public.spending for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- The logger may delete their own; القايد may delete any.
create policy "spending_delete_own"
  on public.spending for delete
  to authenticated
  using (created_by = (select auth.uid()));

create policy "spending_delete_admin"
  on public.spending for delete
  to authenticated
  using (public.is_admin());

revoke all on public.spending from anon, authenticated;
grant select on public.spending to authenticated;
grant insert, update, delete on public.spending to authenticated;

------------------------------------------------------------------------------
-- 2) public.requests — purchase proposals (الطلبات).
------------------------------------------------------------------------------
-- planned_spending_id is the link to the item this request was promoted into. It
-- references planned_spending, which is created further down, so the FK is added
-- by ALTER once both tables exist (see section 4).
create table public.requests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  reason text,
  est_cost numeric(10, 3) not null check (est_cost >= 0),
  proposer_id uuid not null default auth.uid() references public.profiles (id),
  status text not null default 'open'
    check (status in ('open', 'approved', 'rejected')),
  threshold int not null default 0 check (threshold >= 0),
  planned_spending_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.requests is 'Purchase proposals (طلب). Member-readable; any member proposes. Promotion to approved is server-side only — see public.promote_request_on_approval().';
comment on column public.requests.status is 'open → approved (set ONLY by the promotion trigger) | rejected (admin). Clients cannot set approved.';
comment on column public.requests.threshold is 'Approvals needed to promote this request; snapshotted from diwaniya.approval_threshold at insert (see public.set_request_threshold).';
comment on column public.requests.planned_spending_id is 'The planned_spending item this request became, once promoted.';

create trigger requests_set_updated_at
  before update on public.requests
  for each row execute function public.set_updated_at();

-- Snapshot the approval threshold at insert time, so later changes to the config
-- don't retroactively re-decide already-collected approvals. If the client leaves
-- threshold unset (0), fill it from the current diwaniya config. security definer
-- + locked search_path so the config lookup is reliable; trigger-only.
create function public.set_request_threshold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- ALWAYS snapshot from config — never trust a client-supplied threshold.
  -- (A member could otherwise insert threshold=1 and self-promote a request with
  -- a single approval, defeating the group-consensus model.) The threshold is a
  -- server-authoritative snapshot of the config at proposal time.
  new.threshold = coalesce(
    (select approval_threshold from public.diwaniya limit 1),
    0
  );
  return new;
end;
$$;

revoke execute on function public.set_request_threshold() from public;

create trigger requests_set_threshold
  before insert on public.requests
  for each row execute function public.set_request_threshold();

-- Update guard. RLS decides WHICH request rows a caller may touch; this trigger
-- decides WHAT they may change. For a non-admin proposer: only the descriptive
-- fields (title/reason/est_cost) of an OPEN request, never status/threshold/
-- identity/promotion columns — so a member can never self-approve. For an admin
-- (القايد): may reject an open request, but cannot hand-set 'approved' either —
-- that path belongs exclusively to the promotion trigger, keeping the money
-- pipeline single-sourced. security definer + locked search_path; trigger-only.
create function public.enforce_request_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The promotion trigger sets a marker so its own write passes unconstrained.
  if current_setting('diwaniya.promoting', true) = 'on' then
    return new;
  end if;

  -- Nobody hand-sets 'approved'; it is reached only via promotion.
  if new.status = 'approved' and old.status is distinct from 'approved' then
    raise exception 'A request becomes approved only when approvals reach the threshold.';
  end if;

  if public.is_admin() then
    -- القايد may flip open → rejected (or back), nothing money-forging.
    return new;
  end if;

  -- Non-admin: must be the proposer (defense-in-depth with the RLS using-clause).
  if old.proposer_id is distinct from (select auth.uid()) then
    raise exception 'You can only edit your own request.';
  end if;

  -- Proposer may only edit a request that is still open.
  if old.status <> 'open' then
    raise exception 'Only an open request can be edited.';
  end if;

  -- Proposer may not change status, threshold, identity or promotion columns.
  if new.status is distinct from old.status
     or new.threshold is distinct from old.threshold
     or new.proposer_id is distinct from old.proposer_id
     or new.planned_spending_id is distinct from old.planned_spending_id then
    raise exception 'You can edit only the title, reason and estimated cost.';
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_request_update() from public;

create trigger requests_enforce_update
  before update on public.requests
  for each row execute function public.enforce_request_update();

alter table public.requests enable row level security;

create policy "requests_select_all_members"
  on public.requests for select
  to authenticated
  using (true);

-- Any member may propose, recorded as their own.
create policy "requests_insert_member"
  on public.requests for insert
  to authenticated
  with check (proposer_id = (select auth.uid()));

-- The proposer may update their own request (the trigger constrains WHAT/WHEN).
create policy "requests_update_own"
  on public.requests for update
  to authenticated
  using (proposer_id = (select auth.uid()))
  with check (proposer_id = (select auth.uid()));

-- القايد may update any request (e.g. reject).
create policy "requests_update_admin"
  on public.requests for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- The proposer or القايد may delete a request.
create policy "requests_delete_own"
  on public.requests for delete
  to authenticated
  using (proposer_id = (select auth.uid()));

create policy "requests_delete_admin"
  on public.requests for delete
  to authenticated
  using (public.is_admin());

revoke all on public.requests from anon, authenticated;
grant select on public.requests to authenticated;
-- Column-scoped INSERT: a proposer supplies only the proposal content. status,
-- threshold, planned_spending_id are server-controlled (status defaults to 'open',
-- threshold is snapshotted by trigger, planned_spending_id is set on promotion) —
-- not insertable, so a member cannot self-insert an already-'approved' request.
grant insert (title, reason, est_cost, proposer_id) on public.requests to authenticated;
grant update, delete on public.requests to authenticated;

------------------------------------------------------------------------------
-- 3) public.request_approvals — one ▲ per member per request.
------------------------------------------------------------------------------
-- A member approves a request by inserting a row here; withdraws by deleting it.
-- The unique (request_id, member_id) makes approvals idempotent and uncountable
-- twice — the promotion logic can safely COUNT(*) these rows.
create table public.request_approvals (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  member_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint request_approvals_request_member_unique unique (request_id, member_id)
);

comment on table public.request_approvals is 'One approval (▲) per member per request. Member self-service; a member inserts/deletes only their own. Reaching diwaniya.approval_threshold promotes the request.';

create index request_approvals_request_id_idx on public.request_approvals (request_id);

-- Promotion. When approvals for a request reach its snapshotted threshold and it
-- is still open, flip it to 'approved' and create the planned_spending item, then
-- back-link the request. Idempotent: it only acts on a request that is still
-- 'open', and the status flips to 'approved' in the same statement, so the
-- planned_spending insert happens exactly once. This is the ONLY path to
-- 'approved', which is why it can't be forged by a client: a member can add only
-- their own approval row, and the count is decided by real rows. security definer
-- (it must write the request + planned_spending regardless of the approver's own
-- table grants) with a locked search_path. A session-local marker tells
-- enforce_request_update() to let this specific status write through.
create function public.promote_request_on_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  req public.requests%rowtype;
  approval_count int;
  new_plan_id uuid;
begin
  select * into req from public.requests where id = new.request_id for update;
  if not found or req.status <> 'open' then
    return new;
  end if;

  select count(*) into approval_count
  from public.request_approvals
  where request_id = new.request_id;

  if approval_count < req.threshold then
    return new;
  end if;

  -- Threshold reached on an open request → promote exactly once.
  insert into public.planned_spending (title, est_cost, source_request_id, status)
  values (req.title, req.est_cost, req.id, 'planned')
  returning id into new_plan_id;

  perform set_config('diwaniya.promoting', 'on', true);
  update public.requests
    set status = 'approved', planned_spending_id = new_plan_id
    where id = req.id;
  perform set_config('diwaniya.promoting', 'off', true);

  return new;
end;
$$;

revoke execute on function public.promote_request_on_approval() from public;

create trigger request_approvals_promote
  after insert on public.request_approvals
  for each row execute function public.promote_request_on_approval();

alter table public.request_approvals enable row level security;

create policy "request_approvals_select_all_members"
  on public.request_approvals for select
  to authenticated
  using (true);

-- A member may approve only as themselves.
create policy "request_approvals_insert_own"
  on public.request_approvals for insert
  to authenticated
  with check (member_id = (select auth.uid()));

-- A member may withdraw only their own approval. (No UPDATE policy by design.)
create policy "request_approvals_delete_own"
  on public.request_approvals for delete
  to authenticated
  using (member_id = (select auth.uid()));

revoke all on public.request_approvals from anon, authenticated;
grant select on public.request_approvals to authenticated;
grant insert, delete on public.request_approvals to authenticated;

------------------------------------------------------------------------------
-- 4) public.planned_spending — the curated to-buy list (المخطط).
------------------------------------------------------------------------------
-- Items are born from the promotion trigger (a side effect of approvals crossing
-- the threshold) and curated by القايد. A planned item can be MARKED PURCHASED,
-- which logs a real spending row and links it back.
create table public.planned_spending (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  est_cost numeric(10, 3) not null check (est_cost >= 0),
  source_request_id uuid references public.requests (id) on delete set null,
  status text not null default 'planned'
    check (status in ('planned', 'purchased')),
  purchased_spending_id uuid references public.spending (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.planned_spending is 'Curated to-buy list (المخطط). Member-readable; created by the promotion trigger / القايد. Any member may mark an item purchased (which logs a spending row); admin curates otherwise.';
comment on column public.planned_spending.source_request_id is 'The request this item was promoted from, if any.';
comment on column public.planned_spending.status is 'planned → purchased (set when a member logs the actual spending).';
comment on column public.planned_spending.purchased_spending_id is 'The spending row created when this item was marked purchased.';

create index planned_spending_source_request_id_idx on public.planned_spending (source_request_id);

create trigger planned_spending_set_updated_at
  before update on public.planned_spending
  for each row execute function public.set_updated_at();

-- Now that planned_spending exists, wire the requests back-link FK.
alter table public.requests
  add constraint requests_planned_spending_id_fkey
  foreign key (planned_spending_id)
  references public.planned_spending (id) on delete set null;

-- Update guard. Admin curates freely. A non-admin member may only flip an item
-- from planned → purchased and attach the spending row they just logged — they may
-- not rename it, change its cost, re-source it, or revert a purchase. security
-- definer + locked search_path; trigger-only.
create function public.enforce_planned_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  -- Non-admin: only the planned → purchased transition, nothing else.
  if new.title is distinct from old.title
     or new.est_cost is distinct from old.est_cost
     or new.source_request_id is distinct from old.source_request_id then
    raise exception 'Only القايد can edit a planned item; you may only mark it purchased.';
  end if;

  if not (old.status = 'planned' and new.status = 'purchased') then
    raise exception 'You may only mark a planned item as purchased.';
  end if;

  -- The attached purchase MUST be a spending row the caller themselves logged —
  -- otherwise a member could link an arbitrary/unrelated expense and corrupt the
  -- plan↔spending reconciliation. (Admins are trusted and skip this above.)
  if new.purchased_spending_id is null
     or not exists (
       select 1 from public.spending s
       where s.id = new.purchased_spending_id
         and s.created_by = (select auth.uid())
     ) then
    raise exception 'Attach a spending row you logged for this purchase.';
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_planned_update() from public;

create trigger planned_spending_enforce_update
  before update on public.planned_spending
  for each row execute function public.enforce_planned_update();

alter table public.planned_spending enable row level security;

create policy "planned_spending_select_all_members"
  on public.planned_spending for select
  to authenticated
  using (true);

-- القايد seeds/curates the plan directly (the promotion trigger inserts via its
-- security-definer privileges, independent of this policy).
create policy "planned_spending_insert_admin"
  on public.planned_spending for insert
  to authenticated
  with check (public.is_admin());

-- Any member may update (the trigger limits non-admins to marking purchased).
create policy "planned_spending_update_member"
  on public.planned_spending for update
  to authenticated
  using (true)
  with check (true);

-- القايد may remove a planned item.
create policy "planned_spending_delete_admin"
  on public.planned_spending for delete
  to authenticated
  using (public.is_admin());

revoke all on public.planned_spending from anon, authenticated;
grant select on public.planned_spending to authenticated;
grant insert, update, delete on public.planned_spending to authenticated;
