-- Notifications — the P0 batch (docs/notifications-plan.md §5 step 2).
--
-- Before this migration THREE things in the whole app notified: vote_created,
-- chore_assigned and the vote_closing reminder sweep. Everything else — a طلب
-- landing, a شهر opening, a دفعة being confirmed, a مناسبة being organised —
-- happened in silence, so the app only worked for whoever happened to have it
-- open. This wires the eight P0 rows of the plan:
--
--   row  4  instant_votes INSERT              → all except creator
--   row  6  requests INSERT                   → all except proposer
--   row  7  requests → status 'approved'      → the proposer
--   row  9  requests → status 'rejected'      → the proposer
--   row 10  fund_months INSERT (open)         → everyone
--   row 11  major_rotation INSERT             → the drawn member
--   row 12  payments → status 'paid'          → that member
--   row 16  events INSERT                     → all except creator
--
-- plus row 1's deep-link bug: vote_created linked to /votes (the LIST), so the
-- member still had to find the vote the notification was about. D2 of the plan —
-- "deep links must name the row" — is honoured everywhere here.
--
-- D1 (triggers, not client calls) is why every row below is an AFTER trigger: a
-- client-side notify call is skippable (offline, crash, a second client, an edge
-- function doing the same write) and a trigger is not. No client code creates a
-- notification, and none of these functions is reachable by a client.
--
-- The existing AFTER INSERT trigger on notifications (notifications_dispatch_push
-- → send-push Edge Function) fans every row inserted here out as a Web Push. There
-- is no separate "push" to wire — the in-app row IS the push.
--
-- House style follows 20260620154623_notifications_push.sql and
-- 20260831161839_vote_closing_reminders.sql: security definer + `set search_path
-- = ''` (these write rows no client has an INSERT grant for), and EXECUTE revoked
-- from public AND from anon/authenticated by name — see the note in §2 on why
-- revoking from PUBLIC alone does nothing on this database.
--
-- ── COPY ────────────────────────────────────────────────────────────────────
-- The Arabic strings are hardcoded here by decision, not by omission: a copy
-- change costs a new migration. They follow the plan's drafts, with the quoting
-- harmonised to «» (the style the vote_closing reminders shipped with) so the
-- inbox does not mix ''…'' and «…» on adjacent rows.
--
-- ── DEDUPE ──────────────────────────────────────────────────────────────────
-- The four one-shot creation events (rows 1, 4, 6, 16) pass a null dedupe_key:
-- an INSERT happens once, so there is nothing to dedupe. The five that hang off a
-- mutable row DO carry one, because their trigger can legitimately fire twice:
--
--   row 11  set_major_rotation() replaces a month's rotation with DELETE + INSERT
--           (it is the single atomic writer), so re-composing a month re-inserts
--           every listed member. 'rotation_drawn:<month>:{member}' means a member
--           already told about that month is not told again, while a member ADDED
--           by the re-composition is.
--   row 12  a payment can go paid → unpaid → paid if القايد corrects a mistake.
--           Keyed on the payment id, so «وصل قسطك» lands once per payment, ever.
--   rows 7/9, 10  cheap insurance on the same principle.
--
-- Every one of those goes through notify_members, whose insert is
-- `on conflict (dedupe_key) do nothing` against notifications_dedupe_key_uniq.

------------------------------------------------------------------------------
-- 1) D4 — the notification `type` set, extended.
------------------------------------------------------------------------------
-- Six new values. Keeping `type` a closed CHECK (rather than free text) is what
-- lets the client's TYPE_ICON map be an exhaustive Record<NotificationType, …>:
-- adding a type here without adding its icon is a TypeScript error, not a silent
-- fallback to the generic bell.
--
-- Reused rather than re-invented: 'vote_created' (row 1), 'request_approved'
-- (row 7) and 'rotation_drawn' (row 11) already exist and already have icons.
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_created', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic',
    -- P0 batch:
    'instant_vote_created', 'request_created', 'request_rejected',
    'month_opened', 'payment_confirmed', 'event_created'
  ));

comment on column public.notifications.type is 'Closed set, mirrored by the client''s notificationTypeSchema + TYPE_ICON map: payment_due | vote_created | vote_closing | event_tomorrow | request_approved | rotation_drawn | chore_assigned | generic | instant_vote_created | request_created | request_rejected | month_opened | payment_confirmed | event_created.';

