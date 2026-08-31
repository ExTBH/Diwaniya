-- Vote deadline reminders — 8 escalating tiers (تذكيرات قبل ما يسكّر التصويت).
--
-- Implements docs/notifications-plan.md row 3, expanded from a single 24h ping to
-- EIGHT tiers before `votes.deadline`:
--
--   1 day · 12 hours · 6 hours · 1 hour · 30 min · 10 min · 5 min · 1 min
--
-- plus the §4 (D3) schema work the reminders depend on — `ref_id` + `dedupe_key`
-- on public.notifications and the unique partial index that makes every scheduled
-- insert idempotent.
--
-- Recipients per tier: every member (public.profiles) who has NOT cast a ballot on
-- that vote (public.vote_ballots). The creator is included ONLY if they too have no
-- ballot — the rule is "no ballot yet", uniformly. Deep link /votes/{id}. The vote
-- must still be status='open' with a future deadline.
--
-- ── THE TIER-WINDOW RULE (why a late-created vote cannot blast) ──────────────
-- A tier fires ONLY while `now` sits inside that tier's own window, where a tier's
-- window is the half-open interval between it and the NEXT SMALLER tier:
--
--   tier 1440m  fires while remaining ∈ ( 720m, 1440m ]
--   tier  720m  fires while remaining ∈ ( 360m,  720m ]
--   tier  360m  fires while remaining ∈ (  60m,  360m ]
--   tier   60m  fires while remaining ∈ (  30m,   60m ]
--   tier   30m  fires while remaining ∈ (  10m,   30m ]
--   tier   10m  fires while remaining ∈ (   5m,   10m ]
--   tier    5m  fires while remaining ∈ (   1m,    5m ]
--   tier    1m  fires while remaining ∈ (   0m,    1m ]
--
-- The windows tile the last 24 hours without overlapping, so at any instant AT MOST
-- ONE tier is live per vote. `remaining` only ever decreases, so a window the clock
-- never occupied while the vote existed is skipped FOREVER — it can never be
-- back-filled. A vote created 20 minutes before its deadline has remaining = 20m,
-- which lands in the 30m window only: the 1440/720/360/60 tiers were already behind
-- the clock at creation time and stay unfired for the life of that vote. That is
-- the whole no-blast guarantee, and it needs no "created_at" bookkeeping.
--
-- Every window is at least one minute wide, which is exactly why the sweep is
-- scheduled '* * * * *'. A minute the cron misses can drop the 1m tier for that
-- vote (a missed reminder, never a duplicate or a burst) — deliberate: skewing
-- toward under-notifying is the safe failure direction here.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- dedupe_key = 'vote_closing:<vote_id>:<member_id>:<tier_minutes>' and every insert
-- is `on conflict (dedupe_key) do nothing`. So a tier fires AT MOST ONCE per member
-- per vote, ever, no matter how many times the sweep runs inside that window (a 4-
-- minute-wide window at 1/min = 4 attempts, 1 row).
--
-- ── COST ────────────────────────────────────────────────────────────────────
-- 1440 runs/day on a free-tier project, so the function returns immediately when no
-- open vote has a deadline in the next 24h. That guard is a single index-only probe
-- against votes_open_deadline_idx (partial, on `deadline`, `where status='open' and
-- deadline is not null`), which in the steady state of this app matches zero rows.
--
-- The existing AFTER INSERT trigger on notifications (notifications_dispatch_push →
-- send-push Edge Function) fans each inserted row out as a Web Push automatically —
-- untouched here, and exactly the wanted behaviour.
--
-- House style follows 20260620154623_notifications_push.sql and
-- 20260704203922_chores.sql: security definer + `set search_path = ''`, execute
-- revoked from public, and the pg_cron registration fully guarded so a local
-- `supabase db reset` without pg_cron still applies cleanly.
--
-- NOTE: `type` reuses the EXISTING 'vote_closing' value already permitted by
-- notifications_type_check (and already in the client's Zod enum + icon map), so no
-- constraint churn and no new client-side type handling is required.

------------------------------------------------------------------------------
-- 1) §4 / D3 schema — idempotency columns on public.notifications.
------------------------------------------------------------------------------
-- SECURITY: both columns are added by ALTER TABLE ADD COLUMN, which grants NO
-- column privileges. The table's client surface stays exactly as
-- 20260620154623_notifications_push.sql left it —
--   grant insert (member_id, type, title, body, url)  -- القايد broadcasts only
--   grant update (read)                               -- mark read/unread only
-- — so `ref_id` and `dedupe_key` are NOT client-writable on insert or update, by
-- any role. Only the security-definer helpers / triggers / cron can set them. They
-- are readable by the owning member via the unchanged notifications_select_own
-- policy, which widens nothing (a member already reads the whole row).
alter table public.notifications
  add column ref_id uuid,
  add column dedupe_key text;

