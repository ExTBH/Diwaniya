-- Planned spending grows a calendar (المخطط له) — due dates, and the bills that
-- come back every month.
--
-- planned_spending was written for exactly one job: the landing place for a طلب
-- whose approvals crossed the threshold. It does that correctly and nothing else,
-- and this migration closes the five gaps that follow from that narrow origin:
--
--   1. No date of any kind — rent due tomorrow sorted below a coffee machine
--      somebody proposed this morning. → planned_spending.due_date.
--   2. No category — the purchase sheet had nothing to seed from, so every
--      recurring bill was logged as غير ذلك. → planned_spending.category.
--   3. No recurrence — rent was a row retyped monthly by a person who had to
--      remember unaided. → public.recurring_spending + a daily generator.
--   4. No reminder. → planned_due / planned_overdue in the daily sweep.
--   5. enforce_planned_update() whitelists by ENUMERATION: it rejects a non-admin
--      who changes title/est_cost/source_request_id, so any column added to this
--      table is, by default, absent from that list. Every column added below is
--      added to the trigger in this same migration — see section 4, which also
--      records why that branch is currently unreachable and kept anyway.
--
-- Shape: a DEFINITION (recurring_spending, القايد-written, edited rarely) that a
-- generator expands into OBLIGATIONS (planned_spending rows carrying a due_date),
-- which somebody confirms into MONEY (a spending row) by tapping اشتريته. The same
-- definition → occurrence split as chores → chore_occurrences, deliberately, so
-- there is one recurrence idiom in this codebase rather than two.
--
-- The alternative — a `recurring` flag on planned_spending that re-arms itself when
-- purchased — was rejected: one row would mean both «هذا الشهر» and «كل شهر», so
-- paying September's rent either erases September or silently mutates the
-- definition, and there is nowhere to record that August was skipped.
--
-- Nothing here auto-logs money. A generated occurrence never becomes a spending row
-- on its own: somebody must say اشتريته, because generating money movements from a
-- schedule means the books claim a payment nobody made.

------------------------------------------------------------------------------
-- 1) public.recurring_spending — the definition (القايد only).
------------------------------------------------------------------------------
create table public.recurring_spending (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  amount numeric(10, 3) not null check (amount >= 0),
  category text not null default 'other',
  frequency text not null
    check (frequency in ('monthly', 'yearly')),
  -- 1–31; 29–31 clamp to the last day of shorter months, exactly as chores.monthday.
  monthday smallint not null check (monthday between 1 and 31),
  month_of_year smallint check (month_of_year between 1 and 12),
  lead_days smallint not null default 3 check (lead_days between 0 and 31),
  starts_on date not null default current_date,
  ends_on date,
  active boolean not null default true,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint recurring_yearly_needs_month
    check (frequency <> 'yearly' or month_of_year is not null),
  constraint recurring_monthly_has_no_month
    check (frequency <> 'monthly' or month_of_year is null),
  constraint recurring_range_sane
    check (ends_on is null or ends_on >= starts_on)
);

comment on table public.recurring_spending is 'A bill that comes back (إيجار، إنترنت): the DEFINITION only. Member-readable; القايد-managed. Occurrences are planned_spending rows created server-side by public.generate_planned_spending() — never by a client.';
comment on column public.recurring_spending.amount is 'Expected amount, copied into each occurrence''s est_cost. The final figure is still confirmed at اشتريته, so a rent rise or a late fee costs one edit and never rewrites past occurrences.';
comment on column public.recurring_spending.frequency is 'monthly | yearly. Both carry monthday; yearly also carries month_of_year. `weekly` is deliberately absent — nothing this group pays is billed weekly, and an untested branch is worse than a missing one.';
comment on column public.recurring_spending.monthday is '1–31. A monthday beyond a given month''s length falls on that month''s last day.';
comment on column public.recurring_spending.lead_days is 'How many days before the due date the occurrence is generated and the nagging starts.';
comment on column public.recurring_spending.starts_on is 'Nothing is generated before this date — what stops a definition added today from backfilling a year of rent it was never going to pay.';
comment on column public.recurring_spending.ends_on is 'A lease that ends. Nothing is generated after it. NULL = open-ended.';
comment on column public.recurring_spending.active is 'The off switch. Inactive stops generation and keeps history — prefer it to DELETE, which orphans existing occurrences (source_recurring_id → NULL) and would let a re-created definition regenerate the same dates.';