------------------------------------------------------------------------------
-- 2) ar-BH formatting helpers.
------------------------------------------------------------------------------
-- CLAUDE.md: every digit the member reads is Arabic-Indic, money is BHD with 3
-- decimals. src/lib/format.ts enforces that in the UI, but a notification body is
-- composed HERE and shipped verbatim to both the inbox row and the push payload,
-- so the server has to do its own formatting. These three helpers are that, and
-- nothing more — no table access, no side effects.
--
-- They are IMMUTABLE (pure string/date math) and revoked from clients like every
-- other function in this migration: nothing outside a trigger needs them, and
-- gotcha 1 of HANDOFF.md says an un-revoked function is a client-callable one.

-- ٠١٢٣٤٥٦٧٨٩ — the mirror of toArabicDigits() in src/lib/format.ts.
create function public.ar_digits(input text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select translate(input, '0123456789', '٠١٢٣٤٥٦٧٨٩');
$$;

comment on function public.ar_digits(text) is 'Western digits → Arabic-Indic (٠١٢٣…). Server-side mirror of toArabicDigits() in src/lib/format.ts, for notification copy composed in SQL.';

-- ٦٠٫٠٠٠ د.ب — 3 decimals, Arabic decimal separator (U+066B), BHD symbol.
create function public.ar_bhd(amount numeric)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  -- to_char emits an ASCII '.', which ar_digits does not touch (it maps digits
  -- only), so the Arabic decimal separator ٫ (U+066B) is substituted explicitly.
  select public.ar_digits(replace(to_char(amount, 'FM9999990.000'), '.', '٫')) || ' د.ب';
$$;

comment on function public.ar_bhd(numeric) is 'Amount → «٦٠٫٠٠٠ د.ب» (BHD, always 3 decimals, Arabic-Indic digits, U+066B decimal separator). Server-side mirror of formatBHD() in src/lib/format.ts, for notification copy composed in SQL.';

-- «سبتمبر ٢٠٢٦» — the month a قسط belongs to.
create function public.ar_month_year(d date)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select (array[
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ])[extract(month from d)::int]
  || ' ' || public.ar_digits(extract(year from d)::text);
$$;

comment on function public.ar_month_year(date) is 'Date → «سبتمبر ٢٠٢٦» (ar-BH long month + Arabic-Indic year), for قسط/شهر notification copy.';

-- «الخميس ٣ سبتمبر، ٨:٣٠ م» — when a مناسبة starts, in Bahrain local time.
-- Bahrain is UTC+3 with no DST, but the conversion goes through the tz database
-- rather than a hardcoded offset, so this stays correct if that ever changes.
create function public.ar_when(ts timestamptz)
returns text
language sql
stable
strict
set search_path = ''
as $$
  with local as (select ts at time zone 'Asia/Bahrain' as t)
  select
    (array['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'])[
      extract(dow from local.t)::int + 1
    ]
    || ' ' || public.ar_digits(extract(day from local.t)::text)
    || ' ' || (array[
         'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
         'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
       ])[extract(month from local.t)::int]
    || '، ' || public.ar_digits(to_char(local.t, 'FMHH12:MI'))
    || ' ' || case when to_char(local.t, 'AM') = 'AM' then 'ص' else 'م' end
  from local;
$$;

comment on function public.ar_when(timestamptz) is 'Timestamp → «الخميس ٣ سبتمبر، ٨:٣٠ م» in Asia/Bahrain local time (weekday + day + month + 12h clock, Arabic-Indic). STABLE, not IMMUTABLE: it reads the tz database.';

-- `revoke ... from public` alone is NOT sufficient on this database: Supabase
-- ships DEFAULT PRIVILEGES granting EXECUTE on every new public function directly
-- to anon / authenticated / service_role, and those named-role grants survive a
-- revoke aimed at PUBLIC. Every function in this migration therefore revokes the
-- roles by name too. (HANDOFF.md gotcha 1; queued task 1 does the same sweep for
-- the functions that predate this file.)
revoke execute on function public.ar_digits(text) from public;
revoke execute on function public.ar_digits(text) from anon, authenticated;
revoke execute on function public.ar_bhd(numeric) from public;
revoke execute on function public.ar_bhd(numeric) from anon, authenticated;
revoke execute on function public.ar_month_year(date) from public;
revoke execute on function public.ar_month_year(date) from anon, authenticated;
revoke execute on function public.ar_when(timestamptz) from public;
revoke execute on function public.ar_when(timestamptz) from anon, authenticated;

------------------------------------------------------------------------------
-- 3) public.notify_all_except — the §4 / D5 helper.
------------------------------------------------------------------------------
-- "All members except whoever did it" is the recipient rule for four of the rows
-- below (1, 4, 6, 16), and D5 exists so that rule is written ONCE instead of being
-- re-derived — and re-fumbled — in every trigger. Delegates the actual insert to
-- notify_members, so the dedupe/idempotency contract stays in one place.
--
-- `actor` is compared with IS DISTINCT FROM, not <>: a null actor must mean
-- "notify everyone", whereas `p.id <> null` is null and would notify NOBODY.
create function public.notify_all_except(
  actor uuid,
  p_type text,
  p_title text,
  p_body text default null,
  p_url text default null,
  p_ref_id uuid default null
)
returns integer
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
    where p.id is distinct from actor;

  if targets is null then
    return 0;
  end if;

  return public.notify_members(
    targets  => targets,
    p_type   => p_type,
    p_title  => p_title,
    p_body   => p_body,
    p_url    => p_url,
    p_ref_id => p_ref_id
    -- No dedupe key: every caller is a one-shot INSERT event.
  );
