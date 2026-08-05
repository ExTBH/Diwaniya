-- Chores for The Diwaniya (المهام) — recurring group tasks with fair rotation.
--
-- This migration introduces the chores model:
--
--   مهمة (chore)                A recurring task (daily / weekly / monthly) defined by
--                               القايد. Assignment is either fair rotation (بالدور —
--                               a shuffled pool walked round-robin so everyone gets a
--                               turn before repeats) or fixed (ثابتة — the same
--                               preselected members every time).
--   عضو المهمة (chore_member)    The chore's member pool + its rotation order. The
--                               generator reads the pool ordered by rotation_order and
--                               indexes it with `pointer % n`, so pool changes never
--                               break the rotation.
--   دور (chore_occurrence)      One member's turn on one date. The assignee marks
--                               their own day done (reversible pending ↔ done).
--
-- Occurrences are generated SERVER-SIDE by public.generate_chore_occurrences()
-- (pg_cron daily at 06:30 Bahrain, or القايد running it manually). The app is a
-- static SPA — there is no runtime server — so generation + reminder notifications
-- live entirely in Postgres, reusing the notifications → Web Push pipeline.
--
-- Security model (RLS is the whole boundary):
--   * anon          → no access at all (revoked on every table).
--   * authenticated → read everything (single closed circle). Writes are gated:
--                       - chores / chore_members: admin-only via public.is_admin().
--                         rotation_pointer is NOT client-grantable — only the
--                         generator (security definer) moves it.
--                       - chore_occurrences: NO client insert (generator only). A
--                         member may only toggle THEIR OWN occurrence's `status`
--                         (column-scoped grant + the enforce_occurrence_update()
--                         trigger); done_at is stamped server-side, never client-set.
--
-- Also in this migration:
--   * notifications type CHECK extended with 'chore_assigned'.
--   * public.on_notification_created() re-created to read the push dispatch URL from
--     current_setting('app.send_push_url') instead of a hardcoded localhost URL.
--
-- Reuses public.set_updated_at() and public.is_admin() from earlier migrations.
--
-- NOTE: this migration defines structure only. Seed data (sample chores, pools,
-- occurrences) lives in supabase/seed.sql.

------------------------------------------------------------------------------
-- 1) public.chores — the recurring task definition (مهمة).
------------------------------------------------------------------------------
create table public.chores (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  frequency text not null
    check (frequency in ('daily', 'weekly', 'monthly')),
  -- 0=Sunday … 6=Saturday, matching JS Date.getDay() so client code needs no mapping.
  weekday smallint check (weekday between 0 and 6),
  monthday smallint check (monthday between 1 and 31),
  assignment_mode text not null
    check (assignment_mode in ('rotation', 'fixed')),
  assignees_per_occurrence smallint not null default 1
    check (assignees_per_occurrence >= 1),
  rotation_pointer int not null default 0 check (rotation_pointer >= 0),
  active boolean not null default true,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A weekly chore needs a weekday; a monthly chore needs a monthday.
  constraint chores_weekly_needs_weekday
    check (frequency <> 'weekly' or weekday is not null),
  constraint chores_monthly_needs_monthday
    check (frequency <> 'monthly' or monthday is not null)
);

comment on table public.chores is 'Recurring group task (مهمة): daily/weekly/monthly, assigned by fair rotation (بالدور) or to fixed members (ثابتة). Member-readable; admin-managed. Occurrences are generated server-side by public.generate_chore_occurrences().';
comment on column public.chores.frequency is 'daily | weekly | monthly. weekly requires weekday; monthly requires monthday.';
comment on column public.chores.weekday is '0=Sunday … 6=Saturday (matches JS Date.getDay()). Required when frequency=weekly.';
comment on column public.chores.monthday is '1–31. Required when frequency=monthly. 29–31 clamp to the last day of shorter months.';
comment on column public.chores.assignment_mode is 'rotation → assignees_per_occurrence members drawn round-robin from the pool | fixed → every pool member, every time.';
comment on column public.chores.assignees_per_occurrence is 'How many pool members take a rotation turn together. Capped at the pool size at generation time. Ignored for fixed mode.';
comment on column public.chores.rotation_pointer is 'Round-robin cursor into the pool (indexed as pointer % pool size). NOT client-grantable — only generate_chore_occurrences() advances it.';
comment on column public.chores.active is 'Inactive chores are skipped by the generator but stay visible for history.';

create trigger chores_set_updated_at
  before update on public.chores
  for each row execute function public.set_updated_at();

alter table public.chores enable row level security;

-- All members see the chore board.
create policy "chores_select_all_members"
  on public.chores for select
  to authenticated
  using (true);

-- Only القايد defines chores.
create policy "chores_insert_admin"
  on public.chores for insert
  to authenticated
  with check (public.is_admin());