create index recurring_spending_active_idx
  on public.recurring_spending (active)
  where active;

create trigger recurring_spending_set_updated_at
  before update on public.recurring_spending
  for each row execute function public.set_updated_at();

alter table public.recurring_spending enable row level security;

create policy "recurring_spending_select_all_members"
  on public.recurring_spending for select
  to authenticated
  using (true);

create policy "recurring_spending_insert_admin"
  on public.recurring_spending for insert
  to authenticated
  with check (public.is_admin());

create policy "recurring_spending_update_admin"
  on public.recurring_spending for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "recurring_spending_delete_admin"
  on public.recurring_spending for delete
  to authenticated
  using (public.is_admin());

revoke all on public.recurring_spending from anon, authenticated;
grant select on public.recurring_spending to authenticated;
-- created_by defaults to auth.uid() and is absent from the UPDATE grant: a
-- definition's author is not editable after the fact.
grant insert (title, amount, category, frequency, monthday, month_of_year, lead_days, starts_on, ends_on, active, created_by)
  on public.recurring_spending to authenticated;
grant update (title, amount, category, frequency, monthday, month_of_year, lead_days, starts_on, ends_on, active)
  on public.recurring_spending to authenticated;
grant delete on public.recurring_spending to authenticated;

------------------------------------------------------------------------------
-- 2) planned_spending gains a date, a category and a lineage.
------------------------------------------------------------------------------
alter table public.planned_spending
  add column due_date date,
  add column category text not null default 'other',
  add column source_recurring_id uuid references public.recurring_spending (id) on delete set null;

comment on column public.planned_spending.due_date is 'When this is owed. NULLABLE on purpose: a طلب-promoted item genuinely has no due date, and NULL means «متى ما صار», not «مستحقة اليوم».';
comment on column public.planned_spending.category is 'Spending category, seeded into the spending row at اشتريته. Free text like spending.category; the client enum-checks input only.';
comment on column public.planned_spending.source_recurring_id is 'The recurring definition that generated this occurrence. NULL for hand-added and طلب-promoted items. NOT client-writable — only the security-definer generator sets it.';

-- Idempotent generation: one occurrence per definition per due date, forever. This
-- index is the whole reason the generator can be re-run at will (and why it can
-- heal a week of dead cron in one pass).
create unique index planned_spending_recurring_due_uniq
  on public.planned_spending (source_recurring_id, due_date)
  where source_recurring_id is not null;

-- Serves both the sorted مستحق list and the daily reminder sweep.
create index planned_spending_open_due_idx
  on public.planned_spending (due_date)
  where status = 'planned';

-- NOTE: `status` deliberately does NOT gain an 'overdue' value. Overdue is derived
-- (status = 'planned' and due_date < today) because a stored third state needs a
-- cron to maintain it and is wrong between midnight and whenever that cron runs.
-- The same call was already made for chores.

------------------------------------------------------------------------------
-- 3) Column-scoped grants replace the blanket ones.
------------------------------------------------------------------------------
-- Before: `grant insert, update, delete on public.planned_spending`. A table-wide
-- UPDATE grant means every new column is reachable from a client, and the only
-- thing standing between a member and it is the enumeration in section 4. Scoping
-- the grant makes source_recurring_id unreachable at the SQL level as well — a
-- client can never forge a row claiming to be a generated occurrence and collide
-- with the unique index above.
revoke insert, update on public.planned_spending from authenticated;

grant insert (title, est_cost, category, due_date, source_request_id)
  on public.planned_spending to authenticated;
grant update (title, est_cost, category, due_date, status, purchased_spending_id)
  on public.planned_spending to authenticated;

