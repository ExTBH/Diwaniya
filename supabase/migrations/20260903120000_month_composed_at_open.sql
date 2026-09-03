-- The month is COMPOSED at the moment it is opened — and a قسط is one number.
--
-- Until now, opening a month was two acts with a lie in the middle: القايد hit
-- «افتح شهر جديد», which provisioned every member at `diwaniya.base_split` and
-- computed a target from `base_split × member_target`; only afterwards did he
-- compose دوران الكبار, which then rewrote every listed member's
-- `payments.major_extra` and carried the target along. Between those two acts the
-- board stated amounts nobody had chosen, and the group's answer to that was
-- unambiguous: **there are no default amounts. القايد sets every member's قسط,
-- and marks who is a كبير, at the moment the month is opened.**
--
-- That also settles a second thing the group was tripping over. A member's قسط
-- came from three places at once — their snapshotted `base_amount`, their
-- `major_extra`, and (on the payments screen) a breakdown recomputed from the
-- CURRENT `base_split` and the whole group's rotation total. Three numbers, two
-- of them about other people, under a heading that says «قسطك». So:
--
--   * `payments.base_amount` → `payments.amount`. It is the whole قسط now, not
--     the base half of one. The name was the last thing implying a second half.
--   * `payments.major_extra` → DROPPED, folded into `amount` (see §2). The
--     surcharge is not a separate debt; it was only ever part of what a member
--     owes this month.
--   * `payments.is_major` → NEW. كبير is now a MARK, not an arithmetic
--     side-effect: it says who is carrying more this month, and the amount next
--     to it already says how much.
--   * `public.major_rotation` → DROPPED, table and all. It existed to hold
--     (month, member, extra_amount) — every column of which is now on the
--     payment row, which is where the money already lived. One source of truth
--     for one fact; the previous model kept two and made `set_major_rotation`
--     responsible for holding them in step.
--   * `diwaniya.base_split` / `member_target` STAY, demoted to what they always
--     really were: the number the composition sheet PRE-FILLS each row with, and
--     the roster size the group is sized for. Nothing derives money from them any
--     more — `fund_months.target` is now the sum of the month's own rows, so the
--     goal cannot disagree with the أقساط that justify it.
--
-- ── DATA MIGRATION (§2) ─────────────────────────────────────────────────────
-- No money is lost or restated: every existing row keeps the exact total it
-- owed (`amount := base_amount + major_extra`), and every member who was on a
-- month's rotation — or who carried a surcharge without one — comes out marked
-- `is_major`. Past months therefore read the same as they did before, with the
-- breakdown collapsed into the one number that was always their sum.
--
-- ── WHAT REPLACES set_major_rotation (§4) ───────────────────────────────────
-- `public.set_month_composition(month, entries)` — the SINGLE atomic writer for
-- a month. It opens the month if it isn't open, upserts one payment row per
-- entry, drops the rows of members no longer in the composition (only while
-- they are still unpaid), and sets the target to the sum of what the month's
-- rows now owe. Same transaction, same admin gate, same SECURITY INVOKER
-- posture as its predecessor: a transaction wrapper, never an RLS bypass.
--
-- It is BOTH the open and the edit path, deliberately. القايد edits a live month
-- freely — raise someone's قسط, add a member who joined mid-month, mark another
-- as كبير — and every one of those is the same call with a different array.

------------------------------------------------------------------------------
-- 1) payments — one amount, one mark.
------------------------------------------------------------------------------
alter table public.payments rename column base_amount to amount;

alter table public.payments
  add column is_major boolean not null default false;

-- Cosmetic: keep the check constraint's name in step with the column. Guarded
-- because a deploy must never fail on a statement that changes no behaviour —
-- the name is whatever the original inline `check (base_amount >= 0)` was
-- auto-named, and this migration has already cost one failed deploy.
do $$
begin
  if exists (
    select 1
    from pg_constraint
    where conname = 'payments_base_amount_check'
      and conrelid = 'public.payments'::regclass
  ) then
    alter table public.payments
      rename constraint payments_base_amount_check to payments_amount_check;
  end if;
end
$$;

