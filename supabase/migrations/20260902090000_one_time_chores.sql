-- One-time chores (مهمة مرة وحدة) — a task with a single date, not a recurrence.
--
-- 20260704203922_chores shipped daily / weekly / monthly only, so «رتّبوا
-- الديوانية قبل الجمعة» had no home: القايد's options were to invent a monthly
-- chore and delete it afterwards, or to not use the app. This adds
-- frequency='once' + chores.due_on and teaches the generator about it.
--
-- The design constraint that shapes everything here: a client STILL cannot create
-- an occurrence. chore_occurrences has no INSERT grant and no INSERT policy on
-- purpose ("a client cannot forge turns for anyone"), and this feature does not
-- get to bend that. A one-time chore is a chore DEFINITION that the generator
-- expands into exactly one occurrence — which is also why it reuses the pool, the
-- assignment modes, the done-toggle, the overdue nag and the history for free.
--
-- Three things are easy to get wrong and are handled explicitly:
--
--   1. IDEMPOTENCY. The existing guard is "does this chore have an occurrence
--      TODAY". For a once-chore generated on Tuesday, Wednesday's run compares
--      against Wednesday, finds nothing, and generates the task a SECOND time with
--      a new due_date — which the (chore_id, member_id, due_date) unique constraint
--      does not catch, because the date differs. For 'once' the guard becomes "any
--      occurrence at all, ever", and `active` is flipped false afterwards as a
--      second lock on the same door.
--
--   2. NO CATCH-UP is right for recurring chores and wrong here. The generator
--      header says a missed day is simply skipped — yesterday's sweep doesn't pile
--      up. But an unperformed one-off is still owed, so the match is `due_on <=
--      today`, not `= today`: a dead cron delays the task, it does not cancel it.
--
--   3. THE DATE MUST NOT BE IN THE PAST at insert. A CHECK cannot say that (now()
--      is not immutable), so it is a before-insert trigger. That is what keeps
--      due_date = due_on true in every case, instead of a clamp and a family of
--      "the task says today but the date says last week" bugs.
--
-- The notification stays 'chore_assigned' — the assignment is the same event, so
-- notifications_type_check is untouched at 25 values. Only the copy differs: a
-- recurring turn says «اليوم», a one-off says its date.

------------------------------------------------------------------------------
-- 1) public.ar_day_month — «٥ سبتمبر», the day a one-off falls on.
------------------------------------------------------------------------------
-- ar_month_year() is «سبتمبر ٢٠٢٦» (a قسط's month) and ar_when() needs a
-- timestamptz and prints a clock time. Neither fits a date-granular task, so this
-- is the third and last member of that family. Same posture as its siblings:
-- immutable, locked search_path, execute revoked from public AND by role name
-- (Supabase's default privileges grant execute to anon/authenticated on every new
-- public function, and those survive a revoke aimed at PUBLIC — HANDOFF gotcha 1).
create function public.ar_day_month(d date)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select public.ar_digits(extract(day from d)::text)
  || ' ' || (array[
       'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
       'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
     ])[extract(month from d)::int];
$$;

comment on function public.ar_day_month(date) is 'Date → «٥ سبتمبر» (day + ar-BH long month, Arabic-Indic digits), for date-granular notification copy. Mirrors formatDayMonth() in src/lib/format.ts.';

revoke execute on function public.ar_day_month(date) from public;
revoke execute on function public.ar_day_month(date) from anon, authenticated;

------------------------------------------------------------------------------
-- 2) chores.frequency gains 'once'; chores.due_on carries its date.
------------------------------------------------------------------------------
-- The original CHECK was declared inline on the column, so Postgres named it
-- chores_frequency_check. Re-create it with the new member of the enum-set.
alter table public.chores
  drop constraint chores_frequency_check;

alter table public.chores
  add constraint chores_frequency_check
  check (frequency in ('daily', 'weekly', 'monthly', 'once'));