end;
$$;

comment on function public.notify_all_except(uuid, text, text, text, text, uuid) is 'Server-side fan-out to every member EXCEPT `actor` (docs/notifications-plan.md D5 — never notify whoever did the thing). Delegates to notify_members with no dedupe key, since every caller is a one-shot creation event. A null actor notifies everyone. security definer; trigger-only (NOT granted to authenticated).';

revoke execute on function public.notify_all_except(uuid, text, text, text, text, uuid) from public;
revoke execute on function public.notify_all_except(uuid, text, text, text, text, uuid) from anon, authenticated;

------------------------------------------------------------------------------
-- 4) Row 1 — vote created: fix the deep link.
------------------------------------------------------------------------------
-- The notification itself already shipped (20260831115326_vote_notifications.sql).
-- What was wrong is that it linked to /votes, the list: tapping "شارك برايك" put
-- the member on a screen where they still had to work out WHICH vote. It now links
-- to /votes/{id} and carries ref_id, and the fan-out goes through the D5 helper
-- rather than its own hand-rolled `where p.id <> new.created_by`.
create or replace function public.on_vote_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => new.created_by,
    p_type   => 'vote_created',
    p_title  => 'تصويت يديد',
    p_body   => coalesce(
                  (select c.display_name from public.profiles c where c.id = new.created_by),
                  'واحد من الربع'
                ) || ' فتح تصويت: «' || new.title || '» — شارك برايك',
    p_url    => '/votes/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_vote_created() is 'AFTER INSERT on votes: notify every member except the creator that a new تصويت is open (type vote_created), deep-linking to /votes/{id}. security definer; trigger-only.';

-- This function predates the named-role revoke discipline and was left callable by
-- any logged-in member (HANDOFF.md gotcha 1). It errors out without a trigger
-- record, so it was never exploitable, but it should not be reachable at all.
revoke execute on function public.on_vote_created() from public;
revoke execute on function public.on_vote_created() from anon, authenticated;

------------------------------------------------------------------------------
-- 5) Row 4 — instant (quick) vote created.
------------------------------------------------------------------------------
-- The most valuable row in the batch: تصويت سريع is the FAST feature, and it was
-- the one with no notification at all, so a quick poll only worked if everyone
-- already happened to have the app open.
create function public.on_instant_vote_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => new.created_by,
    p_type   => 'instant_vote_created',
    p_title  => 'تصويت سريع',
    p_body   => coalesce(
                  (select c.display_name from public.profiles c where c.id = new.created_by),
                  'واحد من الربع'
                ) || ' يبي رايكم بسرعة: «' || new.title || '»',
    p_url    => '/instant-vote/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_instant_vote_created() is 'AFTER INSERT on instant_votes (plan row 4): notify every member except the creator, deep-linking to /instant-vote/{id}. security definer; trigger-only.';

revoke execute on function public.on_instant_vote_created() from public;
revoke execute on function public.on_instant_vote_created() from anon, authenticated;

create trigger instant_votes_notify_created
  after insert on public.instant_votes
  for each row execute function public.on_instant_vote_created();

------------------------------------------------------------------------------
-- 6) Row 6 — request created.
------------------------------------------------------------------------------
-- A طلب needs `threshold` approvals to become planned spending, so a طلب nobody
-- hears about simply never moves.
create function public.on_request_created()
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
    -- No /requests/{id} route exists yet (plan D2 flags it as P1 work); the list
    -- is the honest destination until it does.
    p_url    => '/requests',
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_request_created() is 'AFTER INSERT on requests (plan row 6): notify every member except the proposer that a طلب is waiting on their موافقة. Links to /requests — there is no /requests/{id} route yet (plan D2). security definer; trigger-only.';

