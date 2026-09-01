-- Notifications — the P1 + P2 batches, completing docs/notifications-plan.md.
--
-- With the P0 batch live, 11 of the 23 planned events notified. This wires the
-- remaining 12, so every row of the matrix is implemented:
--
--   P1  row 13  payments → 'claimed'            → القايد only        (trigger)
--       row 14  still unpaid                    → that member        (daily sweep)
--       row 17  event tomorrow                  → everyone           (daily sweep)
--       row 23  chore still pending next day    → the assignee       (daily sweep)
--
--   P2  row  2  votes → 'closed'                → all except closer
--       row  5  instant vote result resolved    → all except creator
--       row  8  request promoted to planned     → all except proposer
--       row 15  fund_months → 'closed'          → everyone
--       row 18  event time/place changed        → RSVP 'going'
--       row 19  spending added                  → all except creator
--       row 20  member's first entry            → all except them
--       row 21  made القايد                     → that member
--
-- The §6 open questions are now answered by the group, and the answers are what
-- several of these rows look like:
--
--   * Row 8 goes to EVERYONE, not just the proposer — "to all".
--   * Row 19 fires on every purchase rather than folding into a weekly digest.
--   * Row 14 repeats DAILY until the قسط is actually paid, starting from the day
--     the cycle opens (no grace period), and rotates through FIVE different
--     needling messages so the tenth reminder does not read like the first.
--   * Row 17 goes to everyone, not only members who RSVP'd going.
--   * No quiet hours — a trigger fires whenever the thing happens, 2am included.
--     But every CRON moves to 10:00 Bahrain or later. See §2.
--
-- House style is unchanged from the P0 batch: security definer, `set search_path
-- = ''`, EXECUTE revoked from public AND from anon/authenticated by name, and the
-- ar-BH formatting helpers (ar_digits / ar_bhd / ar_month_year / ar_when) reused
-- rather than re-derived.

------------------------------------------------------------------------------
-- 1) The notification `type` set, extended for the last time.
------------------------------------------------------------------------------
-- Ten new values. Two of the twelve rows reuse a type that already exists rather
-- than minting a synonym: row 14 is `payment_due` (the original value, unused
-- until now) and row 17 is `event_tomorrow`. Both already have client icons.
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_created', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic',
    'instant_vote_created', 'request_created', 'request_rejected',
    'month_opened', 'payment_confirmed', 'event_created',
    -- P1:
    'payment_claim_pending', 'chore_overdue',
    -- P2:
    'vote_closed', 'instant_vote_result', 'request_promoted', 'month_closed',
    'event_updated', 'spending_added', 'member_joined', 'admin_granted'
  ));

comment on column public.notifications.type is 'Closed set of 24, mirrored 1:1 by the client''s notificationTypeSchema and its exhaustive TYPE_ICON Record. Adding a value here without adding its icon is a client typecheck failure, which is the point of the constraint.';

------------------------------------------------------------------------------
-- 2) Cron moves to 10:00 Bahrain or later.
------------------------------------------------------------------------------
-- The group's ruling: no quiet hours for trigger-driven notifications (they fire
-- when the thing happens, and that is the whole point of them), but nothing
-- SCHEDULED may wake anybody early. Bahrain is UTC+3 with no DST, so 10:00 local
-- is 07:00 UTC. The jobs are staggered rather than stacked on the same minute:
--
--   07:00 UTC  10:00  generate-chore-occurrences   (was 03:30 UTC = 06:30 local)
--   07:10 UTC  10:10  send-daily-reminders         (new, this migration)
--   07:20 UTC  10:20  keepalive-daily              (was 01:00 UTC = 04:00 local)
--
-- Order matters between the first two: the chore generator creates the day's
-- occurrences and notifies today's assignee, and the reminder sweep then reads
-- YESTERDAY's still-pending ones for row 23. Ten minutes is ample for a table
-- this size, and the two are independent if it ever is not — a missed overdue
-- reminder is a missed reminder, never a wrong one.
--
-- `send-vote-closing-reminders` (`* * * * *`) is DELIBERATELY EXEMPT, confirmed
-- with the group. It is not a scheduled digest whose time is a free choice: it is
-- driven by each vote's own deadline, and the tight tiers exist precisely to fire
-- in the last minutes before one closes. Clamping it to 10:00 would mean a vote
-- closing overnight reminds nobody at all — the reminder would arrive after the
-- thing it is reminding you about had already ended.
--
-- Guarded like every other pg_cron block in this repo so a local `supabase db
-- reset` without the extension still applies the migration.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    -- cron.schedule upserts by name, so re-scheduling an existing job retimes it.
    perform cron.schedule(
      'generate-chore-occurrences',
      '0 7 * * *',
      'select public.generate_chore_occurrences();'
    );
    perform cron.schedule(
      'keepalive-daily',
      '20 7 * * *',
      'select public.ping_keepalive();'
    );
  end if;