create policy "chores_update_admin"
  on public.chores for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "chores_delete_admin"
  on public.chores for delete
  to authenticated
  using (public.is_admin());

revoke all on public.chores from anon, authenticated;
grant select on public.chores to authenticated;
-- Column-scoped writes: rotation_pointer is deliberately EXCLUDED — no client (even
-- القايد) can move the rotation cursor; only the security-definer generator does.
-- created_by defaults to auth.uid() and inserts are admin-gated by RLS.
grant insert (title, description, frequency, weekday, monthday, assignment_mode, assignees_per_occurrence, active, created_by)
  on public.chores to authenticated;
grant update (title, description, frequency, weekday, monthday, assignment_mode, assignees_per_occurrence, active)
  on public.chores to authenticated;
grant delete on public.chores to authenticated;

------------------------------------------------------------------------------
-- 2) public.chore_members — the chore's member pool + rotation order.
------------------------------------------------------------------------------
create table public.chore_members (
  id uuid primary key default gen_random_uuid(),
  chore_id uuid not null references public.chores (id) on delete cascade,
  member_id uuid not null references public.profiles (id) on delete cascade,
  rotation_order int not null check (rotation_order >= 0),
  created_at timestamptz not null default now(),
  constraint chore_members_chore_member_unique unique (chore_id, member_id),
  constraint chore_members_chore_order_unique unique (chore_id, rotation_order)
);

comment on table public.chore_members is 'A chore''s member pool with its (pre-shuffled) rotation order. Member-readable; admin-written. Re-pooling = delete + insert (no update path). The generator reads this ordered by rotation_order and indexes with pointer % n.';
comment on column public.chore_members.rotation_order is 'Position in the rotation (0-based). The client shuffles fairly (Fisher–Yates) before insert; fixed-mode chores still store an order but it does not matter.';

-- Reverse lookup: which chores a member is pooled in. (chore_id lookups are covered
-- by the leading column of the unique constraints.)
create index chore_members_member_id_idx on public.chore_members (member_id);

alter table public.chore_members enable row level security;

create policy "chore_members_select_all_members"
  on public.chore_members for select
  to authenticated
  using (true);

create policy "chore_members_insert_admin"
  on public.chore_members for insert
  to authenticated
  with check (public.is_admin());

create policy "chore_members_delete_admin"
  on public.chore_members for delete
  to authenticated
  using (public.is_admin());

revoke all on public.chore_members from anon, authenticated;
grant select on public.chore_members to authenticated;
-- No UPDATE grant/policy at all: re-pooling is delete + insert, which keeps the
-- rotation_order uniqueness simple and auditable.
grant insert (chore_id, member_id, rotation_order) on public.chore_members to authenticated;
grant delete on public.chore_members to authenticated;

------------------------------------------------------------------------------
-- 3) public.chore_occurrences — one member's turn on one date (دور).
------------------------------------------------------------------------------
create table public.chore_occurrences (
  id uuid primary key default gen_random_uuid(),
  chore_id uuid not null references public.chores (id) on delete cascade,
  member_id uuid not null references public.profiles (id) on delete cascade,
  due_date date not null,
  status text not null default 'pending'
    check (status in ('pending', 'done')),
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Idempotent generation: re-running the generator can never duplicate a turn.
  constraint chore_occurrences_chore_member_date_unique unique (chore_id, member_id, due_date)
);

comment on table public.chore_occurrences is 'One member''s turn on one date (دور). Created ONLY by public.generate_chore_occurrences() — no client INSERT grant. The assignee (or القايد) toggles status pending ↔ done; done_at is stamped server-side by public.enforce_occurrence_update().';
comment on column public.chore_occurrences.status is 'pending → done (خلصتها), reversible back to pending. The only column a member may UPDATE — enforced by a column-scoped grant + trigger.';
comment on column public.chore_occurrences.done_at is 'Stamped by the enforce trigger when status becomes done; cleared when it reverts. Never client-set.';

-- "My turns" feed (mine, newest first) and a chore's history.
create index chore_occurrences_member_due_idx
  on public.chore_occurrences (member_id, due_date desc);
create index chore_occurrences_chore_due_idx
  on public.chore_occurrences (chore_id, due_date desc);

create trigger chore_occurrences_set_updated_at
  before update on public.chore_occurrences
  for each row execute function public.set_updated_at();