------------------------------------------------------------------------------
-- 2) Fold the surcharge into the amount, and derive the mark from it.
------------------------------------------------------------------------------
-- Runs BEFORE major_extra/major_rotation are dropped, and reads both: a member
-- is a كبير for a month if they were on that month's rotation, or if they were
-- carrying a surcharge on the payment row itself (the two agree everywhere the
-- invariant held; the OR is what makes this migration not depend on that).
--
-- THE GUARD HAS TO COME OFF FOR THIS ONE STATEMENT. `payments` carries a BEFORE
-- UPDATE trigger (enforce_payment_update) whose whole job is to refuse an edit
-- to the money columns from anyone who is not القايد — and a migration is never
-- القايد: it runs with no JWT, so `is_admin()` is false and `auth.uid()` is
-- null, and the very first row raises «You can only update your own payment».
--
-- That is not hypothetical: this migration passed a local `supabase db reset`
-- and then failed on the first real deploy, because a reset applies migrations
-- to an EMPTY payments table (the seed runs afterwards), so the UPDATE touched
-- zero rows and the row trigger never fired. On the live database it touches
-- every قسط the group has ever recorded.
--
-- Disabling the trigger for the fold is the honest fix — narrower than loosening
-- the guard itself, which would have to start trusting a null `auth.uid()` and
-- would therefore weaken it for every other caller forever. The re-enable is not
-- a loose end: `supabase db push` runs each migration inside a transaction, so
-- if anything below fails the DISABLE rolls back with it and the guard is never
-- left off. It names the one trigger (not `disable trigger all`) so the
-- updated_at stamp still fires — these rows genuinely changed.
alter table public.payments disable trigger payments_enforce_update;

update public.payments p
set
  amount = round(p.amount + p.major_extra, 3),
  is_major = p.major_extra > 0
    or exists (
      select 1
      from public.major_rotation r
      where r.month = p.month
        and r.member_id = p.member_id
    );

alter table public.payments enable trigger payments_enforce_update;

-- The surcharge column goes only after §2 has folded it into `amount`, so no
-- migration order can lose money. Its check constraint goes with it.
alter table public.payments drop column major_extra;

comment on table public.payments is 'Per-member monthly قسط. `amount` is the WHOLE amount that member owes for the month and `is_major` marks who is a كبير — both set by القايد when the month is composed (public.set_month_composition). Money state is admin-authoritative; members may only self-claim. See public.enforce_payment_update().';
comment on column public.payments.amount is 'The whole قسط this member owes for this month, in BHD. Chosen per member per month by القايد — there is no base/surcharge split any more (see 20260903120000).';
comment on column public.payments.is_major is 'This member is one of الكبار this month — a MARK, not money: `amount` already carries what they owe. Composed monthly; there is no lasting "this member is a كبير" flag.';

------------------------------------------------------------------------------
-- 3) enforce_payment_update — the same guard, on the new column names.
------------------------------------------------------------------------------
-- Unchanged in substance: a non-admin may still only self-claim, and may not
-- touch the money or identity columns. `base_amount`/`major_extra` in the guard
-- become `amount`/`is_major` — is_major joins the protected set because a member
-- marking themselves a كبير is exactly the kind of edit this trigger exists to
-- refuse.
create or replace function public.enforce_payment_update()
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
     or new.amount is distinct from old.amount
     or new.is_major is distinct from old.is_major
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

-- The column-scoped UPDATE grant follows the rename. `amount`/`is_major` are
-- granted for the same reason `major_extra` was: القايد rewrites them when he
-- composes the month, and the trigger above — not the grant — is what stops a
-- member from touching them.
revoke update on public.payments from authenticated;
grant update (status, claimed_at, amount, is_major) on public.payments to authenticated;