------------------------------------------------------------------------------
-- 4) enforce_planned_update() — the three lines that keep the feature honest.
------------------------------------------------------------------------------
-- Unchanged in shape: القايد curates freely, a non-admin may ONLY flip
-- planned → purchased and attach a spending row they logged themselves. What
-- changes is the enumeration: without category / due_date / source_recurring_id in
-- it, a member marking rent purchased could also move its due date or re-file it
-- under another category on the way through.
--
-- HONEST NOTE ON REACH. That non-admin branch is unreachable as the schema stands:
-- 20260620212415 dropped planned_spending_update_member, so RLS denies a non-admin
-- UPDATE before this trigger is ever consulted (verified — the UPDATE plan carries
-- `Filter: is_admin()`). This is therefore defence in depth, not a live hole being
-- closed. It is still worth writing, because the trigger is the documented contract
-- for what a non-admin may change, and the day that member policy comes back — the
-- original design intended members to mark items purchased — a stale enumeration
-- would silently hand them three more columns.
create or replace function public.enforce_planned_update()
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
     or new.category is distinct from old.category
     or new.due_date is distinct from old.due_date
     or new.source_request_id is distinct from old.source_request_id
     or new.source_recurring_id is distinct from old.source_recurring_id then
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

comment on function public.enforce_planned_update() is 'BEFORE UPDATE on planned_spending: القايد curates freely; a non-admin may ONLY flip planned → purchased and attach a spending row they logged. The rejection list must name EVERY client-writable column — an unlisted column is a column any member can edit while marking an item purchased. security definer; trigger-only.';

revoke execute on function public.enforce_planned_update() from public;
revoke execute on function public.enforce_planned_update() from anon, authenticated;

------------------------------------------------------------------------------
-- 5) public.generate_planned_spending — the windowed, self-healing generator.
------------------------------------------------------------------------------
-- Mirrors generate_chore_occurrences() in structure, security posture and cron
-- guarding, and differs in exactly one way, which is the whole point:
--
--   Chores are today-only with no catch-up. Bills are not. A missed sweep on a
--   chore means yesterday's sweeping is simply not owed any more. A rent
--   occurrence that failed to generate is still owed.
--
-- So this is WINDOWED, not today-only. For each active definition it walks every
-- due date in
--
--     [ greatest(starts_on, today - 31) , least(coalesce(ends_on, ∞), today + lead_days) ]
--
-- and inserts an occurrence for each, `on conflict do nothing` against
-- planned_spending_recurring_due_uniq. A week of dead cron heals on the next run;
-- two runs in one hour change nothing. The 31-day back window is what stops a
-- definition added today from backfilling a year of rent nobody was ever going to
-- pay.
--
-- security definer (it writes source_recurring_id, which no client may) + locked
-- search_path. Execute is revoked from public and granted to authenticated with the
-- real gate INSIDE: القايد may run it manually ("ولّدها الحين") and the cron context
-- (no JWT → auth.uid() is null) may run it; an ordinary member gets an exception.
create function public.generate_planned_spending()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date;
  r record;
  win_start date;
  win_end date;
  month_start date;
  last_dom int;
  occ_date date;
  inserted_now integer;
  inserted integer := 0;
begin
  if not (public.is_admin() or (select auth.uid()) is null) then
    raise exception 'Only القايد (or the scheduler) may generate planned spending.';
  end if;

  today := (now() at time zone 'Asia/Bahrain')::date;

  for r in
    select * from public.recurring_spending where active for update
  loop
    win_start := greatest(r.starts_on, today - 31);
    win_end := least(coalesce(r.ends_on, 'infinity'::date), today + r.lead_days);
    continue when win_end < win_start;

    for month_start in
      select generate_series(
        date_trunc('month', win_start)::date,
        date_trunc('month', win_end)::date,
        interval '1 month'
      )::date
    loop
      -- A yearly bill only fires in its own month.
      continue when r.frequency = 'yearly'
        and extract(month from month_start)::int <> r.month_of_year;

      -- Clamp: a monthday beyond this month's length falls on its last day.
      last_dom := extract(day from (month_start + interval '1 month - 1 day'))::int;
      occ_date := month_start + (least(r.monthday, last_dom) - 1);

      continue when occ_date < win_start or occ_date > win_end;

      insert into public.planned_spending
        (title, est_cost, category, due_date, source_recurring_id)
      values
        (r.title, r.amount, r.category, occ_date, r.id)
      on conflict (source_recurring_id, due_date) where source_recurring_id is not null
        do nothing;

      -- row_count, not a blind +1: with `do nothing` doing the heavy lifting most
      -- runs insert nothing at all, and القايد's "ولّدها الحين" toast must not
      -- claim it created occurrences that already existed.
      get diagnostics inserted_now = row_count;
      inserted := inserted + inserted_now;
    end loop;
  end loop;

  return inserted;