exception
  when others then
    raise notice 'Could not retime the existing cron jobs (%). Retime them by hand after deploy.', sqlerrm;
end $$;

------------------------------------------------------------------------------
-- 3) Row 13 — a member says they paid, القايد has to confirm it.
------------------------------------------------------------------------------
-- The only ADMIN-targeted notification in the matrix, and the only one that
-- unblocks somebody else's action: until القايد confirms, the member's دفعة sits
-- in limbo and row 12 («وصل قسطك») cannot fire.
--
-- Skips القايد when they are the claimer — they do not need telling about their
-- own claim — which also means a single-admin diwaniya where القايد claims their
-- own قسط produces no row at all, correctly.
create function public.on_payment_claimed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  targets uuid[];
begin
  select array_agg(p.id)
    into targets
    from public.profiles p
    where p.is_admin
      and p.id is distinct from new.member_id;

  if targets is null then
    return new;
  end if;

  perform public.notify_members(
    targets      => targets,
    p_type       => 'payment_claim_pending',
    p_title      => 'دفعة تنطر تثبيت',
    p_body       => coalesce(
                      (select c.display_name from public.profiles c where c.id = new.member_id),
                      'واحد من الربع'
                    ) || ' قال إنه دفع قسط ' || public.ar_month_year(new.month),
    p_url        => '/payments',
    p_ref_id     => new.id,
    -- Once per claim on this payment row. A member who un-claims and re-claims
    -- is fidgeting, not filing a second claim.
    p_dedupe_key => 'payment_claim_pending:' || new.id::text || ':{member}'
  );

  return new;
end;
$$;

comment on function public.on_payment_claimed() is 'AFTER UPDATE OF status on payments (plan row 13): tell القايد a دفعة is waiting to be confirmed. The only admin-targeted notification in the matrix. Skips an admin claiming their own payment. security definer; trigger-only.';

revoke execute on function public.on_payment_claimed() from public;
revoke execute on function public.on_payment_claimed() from anon, authenticated;

create trigger payments_notify_claimed
  after update of status on public.payments
  for each row
  when (new.status = 'claimed' and old.status is distinct from 'claimed')
  execute function public.on_payment_claimed();

------------------------------------------------------------------------------
-- 4) The daily sweep — rows 14, 17 and 23.
------------------------------------------------------------------------------
-- One job for all three day-granular reminders (plan D6), not a job per type.
-- Everything below reasons in BAHRAIN LOCAL dates, not UTC: "tomorrow" and
-- "yesterday" mean what a member in Bahrain means by them, and the sweep runs at
-- 10:10 local so the local date is unambiguous either way.
--
-- Idempotency is per (subject, member, LOCAL DAY): the dedupe key carries the
-- date, so the sweep can be re-run by hand on the same day without duplicating,
-- while tomorrow's run legitimately fires again for row 14 (which repeats until
-- paid) and cannot fire again for rows 17 and 23 (whose subject has moved on).

-- Row 23 reads yesterday's still-pending occurrences; the existing indexes are
-- keyed on member or chore first, so neither serves a date-ranged status scan.
create index chore_occurrences_pending_due_idx
  on public.chore_occurrences (due_date)
  where status = 'pending';

comment on index public.chore_occurrences_pending_due_idx is 'Serves the row-23 half of public.send_daily_reminders(): yesterday''s still-pending chore occurrences, without a seq scan.';

create function public.send_daily_reminders()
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

  return inserted;
end;
$$;

