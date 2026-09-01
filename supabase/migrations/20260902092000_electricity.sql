-- كهرباء الديوانية — a monthly meter reading, the bill derived from it, and the
-- photo that proves it.
--
-- Today the electricity bill exists nowhere in the app: somebody reads the meter,
-- works out the bill in their head, and either logs a صرف row for it or forgets to.
-- The books are then wrong by exactly the electricity bill every month and the
-- ميزانية screen quietly under-reports.
--
-- What gets typed in is the METER READING, not the usage. Typing the usage directly
-- is one fewer field and one less relationship, and it was rejected because of the
-- photo: a picture of the meter shows ٤٥٬٢٣٠, and if the app only ever stores
-- ٣٨٠ kWh then the photo is evidence of nothing — there is no number in the app to
-- check it against. Storing the reading makes the photo verifiable by anybody,
-- later, without trusting whoever did the subtraction. It is also self-correcting:
-- a skipped month is not lost data (the next reading still contains it, and the
-- usage simply spans two months), and a typo shows up as an impossible jump rather
-- than disappearing into a plausible-looking usage figure.
--
--   Sep  meter 45,230 ─┐
--                      ├─▶ usage 380 kWh × rate 0.029 = 11.020 د.ب
--   Aug  meter 44,850 ─┘
--
-- Saving a reading WRITES A spending ROW. The alternative — a «ضيفه للصرف» button —
-- was rejected as easy to forget and easy to double-tap.
--
-- القايد only: this produces a spending row, and spending was locked to admin in
-- 20260620212415_restrict_spending_to_admin. Letting any member write one would
-- route around that decision through a side door.
--
-- THE THREE CASES THAT SHAPE THE TRIGGERS
--
--   1. The first reading has no predecessor. There is nothing to subtract from, so
--      there is no usage and no bill: usage_kwh and amount stay NULL and NO spending
--      row is written. The screen says «أول قراءة، من الشهر الياي نحسب» out loud,
--      because a baseline rendered as ٠٫٠٠٠ د.ب reads as a month where electricity
--      was free.
--
--   2. Editing an earlier month changes the NEXT month's usage, because usage is a
--      difference. Any write ripples forward exactly one row, so the touched month
--      and the month after it are recomputed — a bounded cascade, not a full-table
--      recompute and not a stale number left sitting there. "The month after it" is
--      THE NEXT EXISTING ROW BY month, never month + 1: skipped months are expected,
--      and a +1 lookup would silently do nothing in exactly the case the cascade
--      exists for.
--
--   3. A reading BELOW its predecessor is rejected, not stored. It is either a typo
--      or a meter rollover and the app cannot tell which; a negative صرف row would
--      corrupt the fund totals, and silently clamping to zero would hide a real
--      data-entry mistake.
--
-- WHY THE SPENDING SYNC IS A *BEFORE* TRIGGER. The obvious shape — AFTER INSERT,
-- write the spending row, then UPDATE the reading with its id — makes the table
-- write to itself and turns every save into a recursion problem. Row defaults are
-- applied before BEFORE triggers run, so new.id already exists there and
-- new.spending_id can simply be assigned. The only trigger that must be AFTER is the
-- §2 cascade, which touches a DIFFERENT row, and it carries a pg_trigger_depth()
-- guard so month N updating N+1 does not then update N+2 and walk the whole table.
--
-- The BEFORE triggers rely on Postgres firing same-timing triggers in NAME order:
-- electricity_compute (c) runs before electricity_sync_spending (s), so the sync
-- sees the derived amount. On DELETE, electricity_delete_spending (d) runs before
-- electricity_recompute_next (r), so the neighbour recomputes against a table the
-- deleted row has already left.

------------------------------------------------------------------------------
-- 1) public.electricity_readings — one row per month.
------------------------------------------------------------------------------
create table public.electricity_readings (
  id uuid primary key default gen_random_uuid(),
  month date not null unique,
  meter_reading numeric(12, 3) not null check (meter_reading >= 0),
  rate numeric(10, 5) not null check (rate >= 0),
  usage_kwh numeric(12, 3),
  amount numeric(10, 3),
  spending_id uuid references public.spending (id) on delete set null,
  note text,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Keyed the way fund_months is keyed. The unique constraint is worthless if one
  -- row is 2026-09-01 and another 2026-09-14.
  constraint electricity_month_is_first_of_month
    check (month = date_trunc('month', month)::date)
);