end;
$$;

comment on function public.generate_planned_spending() is 'Server-side generator: expands every active recurring_spending definition into planned_spending occurrences for each due date in [greatest(starts_on, today-31), least(ends_on, today+lead_days)] (Asia/Bahrain). Windowed and self-healing rather than today-only — a bill that failed to generate is still owed — and fully idempotent via planned_spending_recurring_due_uniq. Month-end clamping for monthday 29–31. Callable by القايد (manual run) or the cron context (no JWT); ordinary members are rejected inside. Returns the number of occurrences actually created (0 on a no-op re-run).';

revoke execute on function public.generate_planned_spending() from public;
grant execute on function public.generate_planned_spending() to authenticated;

------------------------------------------------------------------------------
-- 6) notifications: two new types.
------------------------------------------------------------------------------
-- Both target القايد ONLY, and that is a decision rather than an oversight:
-- القايد is the only person who can act on them — spending inserts are admin-locked
-- (20260620212415) and the اشتريته button is admin-gated — so telling nine people
-- about a bill they cannot pay is noise, and noise is what gets notifications
-- switched off. The group still hears about the money through spending_added the
-- moment the bill is actually paid. If the group would rather see a late rent, it
-- is one call swapped for notify_all_except in one function.
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_created', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic',
    'instant_vote_created', 'request_created', 'request_rejected',
    'month_opened', 'payment_confirmed', 'event_created',
    'payment_claim_pending', 'chore_overdue',
    'vote_closed', 'instant_vote_result', 'request_promoted', 'month_closed',
    'event_updated', 'spending_added', 'member_joined', 'admin_granted',
    'request_reopened',
    -- A planned item is coming due / has gone past its date. القايد only.
    'planned_due', 'planned_overdue'
  ));

comment on column public.notifications.type is 'Closed set of 27, mirrored 1:1 by the client''s notificationTypeSchema and its exhaustive TYPE_ICON Record. Adding a value here without adding its icon is a client typecheck failure, which is the point of the constraint.';

------------------------------------------------------------------------------
-- 7) The daily sweep gains a fourth block.
------------------------------------------------------------------------------
-- Rows 14, 17 and 23 are unchanged, copied verbatim. The new block belongs HERE
-- rather than in a job of its own because this function's own header argues for
-- one job covering every day-granular reminder — and this is one.
create or replace function public.send_daily_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today_local date := (now() at time zone 'Asia/Bahrain')::date;
  inserted integer := 0;
  r record;
  targets uuid[];
