-- دوران الكبار becomes a per-month composition, and stops being a setting.
--
-- Until now the group config carried two numbers — `major_count` (how many
-- members are drawn) and `major_extra` (what each one pays) — and the month's
-- الكبار portion was, by default, their product. Hand-composition arrived later
-- (20260831162234) and made the product a lie the moment any two members paid
-- different cuts, so the code has been carrying BOTH models: a projection from
-- settings, and the real sum of the rotation rows.
--
-- The group has now settled it: **there is no default cut and no default count.**
-- Every month, القايد picks who pays and types each person's own amount, and
-- adjusts that mid-month freely — add someone, raise or lower a cut, remove
-- someone. There is no lasting "this member is one of الكبار" flag either; the
-- monthly pick IS the marking.
--
-- So the two columns go, and with them the last thing that needed them: the
-- random draw. A draw that picks N members at a uniform amount cannot express
-- "these four, at these four different amounts", which is the only thing the
-- group actually does.
--
-- ── WHAT THIS DOES NOT TOUCH ────────────────────────────────────────────────
-- `base_split` (القسط, the equal share every member owes) and `member_target`
-- (how many members the fund is sized for) stay. They are the other half of the
-- target math and are genuinely group-level settings, unlike a rotation that
-- changes every month.
--
-- `payments.major_extra` also stays — that is the per-member amount ON THE
-- PAYMENT ROW, which is exactly what this model needs. Only the two *config*
-- columns are being dropped; the name collision between
-- `diwaniya.major_extra` (a default, going) and `payments.major_extra` (a fact,
-- staying) is precisely why the default was confusing.

------------------------------------------------------------------------------
-- 1) set_major_rotation — drop the projection branch of the no-clobber rule.
------------------------------------------------------------------------------
-- The rule protects a target القايد hand-set: the composition only rewrites
-- `fund_months.target` when the stored value is still one this function itself
-- would have produced. It used to accept TWO shapes — the sum of the previous
-- composition, or the settings projection `base + major_count × major_extra`
-- (for a month whose target was computed at creation, before any rotation
-- existed). With the projection gone, a fresh month is created at `base + 0`,
-- which the first branch already recognises as `prev_sum = 0`. So the second
-- branch does not need replacing — it collapses into the first.
--
-- Everything else about the function is unchanged and deliberately so: it is
-- still the SINGLE atomic writer for دوران الكبار (rotation rows + every
-- member's payments.major_extra + the month target, together or not at all),
-- still SECURITY INVOKER, still admin-gated with a friendly error.
create or replace function public.set_major_rotation(p_month date, p_entries jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_written  integer;
  v_prev_sum numeric(10, 3);
  v_new_sum  numeric(10, 3);
  v_base     numeric(10, 3);
  v_stored   numeric(10, 3);
  v_expected numeric(10, 3);
  v_synced   boolean := false;
  v_cfg      record;
begin
  if not public.is_admin() then
    raise exception 'Only القايد can compose the major-split rotation.';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'The rotation must be a JSON array of {member_id, extra_amount} entries.';
  end if;

  -- Reject a malformed composition BEFORE destroying the current one, so a bad
  -- payload can never leave the month with no rotation at all.
  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric)
    where e.member_id is null or e.extra_amount is null or e.extra_amount < 0
  ) then
    raise exception 'Every rotation entry needs a member_id and a non-negative extra_amount.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric)
    group by e.member_id
    having count(*) > 1
  ) then
    raise exception 'A member can only appear once in a month''s rotation.';
  end if;

  -- Lock the month row first, then read it: everything after this is decided
  -- against a target no concurrent writer can move underneath us.
  select f.target into v_stored
  from public.fund_months f
  where f.month = p_month
  for update;

  -- The composition BEFORE this call — one half of the no-clobber test.
  select coalesce(sum(r.extra_amount), 0) into v_prev_sum
  from public.major_rotation r
  where r.month = p_month;

  -- 1) Replace the month's rotation wholesale. An empty array clears it.
  delete from public.major_rotation where month = p_month;

  insert into public.major_rotation (month, member_id, extra_amount)
  select p_month, e.member_id, round(e.extra_amount, 3)
  from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric);

  get diagnostics v_written = row_count;

  -- 2) Sync payments.major_extra to the composition, per member. THE INVARIANT:
  --    a listed member owes THEIR OWN amount, and every member not listed owes
  --    0. Both halves must run, hence one transaction.
  --
  -- 2a) Listed members → their own amount.
  update public.payments p
  set major_extra = w.extra_amount
  from (
    select e.member_id, round(e.extra_amount, 3) as extra_amount
    from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric)
  ) as w
  where p.month = p_month
    and p.member_id = w.member_id
    and p.major_extra is distinct from w.extra_amount;

  -- 2b) Everyone else this month → 0.
  update public.payments p
  set major_extra = 0
  where p.month = p_month
    and p.major_extra <> 0
    and not exists (
      select 1
      from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric)
      where e.member_id = p.member_id
    );

  -- 3) Carry fund_months.target with the composition, in the same transaction,
  --    so the stored goal can never drift from the rows that justify it.
  select d.base_split, d.member_target
  into v_cfg
  from public.diwaniya d
  where d.singleton
  limit 1;

  select coalesce(sum(round(e.extra_amount, 3)), 0) into v_new_sum
  from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric);

  if v_stored is not null and v_cfg.base_split is not null then
    v_base := round(v_cfg.base_split * v_cfg.member_target, 3);
    v_expected := round(v_base + v_new_sum, 3);

    -- Only rewrite a target this function itself would have produced. A month
    -- with no rotation yet was created at base + 0, which is prev_sum = 0 —
    -- the same branch, now that the settings projection no longer exists.
    if v_stored = round(v_base + v_prev_sum, 3) then
      if v_stored is distinct from v_expected then
        update public.fund_months set target = v_expected where month = p_month;
      end if;
      v_synced := true;
    end if;
  end if;

  return jsonb_build_object(
    'written', v_written,
    'target_synced', v_synced,
    'target', case when v_synced then v_expected else v_stored end,
    'target_expected', v_expected
  );
end;
$$;

comment on function public.set_major_rotation(date, jsonb) is 'The SINGLE atomic writer for دوران الكبار: replaces a month''s rotation rows, syncs every member''s payments.major_extra (listed members get their own amount, everyone else 0) and carries fund_months.target with it — all in one transaction. Admin-only. The target is only rewritten when the stored value is still one this function would have produced, so a hand-set goal survives. Returns {written, target_synced, target, target_expected}.';

------------------------------------------------------------------------------
-- 2) diwaniya_upsert_singleton — stop mirroring the two dropped columns.
------------------------------------------------------------------------------
-- This BEFORE INSERT trigger turns an INSERT on the singleton into an UPDATE of
-- the existing row. It lists the columns explicitly, so it has to lose the two
-- being dropped or the DROP COLUMN below fails on a dependent function body at
-- first execution.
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

------------------------------------------------------------------------------
-- 3) Drop the two settings.
------------------------------------------------------------------------------
-- Column-level grants disappear with the columns, so the client's INSERT/UPDATE
-- surface on public.diwaniya narrows by exactly these two and nothing else.
alter table public.diwaniya
  drop column major_count,
  drop column major_extra;

comment on table public.diwaniya is 'Singleton group config. base_split (القسط per member) and member_target (how many members the fund is sized for) are the target math; دوران الكبار is NOT configured here — it is composed per month in public.major_rotation, with each member''s own amount.';