comment on function public.send_daily_reminders() is 'Daily sweep at 10:10 Bahrain (07:10 UTC) covering plan rows 14 (still unpaid — repeats daily until paid, rotating five messages), 17 (مناسبة tomorrow, everyone) and 23 (chore still pending from yesterday, once). All dates are reasoned in Asia/Bahrain local time. Idempotent per (subject, member, local day) via notifications.dedupe_key. Returns rows inserted.';

revoke execute on function public.send_daily_reminders() from public;
revoke execute on function public.send_daily_reminders() from anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
exception
  when others then
    raise notice 'pg_cron unavailable here (%). Daily reminders can still be run manually via select public.send_daily_reminders();', sqlerrm;
end $$;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'send-daily-reminders',
      '10 7 * * *',
      'select public.send_daily_reminders();'
    );
  end if;
exception
  when others then
    raise notice 'Could not schedule send-daily-reminders (%). Run it manually or schedule after deploy.', sqlerrm;
end $$;

------------------------------------------------------------------------------
-- 5) Row 2 — a تصويت closed and the result is in.
------------------------------------------------------------------------------
-- The closer is not a column on `votes`, so it is taken from auth.uid() at
-- trigger time. When a vote is closed by something with no JWT (a future cron,
-- a definer path) auth.uid() is null and notify_all_except's null-actor branch
-- correctly notifies everybody.
create function public.on_vote_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => (select auth.uid()),
    p_type   => 'vote_closed',
    p_title  => 'طلعت النتيجة',
    p_body   => 'تصويت «' || new.title || '» سكّر — شوف الفوز لمنو',
    p_url    => '/votes/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_vote_closed() is 'AFTER UPDATE OF status on votes (plan row 2): announce that a تصويت closed. The closer is auth.uid() — null (so: notify everyone) when closed by a path with no JWT. security definer; trigger-only.';

revoke execute on function public.on_vote_closed() from public;
revoke execute on function public.on_vote_closed() from anon, authenticated;

create trigger votes_notify_closed
  after update of status on public.votes
  for each row
  when (new.status = 'closed' and old.status is distinct from 'closed')
  execute function public.on_vote_closed();