-- Occurrence-state enforcement (mirror of public.enforce_payment_update()). RLS
-- decides WHICH rows a caller may touch; this trigger decides WHAT they may change.
--
-- For a non-admin caller (an ordinary member):
--   * they may only act on their own occurrence (defense-in-depth alongside RLS);
--   * they may NOT touch chore_id, member_id or due_date (identity columns);
--   * status may only be 'pending' or 'done' (the CHECK enforces this too) and the
--     toggle is reversible — marking done then un-marking is allowed;
--   * done_at is stamped/cleared server-side; any client-supplied value is ignored.
-- For an admin (القايد): identity columns may be corrected; done_at is still kept
-- consistent with status server-side.
--
-- security definer + locked search_path so the JWT-derived is_admin() check runs
-- reliably; trigger-only (execute revoked from public), so it is not a callable
-- bypass surface.
create function public.enforce_occurrence_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    -- Non-admin (ordinary member): tightly constrained self-toggle only.
    if old.member_id is distinct from (select auth.uid()) then
      raise exception 'You can only update your own chore occurrence.';
    end if;

    if new.chore_id is distinct from old.chore_id
       or new.member_id is distinct from old.member_id
       or new.due_date is distinct from old.due_date then
      raise exception 'Members cannot reassign a chore occurrence.';
    end if;
  end if;

  -- Everyone (admin included): done_at follows status, server-side.
  if new.status = 'done' then
    if old.status is distinct from 'done' then
      new.done_at = now();
    else
      new.done_at = old.done_at;
    end if;
  else
    new.done_at = null;
  end if;

  return new;
end;
$$;

comment on function public.enforce_occurrence_update() is 'BEFORE UPDATE on chore_occurrences: non-admins may only toggle their OWN occurrence''s status (reversible pending ↔ done); done_at is stamped/cleared server-side for everyone. Trigger-only (execute revoked).';

revoke execute on function public.enforce_occurrence_update() from public;

create trigger chore_occurrences_enforce_update
  before update on public.chore_occurrences
  for each row execute function public.enforce_occurrence_update();

alter table public.chore_occurrences enable row level security;

-- All members see the whole board (who did their turn, who didn't).
create policy "chore_occurrences_select_all_members"
  on public.chore_occurrences for select
  to authenticated
  using (true);

-- NO insert policy (and no INSERT grant): occurrences are created only by the
-- security-definer generator. A client cannot forge turns for anyone.

-- The assignee may update their own occurrence (the trigger constrains WHAT).
create policy "chore_occurrences_update_own"
  on public.chore_occurrences for update
  to authenticated
  using (member_id = (select auth.uid()))
  with check (member_id = (select auth.uid()));

-- القايد may update any occurrence.
create policy "chore_occurrences_update_admin"
  on public.chore_occurrences for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

revoke all on public.chore_occurrences from anon, authenticated;
grant select on public.chore_occurrences to authenticated;
-- Column-scoped UPDATE: only `status` is reachable from a client. done_at is set by
-- the enforce trigger (triggers are not subject to column grants), identity columns
-- are guarded by the trigger, and everything else is simply not granted.
grant update (status) on public.chore_occurrences to authenticated;

------------------------------------------------------------------------------
-- 4) notifications: allow the 'chore_assigned' type.
------------------------------------------------------------------------------
-- The original CHECK was declared inline on the column, so Postgres named it
-- notifications_type_check. Re-create it with the new member of the enum-set.
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic'
  ));

comment on column public.notifications.type is 'payment_due | vote_closing | event_tomorrow | request_approved | rotation_drawn | chore_assigned | generic — drives the icon/copy.';

------------------------------------------------------------------------------
-- 5) on_notification_created — configurable push dispatch URL (bug fix).
------------------------------------------------------------------------------
-- The original hardcoded the LOCAL functions URL, so production pushes would have
-- posted to 127.0.0.1 inside the DB host and silently died. The URL now comes from
-- the `app.send_push_url` DB setting (set per environment via `alter database …
-- set app.send_push_url = 'https://<ref>.supabase.co/functions/v1/send-push'`),
-- falling back to the local serve URL so `supabase start` keeps working unchanged.
create or replace function public.on_notification_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Best-effort, fully guarded: a dispatch failure must never block the insert.
  begin
    if to_regproc('net.http_post') is not null then
      perform net.http_post(
        -- Per-environment URL; falls back to the local functions host.
        url := coalesce(
          current_setting('app.send_push_url', true),
          'http://127.0.0.1:54321/functions/v1/send-push'
        ),
        -- send-push authorizes the caller with a shared dispatch secret (it is
        -- NOT JWT-gated). The secret is read from the `app.send_push_secret` DB
        -- setting (configured per-environment, e.g. `alter database ... set
        -- app.send_push_secret = '...'`); locally it may be unset (the function
        -- is a no-op anyway without real subscriptions). Sending it as a Bearer
        -- token matches what the function checks.
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || coalesce(current_setting('app.send_push_secret', true), '')
        ),
        body := to_jsonb(new)
      );
    end if;
  exception
    when others then
      -- Swallow everything (missing pg_net, no network, misconfig). The in-app
      -- notification has already been written; push is best-effort delivery.
      null;
  end;
  return new;