begin
  --------------------------------------------------------------------------
  -- Row 14 — still unpaid, every day until it is paid.
  --------------------------------------------------------------------------
  -- No grace period: the group's answer to "which day of the month?" was "from
  -- the day the cycle is started". So this fires from the month's opening day.
  --
  -- FIVE messages, rotated rather than random-per-run: the variant is picked by
  -- hashing (month, member, day), so it is stable if the sweep is re-run on the
  -- same day, differs between members on the same day, and moves for a member
  -- from one day to the next. A member who is nine days late gets nine different
  -- naggings instead of the same sentence nine times, which is the only thing
  -- that makes a daily reminder tolerable.
  for r in
    select
      pay.id,
      pay.member_id,
      pay.month,
      pay.base_amount + pay.major_extra as owed,
      (
        ('x' || md5(pay.month::text || pay.member_id::text || today_local::text))
          ::bit(32)::bigint % 5
      ) as variant
    from public.payments pay
    join public.fund_months f on f.month = pay.month
    where f.status = 'open'
      and pay.status = 'unpaid'
      -- Not before the month was actually opened.
      and (f.created_at at time zone 'Asia/Bahrain')::date <= today_local
      -- The month_opened announcement already spoke today; don't double up on it.
      and not exists (
        select 1
        from public.notifications n
        where n.member_id = pay.member_id
          and n.type = 'month_opened'
          and (n.created_at at time zone 'Asia/Bahrain')::date = today_local
      )
  loop
    inserted := inserted + public.notify_members(
      targets => array[r.member_id],
      p_type  => 'payment_due',
      p_title => case r.variant
                   when 0 then 'قسط الشهر'
                   when 1 then 'تذكير رقم ما ندري كم'
                   when 2 then 'الصندوق يسأل عنك'
                   when 3 then 'لا تخلينا نلح'
                   else        'يا صاحب القسط'
                 end,
      p_body  => case r.variant
                   when 0 then 'قسط ' || public.ar_month_year(r.month)
                                || ' بعده ما وصل — الصندوق قاعد ينطرك'
                   when 1 then 'قسط ' || public.ar_month_year(r.month)
                                || ' بعده معلّق — بنرجع باچر، وبعد باچر'
                   when 2 then public.ar_bhd(r.owed) || ' ناقصة منك لشهر '
                                || public.ar_month_year(r.month)
                                || ' — دقيقة وحدة وتخلص من طقّتنا'
                   when 3 then 'قسط ' || public.ar_month_year(r.month)
                                || ' بعده ما انحط — سوّها وريّح روحك وريّحنا'
                   else        public.ar_month_year(r.month)
                                || ' قاعد يمشي وقسطك واقف — يلا عاد'
                 end,
      p_url        => '/payments',
      p_ref_id     => r.id,
      -- Per member per DAY: repeats tomorrow, never twice today.
      p_dedupe_key => 'payment_due:' || r.month::text || ':{member}:' || today_local::text
    );
  end loop;

  --------------------------------------------------------------------------
  -- Row 17 — a مناسبة is tomorrow.
  --------------------------------------------------------------------------
  -- Everyone, per the group's answer, not just members who RSVP'd going: the
  -- people who have NOT answered are exactly the ones a reminder is for.
  for r in
    select e.id, e.title, e.starts_at, e.place_text
    from public.events e
    where (e.starts_at at time zone 'Asia/Bahrain')::date = today_local + 1
  loop
    select array_agg(p.id) into targets from public.profiles p;
    continue when targets is null;

    inserted := inserted + public.notify_members(
      targets      => targets,
      p_type       => 'event_tomorrow',
      p_title      => 'باچر الموعد',
      p_body       => '«' || r.title || '» باچر ' || public.ar_when(r.starts_at)
                      || coalesce(' — ' || r.place_text, ''),
      p_url        => '/events/' || r.id::text,
      p_ref_id     => r.id,
      p_dedupe_key => 'event_tomorrow:' || r.id::text || ':{member}:' || today_local::text
    );
  end loop;

  --------------------------------------------------------------------------
  -- Row 23 — a chore from yesterday is still pending.
  --------------------------------------------------------------------------
  for r in
    select o.id, o.member_id, c.title
    from public.chore_occurrences o
    join public.chores c on c.id = o.chore_id
    where o.status = 'pending'
      and o.due_date = today_local - 1
  loop
    inserted := inserted + public.notify_members(
      targets      => array[r.member_id],
      p_type       => 'chore_overdue',
      p_title      => 'فاتتك مهمة',
      p_body       => '«' || r.title || '» من أمس بعدها معلّقة',
      p_url        => '/chores',
      p_ref_id     => r.id,
      -- Keyed on the occurrence, not the day: one nudge per missed chore, ever.
      -- Row 14 is the only reminder the group asked to repeat.
      p_dedupe_key => 'chore_overdue:' || r.id::text || ':{member}'
    );
  end loop;

  --------------------------------------------------------------------------
  -- A planned item is coming due, or has gone past its date. القايد only.
  --------------------------------------------------------------------------
  -- Both keyed per DAY, like row 14 and unlike row 23: a bill is the other thing
  -- the group agreed may keep asking, because unlike a missed chore it does not
  -- stop being owed and nobody else is going to pay it.
  --
  -- The lead window comes from the item's own definition where it has one
  -- (recurring), and defaults to 3 days for a hand-added item with a date.
  select array_agg(p.id) into targets from public.profiles p where p.is_admin;

  if targets is not null then
    for r in
      select
        ps.id,
        ps.title,
        ps.est_cost,
        ps.due_date,
        coalesce(rs.lead_days, 3) as lead_days
      from public.planned_spending ps
      left join public.recurring_spending rs on rs.id = ps.source_recurring_id
      where ps.status = 'planned'
        and ps.due_date is not null
        and ps.due_date >= today_local
        and ps.due_date <= today_local + coalesce(rs.lead_days, 3)
    loop
      inserted := inserted + public.notify_members(
        targets      => targets,
        p_type       => 'planned_due',
        p_title      => 'فيه فلوس مستحقة',
        p_body       => '«' || r.title || '» ' || public.ar_bhd(r.est_cost)
                        || case
                             when r.due_date = today_local then ' — مستحقة اليوم'
                             when r.due_date = today_local + 1 then ' — مستحقة باچر'
                             else ' — مستحقة ' || public.ar_day_month(r.due_date)
                           end,
        p_url        => '/spending',
        p_ref_id     => r.id,
        p_dedupe_key => 'planned_due:' || r.id::text || ':{member}:' || today_local::text
      );
    end loop;

    for r in
      select ps.id, ps.title, ps.est_cost, ps.due_date
      from public.planned_spending ps
      where ps.status = 'planned'
        and ps.due_date is not null
        and ps.due_date < today_local
    loop
      inserted := inserted + public.notify_members(
        targets      => targets,
        p_type       => 'planned_overdue',
        p_title       => 'فات موعدها',
        p_body       => '«' || r.title || '» كانت مستحقة '
                        || public.ar_day_month(r.due_date) || ' وبعدها ما انصرفت',
        p_url        => '/spending',
        p_ref_id     => r.id,
        p_dedupe_key => 'planned_overdue:' || r.id::text || ':{member}:' || today_local::text
      );
    end loop;
  end if;

  return inserted;