------------------------------------------------------------------------------
-- 6) Row 5 — a quick vote resolved to a place.
------------------------------------------------------------------------------
create function public.on_instant_vote_resolved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_place text;
begin
  select f.name into v_place
  from public.food_places f
  where f.id = new.result_place_id;

  perform public.notify_all_except(
    actor    => new.created_by,
    p_type   => 'instant_vote_result',
    p_title  => 'طلع الاختيار',
    p_body   => 'القرار: ' || coalesce(v_place, 'اللي طلع بالقرعة'),
    p_url    => '/instant-vote/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_instant_vote_resolved() is 'AFTER UPDATE OF result_place_id on instant_votes (plan row 5): announce which place won the تصويت سريع. security definer; trigger-only.';

revoke execute on function public.on_instant_vote_resolved() from public;
revoke execute on function public.on_instant_vote_resolved() from anon, authenticated;

create trigger instant_votes_notify_resolved
  after update of result_place_id on public.instant_votes
  for each row
  when (new.result_place_id is not null and old.result_place_id is distinct from new.result_place_id)
  execute function public.on_instant_vote_resolved();

------------------------------------------------------------------------------
-- 7) Row 8 — the طلب reached the plan (everyone else's copy of row 7).
------------------------------------------------------------------------------
-- The group's answer to "useful, or noise on top of row 7?" was to send it, so
-- an approval now produces TWO notifications from one status change: «طلبك
-- تمشّى» to the proposer (row 7, unchanged) and «صار في الخطة» to everybody
-- else, pointed at /spending because that is where the thing now lives.
--
-- Replaces the P0 function rather than adding a second trigger on the same
-- column — one status change, one handler, so the two rows cannot drift.
create or replace function public.on_request_resolved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'approved' then
    -- Row 7 — the proposer.
    perform public.notify_members(
      targets      => array[new.proposer_id],
      p_type       => 'request_approved',
      p_title      => 'طلبك تمشّى',
      p_body       => '«' || new.title || '» وصل عدد الموافقات ودخل المشتريات',
      p_url        => '/requests/' || new.id::text,
      p_ref_id     => new.id,
      p_dedupe_key => 'request_approved:' || new.id::text || ':{member}'
    );

    -- Row 8 — everybody else.
    perform public.notify_members(
      targets      => (
        select array_agg(p.id)
        from public.profiles p
        where p.id is distinct from new.proposer_id
      ),
      p_type       => 'request_promoted',
      p_title      => 'صار في الخطة',
      p_body       => '«' || new.title || '» دخل المشتريات المخططة',
      p_url        => '/spending',
      p_ref_id     => new.id,
      p_dedupe_key => 'request_promoted:' || new.id::text || ':{member}'
    );
  elsif new.status = 'rejected' then
    perform public.notify_members(
      targets      => array[new.proposer_id],
      p_type       => 'request_rejected',
      p_title      => 'طلبك ما مشى',
      p_body       => '«' || new.title || '» ما جمع موافقات كافية',
      p_url        => '/requests/' || new.id::text,
      p_ref_id     => new.id,
      p_dedupe_key => 'request_rejected:' || new.id::text || ':{member}'
    );
  end if;

  return new;
end;
$$;

comment on function public.on_request_resolved() is 'AFTER UPDATE OF status on requests (plan rows 7, 8 and 9): «طلبك تمشّى» / «طلبك ما مشى» to the proposer, and — since the group asked for row 8 — «صار في الخطة» to everyone else on approval. One handler for one status change so the rows cannot drift. Deduped per request. security definer; trigger-only.';

revoke execute on function public.on_request_resolved() from public;
revoke execute on function public.on_request_resolved() from anon, authenticated;

------------------------------------------------------------------------------
-- 7b) Rows 6 and 9 now have a detail route to point at.
------------------------------------------------------------------------------
-- P0 linked the request rows to /requests (the list) because /requests/{id} did
-- not exist — plan D2 conceded under protest. This PR adds the route, so the
-- link can finally name the row. Row 7/9's links are updated above; row 6's
-- function is replaced here for the same reason and is otherwise identical.
create or replace function public.on_request_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => new.proposer_id,
    p_type   => 'request_created',
    p_title  => 'طلب يديد',
    p_body   => coalesce(
                  (select c.display_name from public.profiles c where c.id = new.proposer_id),
                  'واحد من الربع'
                ) || ' يقترح «' || new.title || '» بـ ' || public.ar_bhd(new.est_cost)
                || ' — وافق أو لا',
    p_url    => '/requests/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_request_created() is 'AFTER INSERT on requests (plan row 6): notify every member except the proposer that a طلب is waiting on their موافقة, deep-linking to /requests/{id}. security definer; trigger-only.';

revoke execute on function public.on_request_created() from public;
revoke execute on function public.on_request_created() from anon, authenticated;

------------------------------------------------------------------------------
-- 8) Row 15 — the month closed.
------------------------------------------------------------------------------
create function public.on_fund_month_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => null,          -- everyone, القايد included
    p_type   => 'month_closed',
    p_title  => 'سكّرنا الشهر',
    p_body   => 'شهر ' || public.ar_month_year(new.month) || ' خلص — شوف الحساب',
    p_url    => '/budget',
    p_ref_id => null           -- fund_months is keyed by a date, not a uuid
  );

  return new;
end;
$$;

comment on function public.on_fund_month_closed() is 'AFTER UPDATE OF status on fund_months (plan row 15): tell everyone the month is closed and the accounts are final. security definer; trigger-only.';

revoke execute on function public.on_fund_month_closed() from public;
revoke execute on function public.on_fund_month_closed() from anon, authenticated;

create trigger fund_months_notify_closed
  after update of status on public.fund_months
  for each row
  when (new.status = 'closed' and old.status is distinct from 'closed')
  execute function public.on_fund_month_closed();

------------------------------------------------------------------------------
-- 9) Row 18 — the مناسبة moved.
------------------------------------------------------------------------------
-- Only members who said they are coming: this is the one row where a change
-- matters to a subset, and telling someone who declined that a party they are
-- not attending moved by an hour is pure noise.
create function public.on_event_rescheduled()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  targets uuid[];
begin
  select array_agg(r.member_id)
    into targets
    from public.event_rsvps r
    where r.event_id = new.id
      and r.status = 'going'
      -- The organiser made the change; they know.
      and r.member_id is distinct from (select auth.uid());

  if targets is null then
    return new;
  end if;

  perform public.notify_members(
    targets  => targets,
    p_type   => 'event_updated',
    p_title  => 'تغيّر الموعد',
    p_body   => '«' || new.title || '» صار ' || public.ar_when(new.starts_at)
                || coalesce(' — ' || new.place_text, ''),
    p_url    => '/events/' || new.id::text,
    p_ref_id => new.id
    -- No dedupe: a second genuine reschedule is a second thing worth knowing.
  );

  return new;