------------------------------------------------------------------------------
-- 4) set_month_composition — the single atomic writer for a month.
------------------------------------------------------------------------------
-- entries: [{ member_id: uuid, amount: numeric, is_major: boolean }]
--
-- An entry with amount 0 (or a member simply left out) means «this member owes
-- nothing this month» and gets NO payment row — that is how القايد excludes
-- somebody, and it is why the drop below exists. A row he is dropping that has
-- already been claimed or confirmed is KEPT, because deleting it would delete
-- money the group has actually collected; the return value says how many, so the
-- UI can tell him rather than silently disagreeing with him.
--
-- The target is not passed in and cannot be: it is the sum of the month's rows,
-- computed here after they are written. That is the whole point — a stored goal
-- that no longer matches the أقساط behind it was the previous model's standing
-- hazard (hence its "did the target follow?" reporting, now unnecessary).
create function public.set_month_composition(p_month date, p_entries jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_status  text;
  v_written integer := 0;
  v_dropped integer := 0;
  v_kept    integer := 0;
  v_target  numeric(10, 3);
begin
  if not public.is_admin() then
    raise exception 'Only القايد can compose the month.';
  end if;

  if p_month is null then
    raise exception 'A composition needs a month.';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'The composition must be a JSON array of {member_id, amount, is_major} entries.';
  end if;

  -- Validate the WHOLE payload before touching anything, so a malformed entry
  -- cannot leave the month half-composed.
  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
    where e.member_id is null or e.amount is null or e.amount < 0
  ) then
    raise exception 'Every entry needs a member_id and a non-negative amount.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
    group by e.member_id
    having count(*) > 1
  ) then
    raise exception 'A member can only appear once in a month''s composition.';
  end if;

  -- Lock the month row (if any) first: everything after this is decided against
  -- a month no concurrent writer can move underneath us.
  select f.status into v_status
  from public.fund_months f
  where f.month = p_month
  for update;

  if v_status = 'closed' then
    raise exception 'That month is closed — reopen it before changing its أقساط.';
  end if;

  -- 1) Open the month if it isn't already. The target is set at the end, from
  --    the rows themselves; 0 here is a placeholder that never survives the call.
  if v_status is null then
    insert into public.fund_months (month, target, status)
    values (p_month, 0, 'open');
  end if;

  -- 2) One payment row per participating member: their own amount, their own
  --    mark. An existing row keeps its status / claim / confirmation — القايد is
  --    editing what is owed, not undoing what has been paid.
  insert into public.payments (month, member_id, amount, is_major, status)
  select
    p_month,
    e.member_id,
    round(e.amount, 3),
    coalesce(e.is_major, false),
    'unpaid'
  from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
  where e.amount > 0
  on conflict (month, member_id) do update
    set amount   = excluded.amount,
        is_major = excluded.is_major;

  get diagnostics v_written = row_count;

  -- 3) Members no longer in the composition. Unpaid rows go; anything claimed or
  --    confirmed stays and is reported.
  select count(*) into v_kept
  from public.payments p
  where p.month = p_month
    and p.status <> 'unpaid'
    and not exists (
      select 1
      from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
      where e.member_id = p.member_id and e.amount > 0
    );

  delete from public.payments p
  where p.month = p_month
    and p.status = 'unpaid'
    and not exists (
      select 1
      from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
      where e.member_id = p.member_id and e.amount > 0
    );

  get diagnostics v_dropped = row_count;

  -- 4) The goal IS the sum of the rows. Computed, never supplied.
  select coalesce(sum(p.amount), 0) into v_target
  from public.payments p
  where p.month = p_month;

  update public.fund_months
  set target = v_target
  where month = p_month
    and target is distinct from v_target;

  return jsonb_build_object(
    'month', p_month,
    'target', v_target,
    'written', v_written,
    'dropped', v_dropped,
    'kept_paid', v_kept
  );
end;
$$;

comment on function public.set_month_composition(date, jsonb) is 'The SINGLE atomic writer for a month: opens it if needed, upserts one payment row per entry (each member''s own amount + كبير mark), drops the unpaid rows of members no longer in the composition (keeping any that are claimed/paid), and sets fund_months.target to the sum of the month''s rows — all in one transaction. Both the OPEN and the EDIT path. Admin-only; SECURITY INVOKER (a transaction wrapper, not an RLS bypass). Returns {month, target, written, dropped, kept_paid}.';

revoke execute on function public.set_month_composition(date, jsonb) from public;
revoke execute on function public.set_month_composition(date, jsonb) from anon;
grant execute on function public.set_month_composition(date, jsonb) to authenticated;