alter table public.chores
  add column due_on date;

comment on column public.chores.due_on is 'The single date a frequency=once chore falls on. NULL for every recurring frequency (enforced both ways by the constraints below). May not be in the past at insert — see public.enforce_chore_due_on().';

-- Both halves matter. The first stops a dateless one-off (the generator would
-- never fire it); the second stops a stray date on a weekly chore quietly
-- implying a schedule the generator ignores.
alter table public.chores
  add constraint chores_once_needs_due_on
  check (frequency <> 'once' or due_on is not null);

alter table public.chores
  add constraint chores_recurring_has_no_due_on
  check (frequency = 'once' or due_on is null);

-- due_on is ordinary القايد-written input, exactly like monthday: it joins both
-- column-scoped grants. (rotation_pointer stays absent from both, as before.)
grant insert (title, description, frequency, weekday, monthday, due_on, assignment_mode, assignees_per_occurrence, active, created_by)
  on public.chores to authenticated;
grant update (title, description, frequency, weekday, monthday, due_on, assignment_mode, assignees_per_occurrence, active)
  on public.chores to authenticated;

------------------------------------------------------------------------------
-- 3) A one-off may not be created in the past.
------------------------------------------------------------------------------
-- Bahrain-local "today", like every other date decision in this schema. Insert
-- only: القايد moving an existing task's date is a correction and may legitimately
-- land on today or (for a task already generated) a date now behind us.
create function public.enforce_chore_due_on()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.frequency = 'once'
     and new.due_on < (now() at time zone 'Asia/Bahrain')::date then
    raise exception 'ما نقدر نسوي مهمة لأمس — اختر تاريخ اليوم أو بعده.';
  end if;

  return new;
end;
$$;

comment on function public.enforce_chore_due_on() is 'BEFORE INSERT on chores: a frequency=once chore may not be dated before today (Asia/Bahrain). Expresses what a CHECK cannot — now() is not immutable. Trigger-only (execute revoked).';

revoke execute on function public.enforce_chore_due_on() from public;
revoke execute on function public.enforce_chore_due_on() from anon, authenticated;

create trigger chores_enforce_due_on
  before insert on public.chores
  for each row execute function public.enforce_chore_due_on();

------------------------------------------------------------------------------
-- 4) The generator learns about 'once'.
------------------------------------------------------------------------------
-- Recreated wholesale (create or replace keeps the existing grants). Diff against
-- 20260704203922, all four changes flagged inline with [once]:
--   * due-chore selection matches `due_on <= today` (header note 2);
--   * the idempotency guard splits (header note 1);
--   * the occurrence carries due_on, not today, so a late generation is honestly
--     labelled late and the row-23 overdue nag has a real date to reason about;
--   * the chore deactivates itself after its one expansion.
create or replace function public.generate_chore_occurrences()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date;
  today_dow int;      -- 0=Sunday … 6=Saturday (matches chores.weekday / JS getDay())
  today_dom int;
  month_last_dom int; -- last day-of-month, for the 29–31 clamp
  c record;
  occurrence_date date; -- [once] due_on for a one-off, today for everything else
  pool uuid[];
  n int;
  k int;
  i int;
  assignee uuid;
  inserted integer := 0;