comment on column public.notifications.ref_id is 'The domain row this notification is about (vote / event / payment id). Untyped on purpose — it spans tables, so no FK. Server-set only: no client column grant.';
comment on column public.notifications.dedupe_key is 'Idempotency key for SCHEDULED notifications, unique when not null. A repeated sweep inserts with `on conflict (dedupe_key) do nothing`, so each (subject, member, tier) fires at most once ever. Null for one-shot event-driven rows. Server-set only: no client column grant.';

-- The idempotency guarantee itself. Partial so the many null-keyed event-driven
-- rows cost nothing and never collide with each other.
create unique index notifications_dedupe_key_uniq
  on public.notifications (dedupe_key)
  where dedupe_key is not null;

------------------------------------------------------------------------------
-- 2) public.notify_members — fan out one notification to many members, deduped.
------------------------------------------------------------------------------
-- The §4 / D5 helper, so recipient fan-out + dedupe is not re-derived in every
-- trigger and sweep (rows 14/17/23 of the plan are the next callers).
--
-- `p_dedupe_key` is a TEMPLATE, not a literal: it must contain the placeholder
-- '{member}', which is replaced with each target's uuid to produce a per-member
-- key. A single literal key shared across N members would collide on the unique
-- index and silently deliver to only ONE of them, so passing a template without
-- the placeholder raises rather than quietly under-notifying. Pass null for
-- non-scheduled notifications that need no dedupe.
--
-- security definer (clients have no general INSERT grant on notifications) +
-- locked search_path. Execute is revoked from public and NOT granted to
-- authenticated — this is trigger/cron-only, unlike the older notify_member /
-- notify_all, which are deliberately left untouched.
create function public.notify_members(
  targets uuid[],
  p_type text,
  p_title text,
  p_body text default null,
  p_url text default null,
  p_ref_id uuid default null,
  p_dedupe_key text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted integer;
begin
  if targets is null or array_length(targets, 1) is null then
    return 0;
  end if;

  if p_dedupe_key is not null and position('{member}' in p_dedupe_key) = 0 then
    raise exception
      'notify_members: p_dedupe_key must contain the {member} placeholder (got %); a shared key would collide on notifications_dedupe_key_uniq and reach only one member.',
      p_dedupe_key;
  end if;

  insert into public.notifications (member_id, type, title, body, url, ref_id, dedupe_key)
  select
    t.id,
    p_type,
    p_title,
    p_body,
    p_url,
    p_ref_id,
    case
      when p_dedupe_key is null then null
      else replace(p_dedupe_key, '{member}', t.id::text)
    end
  from unnest(targets) as t(id)
  -- The arbiter is the PARTIAL unique index, so its predicate must be restated for
  -- Postgres to infer it. Null-keyed rows cannot satisfy the predicate, so they can
  -- never conflict here and always insert.
  on conflict (dedupe_key) where dedupe_key is not null do nothing;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

comment on function public.notify_members(uuid[], text, text, text, text, uuid, text) is 'Server-side fan-out: insert one notification per member in `targets`, idempotently. p_dedupe_key is a TEMPLATE containing the {member} placeholder (replaced per target) — raises if the placeholder is missing, since a shared key would collide on notifications_dedupe_key_uniq. Inserts with `on conflict (dedupe_key) do nothing`. security definer; trigger/cron-only (NOT granted to authenticated). Returns the number of rows actually inserted.';

-- `revoke ... from public` alone is NOT sufficient on this database: Supabase ships
-- DEFAULT PRIVILEGES that grant EXECUTE on every new public function directly to
-- anon / authenticated / service_role, and those explicit role grants survive a
-- revoke aimed at PUBLIC. So revoke the roles by name too — this function must be
-- reachable only from a definer/trigger/cron context (pg_cron runs as postgres).
revoke execute on function public.notify_members(uuid[], text, text, text, text, uuid, text) from public;
revoke execute on function public.notify_members(uuid[], text, text, text, text, uuid, text) from anon, authenticated;

------------------------------------------------------------------------------
-- 3) Index for the per-minute sweep.
------------------------------------------------------------------------------
-- The sweep's only entry point is "open votes whose deadline is in (now, now+24h]".
-- Partial + ordered on `deadline` so both the early-exit probe and the real scan
-- are a bounded index range, not a seq scan on votes — this runs 1440×/day.
create index votes_open_deadline_idx
  on public.votes (deadline)
  where status = 'open' and deadline is not null;

comment on index public.votes_open_deadline_idx is 'Serves public.send_vote_closing_reminders() (per-minute sweep): bounded range scan over open votes with an upcoming deadline, so the no-work case exits immediately.';

------------------------------------------------------------------------------
-- 4) public.send_vote_closing_reminders — the per-minute sweep.
------------------------------------------------------------------------------
create function public.send_vote_closing_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_ts timestamptz := now();
  horizon timestamptz := now() + interval '1440 minutes';
  inserted integer := 0;
  v record;
  targets uuid[];