revoke execute on function public.on_request_created() from public;
revoke execute on function public.on_request_created() from anon, authenticated;

create trigger requests_notify_created
  after insert on public.requests
  for each row execute function public.on_request_created();

------------------------------------------------------------------------------
-- 7) Rows 7 + 9 — request approved / rejected (both land on the proposer).
------------------------------------------------------------------------------
-- One trigger for both terminal transitions, because they are the same event from
-- the proposer's point of view: "what happened to my طلب?". Approval is written by
-- promote_request_on_approval() when the approval count reaches the threshold;
-- rejection is the one status a client (القايد) sets directly.
--
-- Unlike the "all except the actor" rows, these deliberately DO notify a proposer
-- who is also the actor: if القايد rejects their own طلب they already know, but if
-- the proposer casts the approval that tips their own request over the threshold,
-- «طلبك تمشّى» is exactly the confirmation they want. D5 governs broadcasts, not
-- targeted outcomes.
create function public.on_request_resolved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'approved' then
    perform public.notify_members(
      targets      => array[new.proposer_id],
      p_type       => 'request_approved',
      p_title      => 'طلبك تمشّى',
      p_body       => '«' || new.title || '» وصل عدد الموافقات ودخل المشتريات',
      p_url        => '/requests',
      p_ref_id     => new.id,
      p_dedupe_key => 'request_approved:' || new.id::text || ':{member}'
    );
  elsif new.status = 'rejected' then
    perform public.notify_members(
      targets      => array[new.proposer_id],
      p_type       => 'request_rejected',
      p_title      => 'طلبك ما مشى',
      p_body       => '«' || new.title || '» ما جمع موافقات كافية',
      p_url        => '/requests',
      p_ref_id     => new.id,
      p_dedupe_key => 'request_rejected:' || new.id::text || ':{member}'
    );
  end if;

  return new;
end;
$$;

comment on function public.on_request_resolved() is 'AFTER UPDATE OF status on requests (plan rows 7 + 9): tell the proposer their طلب was approved (threshold reached → promoted to planned spending) or rejected. Deduped per request so a status that is re-written cannot re-notify. security definer; trigger-only.';

revoke execute on function public.on_request_resolved() from public;
revoke execute on function public.on_request_resolved() from anon, authenticated;

-- WHEN clause: only the actual open → terminal transition, so an unrelated UPDATE
-- (title, planned_spending_id, updated_at) on an already-approved row is not a
-- second event. The dedupe key is the belt to this pair of braces.
create trigger requests_notify_resolved
  after update of status on public.requests
  for each row
  when (new.status is distinct from old.status and new.status in ('approved', 'rejected'))
  execute function public.on_request_resolved();

------------------------------------------------------------------------------
-- 8) Row 10 — a new month is open.
------------------------------------------------------------------------------
-- Everyone, including القايد who opened it: this is the one row where the actor
-- wants the notification too, because it is the group-wide "الشهر فتح, ادفعوا"
-- announcement and القايد's own قسط is due like everybody else's.
--
-- `amount` is the diwaniya's base_split — the قسط every member owes before دوران
-- الكبار, which is drawn separately and notified by row 11.
create function public.on_fund_month_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base numeric(10, 3);
begin
  select d.base_split into v_base from public.diwaniya d limit 1;

  perform public.notify_all_except(
    actor    => null,          -- everyone
    p_type   => 'month_opened',
    p_title  => 'فتحنا شهر يديد',
    p_body   => 'قسط ' || public.ar_month_year(new.month) || ' صار متاح'
                || coalesce(' — ' || public.ar_bhd(v_base) || ' لكل واحد', ''),
    p_url    => '/payments',
    p_ref_id => null           -- fund_months is keyed by `month` (a date), not a uuid
  );

  return new;
end;
$$;

comment on function public.on_fund_month_opened() is 'AFTER INSERT on fund_months where status = open (plan row 10): announce the new قسط to every member, القايد included. ref_id stays null because fund_months is keyed by a date, not a uuid. security definer; trigger-only.';

revoke execute on function public.on_fund_month_opened() from public;
revoke execute on function public.on_fund_month_opened() from anon, authenticated;

create trigger fund_months_notify_opened
  after insert on public.fund_months
  for each row
  when (new.status = 'open')
  execute function public.on_fund_month_opened();