begin
  if not (public.is_admin() or (select auth.uid()) is null) then
    raise exception 'Only القايد (or the scheduler) may generate chore occurrences.';
  end if;

  today := (now() at time zone 'Asia/Bahrain')::date;
  today_dow := extract(dow from today)::int;
  today_dom := extract(day from today)::int;
  month_last_dom := extract(day from (date_trunc('month', today) + interval '1 month - 1 day'))::int;

  for c in
    select *
    from public.chores
    where active
      and (
        frequency = 'daily'
        or (frequency = 'weekly' and weekday = today_dow)
        or (frequency = 'monthly' and (
              monthday = today_dom
              -- Clamp: a monthday beyond this month's length fires on its last day.
              or (monthday > month_last_dom and today_dom = month_last_dom)
            ))
        -- [once] `<=`, not `=`. If cron were dead on the due day, `=` would mean
        -- the task never appears at all — and unlike a swept floor, an unperformed
        -- one-off is still owed.
        or (frequency = 'once' and due_on <= today)
      )
    for update
  loop
    -- [once] Idempotency splits by frequency. A recurring chore is skipped when it
    -- already has an occurrence TODAY (never advance the pointer twice, never
    -- re-notify for the same day). A one-off is skipped when it has ANY occurrence
    -- at all — "today" is the wrong question for a row whose date never moves, and
    -- asking it would regenerate the task every morning under a fresh due_date.
    if c.frequency = 'once' then
      continue when exists (
        select 1 from public.chore_occurrences o where o.chore_id = c.id
      );
      occurrence_date := c.due_on;
    else
      continue when exists (
        select 1 from public.chore_occurrences o
        where o.chore_id = c.id and o.due_date = today
      );
      occurrence_date := today;
    end if;

    select array_agg(cm.member_id order by cm.rotation_order)
      into pool
      from public.chore_members cm
      where cm.chore_id = c.id;

    n := coalesce(array_length(pool, 1), 0);
    continue when n = 0; -- pool emptied by re-pooling mid-flight: nothing to assign

    -- Who takes today's turn(s)?
    if c.assignment_mode = 'fixed' then
      k := n; -- fixed: everyone in the pool, every time
    else
      k := least(c.assignees_per_occurrence, n);
    end if;

    for i in 0 .. k - 1 loop
      if c.assignment_mode = 'fixed' then
        assignee := pool[i + 1];
      else
        -- Walk the ring from the pointer, wrapping around the pool.
        assignee := pool[((c.rotation_pointer + i) % n) + 1];
      end if;

      insert into public.chore_occurrences (chore_id, member_id, due_date)
      values (c.id, assignee, occurrence_date);

      -- Direct insert (this function IS the server side); the AFTER INSERT
      -- trigger on notifications fans out the Web Push.
      -- [once] Same type, different sentence: «اليوم» is a lie for a one-off
      -- generated late, and a date is what makes a one-off actionable anyway.
      insert into public.notifications (member_id, type, title, body, url)
      values (
        assignee,
        'chore_assigned',
        case when c.frequency = 'once' then 'مهمة عليك' else 'دورك اليوم' end,
        case
          when c.frequency = 'once'
            then 'عليك «' || c.title || '» — ' || public.ar_day_month(occurrence_date)
          else 'عليك «' || c.title || '» اليوم — لا تنساها'
        end,
        '/chores'
      );

      inserted := inserted + 1;
    end loop;

    if c.assignment_mode = 'rotation' then
      update public.chores
        set rotation_pointer = (c.rotation_pointer + k) % n
        where id = c.id;
    end if;

    -- [once] Spent. `active` already means exactly "the generator should skip
    -- this", so a one-off needs no column of its own to record that it fired.
    -- The guard above is the real protection; this is the second lock.
    if c.frequency = 'once' then
      update public.chores set active = false where id = c.id;
    end if;
  end loop;

  return inserted;
end;
$$;

comment on function public.generate_chore_occurrences() is 'Server-side daily generator: creates today''s (Asia/Bahrain) occurrences for every active due chore and notifies each assignee. Recurring chores are today-only (no catch-up), idempotent per day, with month-end clamping for monthday 29–31. A frequency=once chore fires on the first run at or after its due_on (a dead cron delays it, never cancels it), carries due_on as its due_date, is guarded against re-expansion by "any occurrence ever", and deactivates itself afterwards. Advances rotation_pointer by the number drawn. Callable by القايد (manual run) or the cron context (no JWT); ordinary members are rejected inside. Returns the number of occurrences inserted.';