begin
  -- Cheap guard: 1440 runs/day, and almost all of them have nothing to do. One
  -- index probe on votes_open_deadline_idx and we are out.
  if not exists (
    select 1
    from public.votes
    where status = 'open'
      and deadline is not null
      and deadline > now_ts
      and deadline <= horizon
  ) then
    return 0;
  end if;

  -- One row per (vote, live tier). The lateral picks the SINGLE tier whose window
  -- contains `remaining` right now — see the tier-window rule in the header — so a
  -- vote that appeared mid-window yields only that tier and never the larger ones.
  for v in
    select
      vt.id,
      vt.title,
      t.mins,
      t.n_title,
      t.n_body
    from public.votes vt
    cross join lateral (
      select tier.mins, tier.n_title, tier.n_body
      from (values
        (1440, 720, 'باقي يوم على التصويت',
                    ' يسكّر باچر — رايك بعده ناقص'),
        ( 720, 360, 'باقي نص يوم',
                    ' يسكّر بعد ١٢ ساعة — لا تفوتك'),
        ( 360,  60, 'باقي ست ساعات',
                    ' يسكّر بعد ٦ ساعات — صوّت قبل لا يطير'),
        (  60,  30, 'باقي ساعة',
                    ' يسكّر بعد ساعة — يلا صوّت'),
        (  30,  10, 'باقي نص ساعة',
                    ' يسكّر بعد ٣٠ دقيقة — ما بقى وقت'),
        (  10,   5, 'باقي عشر دقايق',
                    ' يسكّر بعد ١٠ دقايق — صوّت الحين'),
        (   5,   1, 'باقي خمس دقايق',
                    ' على وشك يسكّر — رايك الحين ولا خلاص'),
        (   1,   0, 'آخر دقيقة',
                    ' يسكّر بعد دقيقة — أدرك صوّتك')
      ) as tier(mins, next_mins, n_title, n_body)
      where vt.deadline - now_ts <= make_interval(mins => tier.mins)
        and vt.deadline - now_ts >  make_interval(mins => tier.next_mins)
    ) as t
    where vt.status = 'open'
      and vt.deadline is not null
      and vt.deadline > now_ts
      and vt.deadline <= horizon
  loop
    -- Only members with NO ballot on this vote. (The creator is in this set iff
    -- they haven't voted either — the rule is uniform.)
    select array_agg(p.id)
      into targets
      from public.profiles p
      where not exists (
        select 1
        from public.vote_ballots b
        where b.vote_id = v.id
          and b.member_id = p.id
      );

    continue when targets is null;

    inserted := inserted + public.notify_members(
      targets   => targets,
      p_type    => 'vote_closing',
      p_title   => v.n_title,
      p_body    => '«' || v.title || '»' || v.n_body,
      p_url     => '/votes/' || v.id::text,
      p_ref_id  => v.id,
      -- 'vote_closing:<vote_id>:<member_id>:<tier_minutes>' once notify_members
      -- substitutes {member}.
      p_dedupe_key => 'vote_closing:' || v.id::text || ':{member}:' || v.mins::text
    );
  end loop;

  return inserted;
end;
$$;

comment on function public.send_vote_closing_reminders() is 'Per-minute sweep (docs/notifications-plan.md row 3): reminds members who have NOT cast a ballot that an open تصويت is about to close, at 8 escalating tiers (1d/12h/6h/1h/30m/10m/5m/1m). A tier fires only while `now` is inside that tier''s window (between it and the next smaller tier), so tiers the clock skipped — e.g. on a vote created 20 minutes before its deadline — stay unfired forever and nothing blasts. Idempotent per (vote, member, tier) via notifications.dedupe_key. Returns rows inserted; exits immediately when no open vote has a deadline in the next 24h.';

-- Cron-only: same reasoning as notify_members above (see the note there on why the
-- named-role revokes are required in addition to revoking from PUBLIC).
revoke execute on function public.send_vote_closing_reminders() from public;
revoke execute on function public.send_vote_closing_reminders() from anon, authenticated;

------------------------------------------------------------------------------
-- 5) pg_cron wiring — every minute.
------------------------------------------------------------------------------
-- The 1-minute tier means the sweep genuinely needs '* * * * *'; a coarser
-- schedule would silently drop the tightest tiers (never duplicate them).
-- Guarded exactly like generate-chore-occurrences in 20260704203922_chores.sql so
-- a local `supabase db reset` without pg_cron still applies this migration — the
-- function is then run manually.
do $$
begin
  create extension if not exists pg_cron;
exception
  when others then
    raise notice 'pg_cron unavailable here (%). Vote-closing reminders can still be run manually via select public.send_vote_closing_reminders();', sqlerrm;
end $$;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'send-vote-closing-reminders',
      '* * * * *',
      'select public.send_vote_closing_reminders();'
    );
  end if;
exception
  when others then
    raise notice 'Could not schedule send-vote-closing-reminders (%). Run it manually or schedule after deploy.', sqlerrm;
end $$;