comment on table public.electricity_readings is 'One monthly electricity meter reading (قراءة الميتر) and the bill derived from it. Member-readable; القايد-written. usage_kwh/amount/spending_id are server-computed and are NOT in the client grants.';
comment on column public.electricity_readings.month is 'First of the month — the natural key, pinned by electricity_month_is_first_of_month. A date, not a YYYY-MM string, matching fund_months.';
comment on column public.electricity_readings.meter_reading is 'The cumulative number on the meter. One of the two inputs; everything else about the bill is derived from it.';
comment on column public.electricity_readings.rate is 'BHD per kWh, five decimals (fils-level). Stored PER ROW rather than in diwaniya config because it changes, and a past month must keep the rate it was actually billed at — a rate correction should change one month, not rewrite history.';
comment on column public.electricity_readings.usage_kwh is 'DERIVED: this month''s reading minus the previous row''s. NULL for the first reading, which has no predecessor and is therefore a baseline, not a free month.';
comment on column public.electricity_readings.amount is 'DERIVED: usage_kwh × rate, 3 decimals. NULL for a baseline row.';
comment on column public.electricity_readings.spending_id is 'The صرف row this reading wrote. NULL for a baseline. Set by public.electricity_sync_spending(); on delete set null so deleting the expense directly does not delete the reading — re-saving the reading recreates it.';

create trigger electricity_readings_set_updated_at
  before update on public.electricity_readings
  for each row execute function public.set_updated_at();

------------------------------------------------------------------------------
-- 2) Deriving the bill.
------------------------------------------------------------------------------
-- BEFORE INSERT OR UPDATE. Reads the preceding row (the next existing month
-- BELOW this one — not month - 1), derives usage and amount, and rejects a
-- reading that went backwards.
create function public.electricity_compute()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  prev_reading numeric(12, 3);
begin
  select r.meter_reading
    into prev_reading
    from public.electricity_readings r
    where r.month < new.month
      and r.id is distinct from new.id
    order by r.month desc
    limit 1;

  if prev_reading is null then
    -- Case 1: baseline. No predecessor → no usage, no bill, and (see the sync
    -- trigger) no صرف row.
    new.usage_kwh := null;
    new.amount := null;
    return new;
  end if;

  if new.meter_reading < prev_reading then
    -- Case 3: a typo or a rollover, and we cannot tell which. Refuse both.
    raise exception 'الرقم أقل من الشهر اللي طاف — تأكد من القراءة.';
  end if;

  new.usage_kwh := new.meter_reading - prev_reading;
  new.amount := round(new.usage_kwh * new.rate, 3);

  return new;
end;
$$;

comment on function public.electricity_compute() is 'BEFORE INSERT/UPDATE on electricity_readings: derives usage_kwh (this reading minus the nearest EARLIER month''s, never month-1) and amount (usage × rate). A first reading is a baseline — both stay NULL. A reading below its predecessor raises, because a negative bill is either a typo or a meter rollover and storing either corrupts the fund totals. security definer; trigger-only.';

revoke execute on function public.electricity_compute() from public;
revoke execute on function public.electricity_compute() from anon, authenticated;

create trigger electricity_compute
  before insert or update on public.electricity_readings
  for each row execute function public.electricity_compute();

