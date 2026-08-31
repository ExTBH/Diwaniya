-- دوران الكبار, part 2: the month's target follows the real composition, and ANY
-- member may be on the rotation.
--
-- Forward-only. 20260620142024_fund_payments.sql and
-- 20260831162234_major_rotation_manual_composition.sql are already applied and are
-- NOT edited; this migration supersedes the parts of them named below.
--
-- ============================================================================
-- PART 1 — public.fund_months.target follows the composition (atomically).
-- ============================================================================
-- THE BUG. fund_months.target is written exactly once, by the month-open path
-- (src/features/admin/components/MonthSection.tsx → createFundMonth):
--     target = base_split × member_target + <the major projection at open time>
-- and nothing ever rewrote it — not the old random draw, not set_major_rotation.
-- So after a hand-composition the fund card showed الهدف ٦٩٠٫٠٠٠ while the real
-- expectation was ٧١٣٫٥٠٠. Every DERIVED display was already right (they sum the
-- actual major_rotation rows); only the stored number lagged.
--
-- THE FIX. set_major_rotation now also recomputes
--     target = base_split × member_target + sum(major_rotation.extra_amount)
-- for the month, in the SAME transaction as the rotation rows and the
-- payments.major_extra sync. The three can therefore never diverge: a partial
-- apply is not representable.
--
-- ---------------------------------------------------------------------------
-- THE NO-CLOBBER RULE (the load-bearing decision in this migration)
-- ---------------------------------------------------------------------------
-- Silently overwriting a target القايد set on purpose, as a side effect of a
-- rotation edit, is a WORSE bug than the stale one. So the rewrite is guarded.
--
-- Rule: rewrite the target only when the stored value is still one the APP ITSELF
-- could have written — i.e. it was never hand-edited. Concretely, with the current
-- config (base := base_split × member_target), rewrite only if the stored target
-- equals either
--
--   (a) base + sum(the PREVIOUS composition's extra_amount)
--       — what the month-open path wrote for a month that already had a rotation,
--         and what a previous run of THIS function left behind; or
--   (b) base + major_count × major_extra, and only when the previous composition
--       was empty
--       — the settings projection the month-open path uses for a fresh month with
--         no rotation yet (the normal case), which is exactly the ٦٩٠٫٠٠٠ above.
--
-- Anything else means the number came from somewhere the app doesn't write, so it
-- is treated as القايد's deliberate custom target and left alone.
--
-- WHY THIS RULE IS HONEST HERE — because target has exactly ONE writer.
-- Nothing in src/ ever UPDATEs fund_months (only the INSERT in
-- src/features/fund/queries.ts createFundMonth); there is no admin UI for editing a
-- month's target. The RLS policy fund_months_update_admin plus the UPDATE grant do
-- permit it, so القايد CAN set a custom target — but only from outside the app
-- (direct PostgREST / SQL). That is precisely the deliberate case we must not
-- clobber, and it is distinguishable, because every value the app can write is
-- enumerated by (a) and (b) above.
--
-- KNOWN, DELIBERATE FALSE NEGATIVE: base_split / member_target / major_count /
-- major_extra are read LIVE from public.diwaniya, not as of the month's opening. If
-- القايد edits those settings after opening a month, the stored target stops
-- matching (a)/(b) and this function will decline to rewrite it. That is the
-- fail-safe direction (never clobber; a stale number is recoverable, an overwritten
-- intentional one is not), and it does not go unnoticed: the function reports
-- target_synced=false together with target_expected, and
-- src/features/admin/components/RotationAdminSection.tsx renders the disagreement
-- for القايد. There is deliberately NO "force" flag — design/design-system.json
-- (domain.majorSplitRotation.fundTarget) specifies "the month's target follows the
-- real composition, unless القايد has set a custom target", which is this rule and
-- not an opt-in, and the design system defines no toggle/switch component to hang an
-- opt-in on.
--
-- CONCURRENCY: the fund_months row is locked FOR UPDATE before it is read, so a
-- concurrent target write cannot slip between the check and the rewrite.
--
-- RETURN TYPE CHANGES (integer → jsonb) so the client can tell whether the target
-- followed and, when it did not, what it would have been. Postgres cannot change a
-- function's return type in place, hence the drop below. The new third parameter is
-- absent — the call shape from PostgREST is unchanged.
--
-- ============================================================================
-- PART 2 — any member may be on the rotation.
-- ============================================================================
-- public.enforce_major_employed() (BEFORE INSERT OR UPDATE on major_rotation)
-- rejected any member whose profiles.is_employed is false. Per
-- design/design-system.json (domain.majorSplitRotation): "Any member may be
-- included; the random draw still prefers الموظفين." So the trigger is dropped.
--
-- The function public.enforce_major_employed() is dropped too, not just detached:
-- it was trigger-only (execute revoked from public) and nothing else in the repo
-- references it, so leaving it behind would be dead code — and dead SECURITY
-- DEFINER code sitting in the exposed `public` schema is a surface with no upside.
-- It is recoverable from 20260620142024_fund_payments.sql if it is ever wanted back.
--
-- WHAT STILL GUARDS THE ROTATION after this:
--   * writes are admin-only — the major_rotation_*_admin RLS policies, plus
--     set_major_rotation's own public.is_admin() gate;
--   * extra_amount >= 0 and numeric(10,3) — the column CHECK/type;
--   * one row per (month, member_id) — major_rotation_month_member_unique;
--   * month must be an existing fund_months row — the FK.
-- Employment is now a UX signal (the compose sheet tags each member موظف / مو
-- موظف, and the RANDOM draw still draws only from الموظفين — unchanged, see
-- src/features/rotation/queries.ts runDraw), not a server-side eligibility rule.
-- Nothing is lost by dropping it: only القايد could ever write these rows, and
-- القايد is now explicitly allowed to pick anyone.

------------------------------------------------------------------------------
-- PART 2 — drop the employed-only eligibility trigger and its function.
------------------------------------------------------------------------------
drop trigger major_rotation_enforce_employed on public.major_rotation;
drop function public.enforce_major_employed();

comment on table public.major_rotation is
  'Major-split composition (دوران الكبار): the members paying extra this month, each at their own extra_amount. Member-readable; admin-written (RLS). ANY member is eligible — القايد composes by hand or runs the random draw, whose pool is الموظفين (a client-side default, not a DB rule). Written only via public.set_major_rotation(), which also syncs payments.major_extra and the month target in one transaction.';

------------------------------------------------------------------------------
-- PART 1 — set_major_rotation also carries fund_months.target.
------------------------------------------------------------------------------
drop function public.set_major_rotation(date, jsonb);

create function public.set_major_rotation(p_month date, p_entries jsonb)
returns jsonb
language plpgsql
security invoker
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
  -- Gate + friendly error. RLS is still the real boundary: this function is
  -- SECURITY INVOKER, so every statement below runs with the caller's privileges
  -- and policies — it is a transaction wrapper, not a bypass. القايد already holds
  -- each of these writes (major_rotation via the *_admin policies, payments
  -- .major_extra via the column GRANT + payments_update_admin +
  -- enforce_payment_update()'s admin branch, fund_months.target via
  -- fund_months_update_admin). No escalation is needed, so none is taken.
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
  -- against a target no concurrent writer can move underneath us. A missing row
  -- leaves v_stored null (nothing to sync) — a non-empty composition would then
  -- fail on the major_rotation → fund_months FK anyway.
  select f.target into v_stored
  from public.fund_months f
  where f.month = p_month
  for update;

  -- The composition BEFORE this call — one half of the no-clobber test. Must be
  -- read before the delete below.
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
  --    a listed member owes THEIR OWN amount (not one uniform figure), and every
  --    member not listed owes 0. Both halves must run, hence one transaction.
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

  -- 3) Carry fund_months.target with the composition — same transaction, so the
  --    stored goal can never drift from the rows that justify it. Guarded by the
  --    no-clobber rule (see the header); numeric(10,3) comparisons are exact
  --    decimal, so these equality tests are safe.
  select d.base_split, d.member_target, d.major_count, d.major_extra
  into v_cfg
  from public.diwaniya d
  where d.singleton
  limit 1;

  select coalesce(sum(round(e.extra_amount, 3)), 0) into v_new_sum
  from jsonb_to_recordset(p_entries) as e(member_id uuid, extra_amount numeric);

  if v_stored is not null and v_cfg.base_split is not null then
    v_base := round(v_cfg.base_split * v_cfg.member_target, 3);
    v_expected := round(v_base + v_new_sum, 3);

    if v_stored = round(v_base + v_prev_sum, 3)
       or (v_prev_sum = 0 and v_stored = round(v_base + v_cfg.major_count * v_cfg.major_extra, 3))
    then
      if v_stored is distinct from v_expected then
        update public.fund_months set target = v_expected where month = p_month;
      end if;
      v_synced := true;
    end if;
  end if;

  -- target          — what the month's target IS now (after any rewrite);
  -- target_expected — what the composition implies it should be (null when there
  --                   is no month row / no config to compute it from);
  -- target_synced   — false + a differing target_expected is the signal the UI
  --                   surfaces: القايد's custom target no longer matches.
  return jsonb_build_object(
    'written', v_written,
    'target_synced', v_synced,
    'target', case when v_synced then v_expected else v_stored end,
    'target_expected', v_expected
  );
end;
$$;

comment on function public.set_major_rotation(date, jsonb) is
  'Atomically replace a month''s دوران الكبار (major_rotation) with an arbitrary set of members at arbitrary per-member amounts, sync payments.major_extra to match (listed members get their own amount, everyone else 0), and carry public.fund_months.target = base_split × member_target + sum(extra_amount) — but only when the stored target was never hand-edited (it still equals the projection implied by the previous composition, or the settings projection for a month that had none). ANY member is eligible. SECURITY INVOKER — no escalation; RLS + enforce_payment_update() still apply. Raises unless public.is_admin(). Returns jsonb {written, target_synced, target, target_expected}; an empty array clears the month.';

-- Default privileges hand EXECUTE on a new public function to anon/authenticated
-- DIRECTLY, and those named-role grants survive a revoke aimed at PUBLIC — so
-- revoke from the roles explicitly, then grant back only to authenticated. (The
-- is_admin() gate in the body, not the grant, is what keeps ordinary members out.)
revoke execute on function public.set_major_rotation(date, jsonb) from public, anon, authenticated;
grant execute on function public.set_major_rotation(date, jsonb) to authenticated;