------------------------------------------------------------------------------
-- 9) Row 11 — drawn in دوران الكبار.
------------------------------------------------------------------------------
-- Money the member did not know they owed is the single most important thing in
-- this app to actually deliver, so it is targeted (only the drawn member) and
-- deduped per month.
--
-- The zero guard matters: القايد can hand-compose a rotation, and a listed member
-- with a 0 cut is not "drawn" in any sense a notification should announce.
create function public.on_major_rotation_drawn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.extra_amount <= 0 then
    return new;
  end if;

  perform public.notify_members(
    targets      => array[new.member_id],
    p_type       => 'rotation_drawn',
    p_title      => 'طلعت عليك القرعة',
    p_body       => 'هالشهر عليك ' || public.ar_bhd(new.extra_amount)
                    || ' زيادة — دوران الكبار',
    p_url        => '/payments',
    p_ref_id     => new.id,
    -- Keyed on the MONTH, not the row id: set_major_rotation() replaces a month's
    -- composition with DELETE + INSERT, so a row id is new on every re-compose
    -- while the month is the thing the member is actually being told about.
    p_dedupe_key => 'rotation_drawn:' || new.month::text || ':{member}'
  );

  return new;
end;
$$;

comment on function public.on_major_rotation_drawn() is 'AFTER INSERT on major_rotation (plan row 11): tell a drawn member what their دوران الكبار cut is. Skips zero-amount entries. Deduped per (month, member) so re-composing a month — which is a DELETE + INSERT inside set_major_rotation() — does not re-notify members who were already told. security definer; trigger-only.';

revoke execute on function public.on_major_rotation_drawn() from public;
revoke execute on function public.on_major_rotation_drawn() from anon, authenticated;

create trigger major_rotation_notify_drawn
  after insert on public.major_rotation
  for each row execute function public.on_major_rotation_drawn();

------------------------------------------------------------------------------
-- 10) Row 12 — القايد confirmed a payment.
------------------------------------------------------------------------------
-- Closes the loop a member opened when they claimed they paid: until now the
-- claim vanished into القايد's screen and the member had to keep checking.
--
-- Skipped when القايد confirms their OWN payment — they are the actor, and
-- enforce_payment_update() has already stamped confirmed_by with auth.uid() by the
-- time this AFTER trigger runs.
create function public.on_payment_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.confirmed_by is not distinct from new.member_id then
    return new;
  end if;

  perform public.notify_members(
    targets      => array[new.member_id],
    p_type       => 'payment_confirmed',
    p_title      => 'وصل قسطك',
    p_body       => 'القايد ثبّت دفعتك لشهر ' || public.ar_month_year(new.month) || ' — عافيه',
    p_url        => '/payments',
    p_ref_id     => new.id,
    -- Once per payment row, ever: a paid → unpaid → paid correction by القايد is a
    -- fixed mistake, not a second «وصل قسطك».
    p_dedupe_key => 'payment_confirmed:' || new.id::text || ':{member}'
  );

  return new;
end;
$$;

comment on function public.on_payment_confirmed() is 'AFTER UPDATE OF status on payments (plan row 12): tell the member القايد confirmed their دفعة. Silent when القايد confirms their own payment (they are the actor). Deduped per payment row. security definer; trigger-only.';

revoke execute on function public.on_payment_confirmed() from public;
revoke execute on function public.on_payment_confirmed() from anon, authenticated;

create trigger payments_notify_confirmed
  after update of status on public.payments
  for each row
  when (new.status = 'paid' and old.status is distinct from 'paid')
  execute function public.on_payment_confirmed();

------------------------------------------------------------------------------
-- 11) Row 16 — a مناسبة was organised.
------------------------------------------------------------------------------
-- The body carries WHEN, because "تحضر؟" is unanswerable without it and an RSVP
-- the member has to open the app to understand is an RSVP they postpone.
create function public.on_event_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_all_except(
    actor    => new.created_by,
    p_type   => 'event_created',
    p_title  => 'مناسبة يديدة',
    p_body   => coalesce(
                  (select c.display_name from public.profiles c where c.id = new.created_by),
                  'واحد من الربع'
                ) || ' رتّب «' || new.title || '» ' || public.ar_when(new.starts_at)
                || ' — تحضر؟',
    p_url    => '/events/' || new.id::text,
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_event_created() is 'AFTER INSERT on events (plan row 16): notify every member except the organiser, with the start time in Bahrain local time in the body, deep-linking to /events/{id}. security definer; trigger-only.';

revoke execute on function public.on_event_created() from public;
revoke execute on function public.on_event_created() from anon, authenticated;

create trigger events_notify_created
  after insert on public.events
  for each row execute function public.on_event_created();
