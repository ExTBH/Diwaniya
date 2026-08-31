-- Bootstrap the diwaniya config singleton (config-as-code).
--
-- Production launched with an EMPTY public.diwaniya table: the schema migration
-- (20260620142024_fund_payments.sql) deliberately created structure only and left
-- the config row to supabase/seed.sql — but seed.sql only runs locally, so every
-- screen that reads the singleton (الدفعات، الطلبات، لوحة القايد) errored on prod,
-- and القايد could never open the first fund month (the month section only renders
-- once the config loads).
--
-- Two pieces:
--   1) An idempotent insert of the default config row. Values come from the
--      column defaults declared on the table (name 'الديوانية', base_split 60,
--      major_count 3, major_extra 30, member_target 10, vote_majority 0.5,
--      approval_threshold 4); the optional location/Benefit details stay NULL
--      until القايد fills them from the admin UI. Prod gets the row on the next
--      `db push`.
--   2) A BEFORE INSERT trigger that turns an insert-when-the-singleton-already-
--      exists into an UPDATE of the existing row (preserving id/created_at)
--      instead of a unique violation. This keeps `supabase db reset` green —
--      seed.sql (which runs AFTER migrations locally) inserts the full local-dev
--      config unconditionally, and with this trigger that insert lands as the
--      intended "set the config" upsert. RLS semantics are unchanged: the inner
--      UPDATE is admin-gated by the existing diwaniya_update_admin policy, so a
--      non-admin insert still updates 0 rows and then fails exactly as before.
--
-- Deliberately NOT seeded here: fund_months, payments, major_rotation — those are
-- member/month-dependent operational data that القايد creates from the app.

-- 2) Insert-becomes-update for the singleton. SECURITY INVOKER (default): the
--    caller's own RLS decides whether the UPDATE may touch the row.
create or replace function public.diwaniya_upsert_singleton()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.diwaniya set
    name = new.name,
    location_name = new.location_name,
    location_address = new.location_address,
    location_lat = new.location_lat,
    location_lng = new.location_lng,
    base_split = new.base_split,
    major_count = new.major_count,
    major_extra = new.major_extra,
    member_target = new.member_target,
    vote_majority = new.vote_majority,
    approval_threshold = new.approval_threshold,
    benefit_collector_name = new.benefit_collector_name,
    benefit_iban = new.benefit_iban,
    benefit_phone = new.benefit_phone
  where singleton;

  if found then
    return null; -- Existing row updated; skip the insert (no unique violation).
  end if;
  return new; -- No singleton yet; proceed with the insert.
end;
$$;

comment on function public.diwaniya_upsert_singleton() is
  'BEFORE INSERT on diwaniya: if the singleton row exists, apply the incoming values as an UPDATE (RLS-gated) and skip the insert.';

create trigger diwaniya_upsert_singleton
  before insert on public.diwaniya
  for each row execute function public.diwaniya_upsert_singleton();

-- 1) Bootstrap the default row (no-op wherever it already exists).
insert into public.diwaniya (singleton)
select true
where not exists (select 1 from public.diwaniya);