end;
$$;

comment on function public.on_event_rescheduled() is 'AFTER UPDATE OF starts_at/place_text on events (plan row 18): tell the members who RSVP''d going that the time or place moved. Not deduped — a second reschedule is a second thing worth knowing. security definer; trigger-only.';

revoke execute on function public.on_event_rescheduled() from public;
revoke execute on function public.on_event_rescheduled() from anon, authenticated;

create trigger events_notify_rescheduled
  after update of starts_at, place_text on public.events
  for each row
  when (
    new.starts_at is distinct from old.starts_at
    or new.place_text is distinct from old.place_text
  )
  execute function public.on_event_rescheduled();

------------------------------------------------------------------------------
-- 10) Row 19 — money left the صندوق.
------------------------------------------------------------------------------
-- The group chose every purchase over a weekly digest. D7's note stands: if this
-- turns out to be the noisy one, it is the first candidate to demote, and the
-- demotion is a change to this one function.
create function public.on_spending_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => new.created_by,
    p_type   => 'spending_added',
    p_title  => 'صرفة يديدة',
    p_body   => coalesce(
                  (select c.display_name from public.profiles c where c.id = new.created_by),
                  'واحد من الربع'
                ) || ' صرف ' || public.ar_bhd(new.amount) || ' على «' || new.title || '»',
    p_url    => '/spending',
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_spending_added() is 'AFTER INSERT on spending (plan row 19): tell everyone except whoever recorded it that money left the صندوق. The group chose per-purchase over a weekly digest. security definer; trigger-only.';

revoke execute on function public.on_spending_added() from public;
revoke execute on function public.on_spending_added() from anon, authenticated;

create trigger spending_notify_added
  after insert on public.spending
  for each row execute function public.on_spending_added();

------------------------------------------------------------------------------
-- 11) Rows 20 + 21 — a member arrives, or is made القايد.
------------------------------------------------------------------------------
-- Both hang off public.profiles, and both are one-way flags in practice, so one
-- handler covers them. `has_entered` flips on a member's first entry into the
-- app (see 20260831112625_member_presence_and_invite_acceptance.sql), which is
-- the moment they actually exist to the group rather than the moment القايد
-- created the invite.
create function public.on_profile_milestone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Row 20 — welcome them.
  if new.has_entered and not old.has_entered then
    perform public.notify_all_except(
      actor    => new.id,
      p_type   => 'member_joined',
      p_title  => 'وصل واحد يديد',
      p_body   => coalesce(nullif(new.display_name, ''), 'واحد يديد')
                  || ' دخل الديوانية — رحّبوا فيه',
      p_url    => '/members/' || new.id::text,
      p_ref_id => new.id
    );
  end if;

  -- Row 21 — tell them, and only them.
  if new.is_admin and not old.is_admin then
    perform public.notify_members(
      targets      => array[new.id],
      p_type       => 'admin_granted',
      p_title      => 'صرت القايد',
      p_body       => 'عطوك صلاحيات القايد',
      p_url        => '/profile',
      p_ref_id     => new.id,
      -- Promoted, demoted and promoted again is one piece of news each time it
      -- is genuinely new, but not twice for the same grant.
      p_dedupe_key => 'admin_granted:' || new.id::text || ':{member}'
    );
  end if;

  return new;
end;
$$;

comment on function public.on_profile_milestone() is 'AFTER UPDATE OF has_entered/is_admin on profiles (plan rows 20 and 21): welcome a member on their first entry into the app, and tell a member they were made القايد. One handler, two independent one-way flags. security definer; trigger-only.';

revoke execute on function public.on_profile_milestone() from public;
revoke execute on function public.on_profile_milestone() from anon, authenticated;

create trigger profiles_notify_milestone
  after update of has_entered, is_admin on public.profiles
  for each row
  when (
    (new.has_entered and not old.has_entered)
    or (new.is_admin and not old.is_admin)
  )
  execute function public.on_profile_milestone();