------------------------------------------------------------------------------
-- 3) The صرف row.
------------------------------------------------------------------------------
-- BEFORE INSERT OR UPDATE, and named so it sorts AFTER electricity_compute.
-- An UPSERT keyed on spending_id, never a blind insert: editing a reading twice
-- must not leave two صرف rows for one month.
--
-- spending is admin-only by RLS; this is security definer so it writes regardless,
-- which is correct — the gate is on who may write the READING.
--
-- Note the side effect, which is wanted: spending carries spending_notify_added,
-- so saving a reading tells the whole group «صرفة يديدة … كهرباء سبتمبر» over Web
-- Push, with القايد excluded because they are created_by. The §4 cascade does NOT
-- re-announce — that trigger is AFTER INSERT only and a recompute is an UPDATE — so
-- correcting a past reading quietly fixes the books without a second push about a
-- bill the group already heard about.
create function public.electricity_sync_spending()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  spending_title text := 'كهرباء ' || public.ar_month_year(new.month);
begin
  if new.amount is null then
    -- Became (or stayed) a baseline. Any صرف row it used to own is now a claim
    -- about money that no longer follows from the meter.
    if new.spending_id is not null then
      delete from public.spending where id = new.spending_id;
      new.spending_id := null;
    end if;
    return new;
  end if;

  if new.spending_id is not null
     and exists (select 1 from public.spending s where s.id = new.spending_id) then
    update public.spending
      set title = spending_title,
          amount = new.amount,
          category = 'electricity',
          spent_on = new.month,
          note = new.note
      where id = new.spending_id;
    return new;
  end if;

  -- No linked row (first save, or the expense was deleted from the صرف screen).
  -- Row defaults are applied before BEFORE triggers run, so new.id is real here and
  -- the id can be assigned straight onto the row being written — no self-UPDATE,
  -- and therefore no recursion.
  insert into public.spending (title, amount, category, spent_on, note, created_by)
  values (spending_title, new.amount, 'electricity', new.month, new.note, new.created_by)
  returning id into new.spending_id;

  return new;
end;
$$;

comment on function public.electricity_sync_spending() is 'BEFORE INSERT/UPDATE on electricity_readings (runs after electricity_compute by name order): upserts the صرف row for this month and stores its id on the reading. A baseline (amount IS NULL) writes no spending row and removes one it previously owned. Keyed on spending_id so editing a reading twice never leaves two صرف rows. security definer (spending is admin-only by RLS); trigger-only.';

revoke execute on function public.electricity_sync_spending() from public;
revoke execute on function public.electricity_sync_spending() from anon, authenticated;

create trigger electricity_sync_spending
  before insert or update on public.electricity_readings
  for each row execute function public.electricity_sync_spending();

------------------------------------------------------------------------------
-- 4) The one-row-forward cascade (case 2).
------------------------------------------------------------------------------
-- Usage is a difference, so any write ripples forward exactly one row. This touches
-- the next existing month with a no-op UPDATE, which re-fires the BEFORE triggers on
-- that row and recomputes it.
--
-- pg_trigger_depth() > 1 is what makes this bounded: the recompute is itself an
-- UPDATE on this table, so without the guard month N would update N+1, which would
-- update N+2, and one edit would walk the rest of the table.
--
-- On UPDATE the month itself may have moved (an admin correction), so BOTH
-- neighbourhoods are refreshed — the row that used to follow the old position and
-- the row that follows the new one.
create function public.electricity_recompute_next()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  anchor date;
  anchors date[];
  next_id uuid;
begin
  if pg_trigger_depth() > 1 then
    return null; -- already inside a cascade; do not walk the table
  end if;

  if tg_op = 'DELETE' then
    anchors := array[old.month];
  elsif tg_op = 'UPDATE' and new.month is distinct from old.month then
    anchors := array[old.month, new.month];
  else
    anchors := array[new.month];
  end if;

  foreach anchor in array anchors loop
    select r.id
      into next_id
      from public.electricity_readings r
      where r.month > anchor
      order by r.month asc
      limit 1;

    if next_id is not null then
      -- A no-op write whose only purpose is to re-run the BEFORE triggers.
      update public.electricity_readings
        set meter_reading = meter_reading
        where id = next_id;
    end if;
  end loop;

  return null;
end;
$$;

comment on function public.electricity_recompute_next() is 'AFTER INSERT/UPDATE/DELETE on electricity_readings: re-derives the NEXT EXISTING month (never month+1 — skipped months are expected), because usage is a difference and any write ripples forward exactly one row. Bounded by pg_trigger_depth() so the recompute does not cascade down the whole table. A month that moved refreshes both its old and new neighbourhoods. security definer; trigger-only.';

revoke execute on function public.electricity_recompute_next() from public;
revoke execute on function public.electricity_recompute_next() from anon, authenticated;

create trigger electricity_recompute_next
  after insert or update or delete on public.electricity_readings
  for each row execute function public.electricity_recompute_next();

------------------------------------------------------------------------------
-- 5) Deleting a reading deletes its صرف row.
------------------------------------------------------------------------------
-- Named to sort BEFORE electricity_recompute_next, so the neighbour recomputes
-- against a table this row has already left.
create function public.electricity_delete_spending()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.spending_id is not null then
    delete from public.spending where id = old.spending_id;
  end if;

  return old;
end;
$$;