------------------------------------------------------------------------------
-- 5) The كبير heads-up moves to the payment row.
------------------------------------------------------------------------------
-- Row 11 of the notification matrix ("طلعت عليك القرعة") hung off an INSERT on
-- major_rotation. With the mark on the payment row, the same message hangs off
-- the row that carries it — fired when a member is composed as a كبير, or when
-- an edit marks an existing row. Body says the ONE amount they owe, because that
-- is now the only number: «هالشهر عليك ٩٠٫٠٠٠ د.ب — أنت من الكبار».
--
-- Kept as type 'rotation_drawn' on purpose: the client's TYPE_ICON map is an
-- exhaustive Record<NotificationType, …>, and this is the same event to the
-- member (money they did not choose), so a new type would buy nothing and cost a
-- client change. Dedupe stays per (month, member): editing an amount does not
-- re-announce it, and the payment_due sweep is what nags about what is owed.
drop trigger if exists major_rotation_notify_drawn on public.major_rotation;
drop function if exists public.on_major_rotation_drawn();

create function public.on_payment_major_marked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_major or new.amount <= 0 then
    return new;
  end if;

  perform public.notify_members(
    targets      => array[new.member_id],
    p_type       => 'rotation_drawn',
    p_title      => 'أنت من الكبار هالشهر',
    p_body       => 'هالشهر عليك ' || public.ar_bhd(new.amount) || ' — أنت من الكبار',
    p_url        => '/payments',
    p_ref_id     => new.id,
    p_dedupe_key => 'rotation_drawn:' || new.month::text || ':{member}'
  );

  return new;
end;
$$;

comment on function public.on_payment_major_marked() is 'AFTER INSERT/UPDATE on payments (plan row 11, re-homed): tell a member they are one of الكبار this month and what their قسط is. Skips unmarked and zero-amount rows. Deduped per (month, member), so editing the amount does not re-announce it. security definer; trigger-only.';

revoke execute on function public.on_payment_major_marked() from public;
revoke execute on function public.on_payment_major_marked() from anon, authenticated;

create trigger payments_notify_major
  after insert or update of is_major, amount on public.payments
  for each row execute function public.on_payment_major_marked();

------------------------------------------------------------------------------
-- 6) Drop the old model.
------------------------------------------------------------------------------
-- set_major_rotation first (it reads the table), then the table itself. Its
-- policies, grants, indexes and remaining triggers go with it.
drop function if exists public.set_major_rotation(date, jsonb);
drop table if exists public.major_rotation;

------------------------------------------------------------------------------
-- 7) «فتحنا شهر يديد» stops quoting one amount for everybody.
------------------------------------------------------------------------------
-- Row 10's body was «قسط سبتمبر ٢٠٢٦ صار متاح — ٦٠٫٠٠٠ د.ب لكل واحد», the
-- second half read straight off `diwaniya.base_split`. With the month composed
-- per member there IS no per-member figure to announce — the members on this
-- month pay 60, 70, 90 and 100 — so quoting one is simply false. It now points
-- the member at their own قسط instead, which the screen it links to states.
--
-- Everything else about the function is unchanged: still AFTER INSERT on an open
-- fund_months row, still everyone (القايد included), still null ref_id because
-- fund_months is keyed by a date rather than a uuid.
create or replace function public.on_fund_month_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => null,          -- everyone
    p_type   => 'month_opened',
    p_title  => 'فتحنا شهر يديد',
    p_body   => 'قسط ' || public.ar_month_year(new.month) || ' صار متاح — شوف قسطك',
    p_url    => '/payments',
    p_ref_id => null           -- fund_months is keyed by `month` (a date), not a uuid
  );

  return new;
end;
$$;

comment on function public.on_fund_month_opened() is 'AFTER INSERT on fund_months where status = open (plan row 10): announce the new قسط to every member, القايد included. Names no amount — every member''s قسط is their own now (see set_month_composition) — and links to /payments where theirs is stated. ref_id stays null because fund_months is keyed by a date, not a uuid. security definer; trigger-only.';

------------------------------------------------------------------------------
-- 8) send_daily_reminders — the same sweep, on the one amount.
------------------------------------------------------------------------------
-- Re-emitted verbatim from 20260902091000 with a single change: what a member
-- owes is `pay.amount`, not `pay.base_amount + pay.major_extra`. The function
-- body is repeated in full because that is how a Postgres function changes.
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
      pay.amount as owed,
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