end;
$$;

comment on function public.on_notification_created() is 'AFTER INSERT on notifications: best-effort Web Push dispatch via pg_net to the send-push Edge Function. URL from the app.send_push_url DB setting (local fallback baked in). Fully guarded (checks net.http_post exists; swallows all errors) so it never fails the insert.';

------------------------------------------------------------------------------
-- 6) public.generate_chore_occurrences — the daily generator (server-side).
------------------------------------------------------------------------------
-- Creates today's occurrences (Bahrain-local date) for every active chore that is
-- due today, and notifies each assignee (the AFTER INSERT trigger on notifications
-- fans out the Web Push). Designed to be safe to run repeatedly:
--
--   * TODAY-ONLY, no catch-up: a missed day is simply skipped, matching the human
--     reality of the majlis (yesterday's sweep doesn't pile up).
--   * IDEMPOTENT per chore: if ANY occurrence exists for the chore today, the whole
--     chore is skipped — protecting both the rotation pointer (it never advances
--     twice for one day) and against duplicate notifications.
--   * Each due chore row is locked (FOR UPDATE) so concurrent runs (cron + a manual
--     admin run) serialize per chore instead of double-assigning.
--   * Month-end clamp: monthday 29–31 fires on the LAST day of shorter months.
--   * rotation → least(assignees_per_occurrence, pool size) members starting at
--     pointer % n with wraparound, then the pointer advances by the number drawn.
--     fixed → every pool member, pointer untouched.
--
-- security definer (it writes rows no client can: occurrences, notifications for
-- OTHER members, rotation_pointer) + locked search_path. Execute is revoked from
-- public and granted to authenticated, with the real gate INSIDE the function:
-- القايد may run it manually ("run now"), and the cron/postgres context (no JWT →
-- auth.uid() is null) may run it. Ordinary members get an exception.
create function public.generate_chore_occurrences()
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
      )
    for update
  loop
    -- Idempotency: if the chore already has ANY occurrence today, skip it whole —
    -- never advance the pointer twice or re-notify for the same day.
    continue when exists (
      select 1 from public.chore_occurrences o
      where o.chore_id = c.id and o.due_date = today
    );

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
      values (c.id, assignee, today);

      -- Direct insert (this function IS the server side); the AFTER INSERT
      -- trigger on notifications fans out the Web Push.
      insert into public.notifications (member_id, type, title, body, url)
      values (
        assignee,
        'chore_assigned',
        'دورك اليوم',
        'عليك «' || c.title || '» اليوم — لا تنساها',
        '/chores'
      );

      inserted := inserted + 1;
    end loop;

    if c.assignment_mode = 'rotation' then
      update public.chores
        set rotation_pointer = (c.rotation_pointer + k) % n
        where id = c.id;
    end if;
  end loop;

  return inserted;
end;
$$;

comment on function public.generate_chore_occurrences() is 'Server-side daily generator: creates today''s (Asia/Bahrain) occurrences for every active due chore and notifies each assignee. Idempotent (skips a chore that already has an occurrence today), today-only (no catch-up), month-end clamping for monthday 29–31. Advances rotation_pointer by the number drawn. Callable by القايد (manual run) or the cron context (no JWT); ordinary members are rejected inside. Returns the number of occurrences inserted.';

revoke execute on function public.generate_chore_occurrences() from public;
grant execute on function public.generate_chore_occurrences() to authenticated;

------------------------------------------------------------------------------
-- 7) pg_cron wiring — daily generation at 06:30 Bahrain (03:30 UTC).
------------------------------------------------------------------------------
-- pg_cron / pg_net may not be installable locally (`supabase start` images vary),
-- so every step is guarded: extension creation is attempted best-effort, and the
-- schedule is only registered if cron.schedule(text,text,text) actually exists.
-- On hosted Supabase both extensions are available and this wires up for real.
do $$
begin
  create extension if not exists pg_cron;
exception
  when others then
    raise notice 'pg_cron unavailable here (%). Chore generation can still be run manually via select public.generate_chore_occurrences();', sqlerrm;
end $$;

do $$
begin
  create extension if not exists pg_net;
exception
  when others then
    raise notice 'pg_net unavailable here (%). Push dispatch stays a safe no-op.', sqlerrm;
end $$;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    -- 03:30 UTC = 06:30 Asia/Bahrain (UTC+3, no DST).
    perform cron.schedule(
      'generate-chore-occurrences',
      '30 3 * * *',
      'select public.generate_chore_occurrences();'
    );
  end if;
exception
  when others then
    raise notice 'Could not schedule generate-chore-occurrences (%). Run it manually or schedule after deploy.', sqlerrm;
end $$;