comment on function public.electricity_delete_spending() is 'AFTER DELETE on electricity_readings: removes the صرف row the reading owned, so deleting a month does not leave the fund short by a bill that no longer exists. security definer; trigger-only.';

revoke execute on function public.electricity_delete_spending() from public;
revoke execute on function public.electricity_delete_spending() from anon, authenticated;

create trigger electricity_delete_spending
  after delete on public.electricity_readings
  for each row execute function public.electricity_delete_spending();

------------------------------------------------------------------------------
-- 6) RLS + grants on the readings.
------------------------------------------------------------------------------
alter table public.electricity_readings enable row level security;

create policy "electricity_readings_select_all_members"
  on public.electricity_readings for select
  to authenticated
  using (true);

create policy "electricity_readings_insert_admin"
  on public.electricity_readings for insert
  to authenticated
  with check (public.is_admin());

create policy "electricity_readings_update_admin"
  on public.electricity_readings for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "electricity_readings_delete_admin"
  on public.electricity_readings for delete
  to authenticated
  using (public.is_admin());

revoke all on public.electricity_readings from anon, authenticated;
grant select on public.electricity_readings to authenticated;
-- usage_kwh, amount and spending_id are absent from BOTH write grants, exactly as
-- requests.status/threshold and chores.rotation_pointer are. Without that a client
-- could write a bill that does not follow from the meter, and deriving it would be
-- theatre rather than a guarantee.
grant insert (month, meter_reading, rate, note, created_by)
  on public.electricity_readings to authenticated;
grant update (month, meter_reading, rate, note)
  on public.electricity_readings to authenticated;
grant delete on public.electricity_readings to authenticated;

------------------------------------------------------------------------------
-- 7) public.electricity_photos — the evidence.
------------------------------------------------------------------------------
-- A separate table rather than an array column: «I can take multiple pics a month»
-- is a 1:N, and the photos need their own ownership and lifecycle.
create table public.electricity_photos (
  id uuid primary key default gen_random_uuid(),
  reading_id uuid not null references public.electricity_readings (id) on delete cascade,
  object_path text not null,
  url text not null,
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now()
);

comment on table public.electricity_photos is 'Photos of the meter for one reading (1:N). Member-readable; القايد-written. The TABLE is the gate — storage policies are only folder-scoped, so an orphan object in the bucket references nothing and is invisible.';
comment on column public.electricity_photos.object_path is 'Storage object key in the private `meters` bucket (`<auth-uid>/<random>.webp`). Kept so the object can be deleted with the row.';
comment on column public.electricity_photos.url is 'The long-lived signed download URL, MINTED ONCE at upload. Supabase''s CDN caches a signed URL keyed by the full URL including its token, so minting per render misses the cache every single time — see the docstring in src/lib/storage/avatars.ts. No component may mint one at render time.';

create index electricity_photos_reading_id_idx on public.electricity_photos (reading_id);

alter table public.electricity_photos enable row level security;

create policy "electricity_photos_select_all_members"
  on public.electricity_photos for select
  to authenticated
  using (true);

create policy "electricity_photos_insert_admin"
  on public.electricity_photos for insert
  to authenticated
  with check (public.is_admin() and created_by = (select auth.uid()));

create policy "electricity_photos_delete_admin"
  on public.electricity_photos for delete
  to authenticated
  using (public.is_admin());

revoke all on public.electricity_photos from anon, authenticated;
grant select on public.electricity_photos to authenticated;
-- No UPDATE grant or policy at all: a photo is added or removed, never edited.
grant insert (reading_id, object_path, url, created_by) on public.electricity_photos to authenticated;
grant delete on public.electricity_photos to authenticated;

------------------------------------------------------------------------------
-- 8) The `meters` bucket (idempotent; mirrors [storage.buckets.meters] in
--    config.toml so local and prod agree regardless of deploy ordering).
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'meters',
  'meters',
  false,
  2097152, -- 2 MiB, in bytes
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Policies mirror the avatars bucket exactly: every member may read (which is also
-- what authorizes createSignedUrl), and writes are confined to the caller's own
-- <uid>/ folder. The admin gate lives on electricity_photos, not here.
create policy "meters_select_members"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'meters');

create policy "meters_insert_own_folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'meters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "meters_update_own_folder"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'meters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'meters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "meters_delete_own_folder"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'meters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