end;
$$;

comment on function public.send_daily_reminders() is 'Daily sweep at 10:10 Bahrain (07:10 UTC) covering plan rows 14 (still unpaid — repeats daily until paid, rotating five messages), 17 (مناسبة tomorrow, everyone), 23 (chore still pending from yesterday, once) and planned spending coming due / overdue (القايد only, daily until it is bought). All dates are reasoned in Asia/Bahrain local time. Idempotent per (subject, member, local day) via notifications.dedupe_key. Returns rows inserted.';

revoke execute on function public.send_daily_reminders() from public;
revoke execute on function public.send_daily_reminders() from anon, authenticated;

------------------------------------------------------------------------------
-- 8) pg_cron — generation five minutes before the sweep reads it.
------------------------------------------------------------------------------
-- Existing jobs: 07:00 chores, 07:10 reminders, 07:20 keepalive (UTC; +3 = Bahrain).
-- Generation must land BEFORE the sweep, or a bill generated today is first nagged
-- about tomorrow. Guarded like every other pg_cron block in this repo so a local
-- `supabase db reset` without the extension still applies the migration.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'generate-planned-spending',
      '5 7 * * *',
      'select public.generate_planned_spending();'
    );
  end if;
exception
  when others then
    raise notice 'Could not schedule generate-planned-spending (%). Schedule it by hand after deploy.', sqlerrm;
end $$;
