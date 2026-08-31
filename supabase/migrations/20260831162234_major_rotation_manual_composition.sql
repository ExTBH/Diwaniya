-- Manual composition of دوران الكبار — one atomic write path for a month's draw.
--
-- WHY THIS EXISTS (and why it is a function, not more client calls):
-- Composing a month's major split touches TWO money surfaces that must agree:
--   * public.major_rotation  — who is a كبير this month and for how much;
--   * public.payments.major_extra — what each member actually owes this month.
-- The old client-side draw (src/features/rotation/queries.ts runDraw) did this as
-- four separate PostgREST calls: delete rotation → insert rotation → reset every
-- non-drawn member's major_extra to 0 → set the drawn members' major_extra. A
-- failure between any two of those leaves the group owing the WRONG amount of real
-- money (rotation says كبير, payments says 0, or vice versa). Acceptable-ish when
-- every drawn member paid the same configured amount and a re-run fixed it; not
-- acceptable now that القايد may hand-compose an arbitrary set of members with
-- DIFFERENT per-member amounts, where "just re-run it" no longer reconstructs the
-- intended composition. So the whole composition becomes one statement-set inside
-- one function body = one transaction: it either all lands or none of it does.
--
-- SECURITY MODEL — this function is SECURITY INVOKER on purpose.
-- It needs NO privilege escalation: القايد already holds every write this function
-- performs (major_rotation insert/update/delete via the *_admin RLS policies, and
-- payments.major_extra via the payments column GRANT + the payments_update_admin
-- policy + public.enforce_payment_update()'s admin branch). Running as the invoker
-- means RLS still applies to every statement below — the function is a transaction
-- wrapper, not a bypass. Contrast public.set_member_employed, which genuinely needs
-- DEFINER because no client holds a grant on profiles.is_employed at all.
-- The public.is_admin() check in the body is defense-in-depth and a friendly error:
-- without it a member's call would abort on an RLS insert violation anyway (their
-- DELETE would match no rows, so nothing is destroyed either way), but a clear
-- exception beats a raw policy error.
--
-- STILL SERVER-ENFORCED, unchanged by this migration:
--   * employed-only eligibility — public.enforce_major_employed() BEFORE INSERT OR
--     UPDATE on major_rotation fires for these inserts exactly as before, so a
--     hand-picked non-employed member is still rejected;
--   * extra_amount >= 0 and numeric(10,3) — the column CHECK/type;
--   * one row per (month, member_id) — major_rotation_month_member_unique;
--   * month must be an existing fund_months row — the FK.
--
-- NOTE: this deliberately does NOT rewrite public.fund_months.target. The stored
-- month target is set once when القايد opens the month and the random draw never
-- rewrote it either; changing that here would silently move the group's fund goal
-- as a side effect of a rotation edit. The admin/payments UI now derives the major
-- portion from the ACTUAL rotation rows, so the displayed expectation is correct;
-- reconciling the stored fund_months.target is a separate, explicit decision.

create function public.set_major_rotation(p_month date, p_entries jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_written integer;
begin
  -- Gate + friendly error. RLS is still the real boundary (see header).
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

  return v_written;
end;
$$;

comment on function public.set_major_rotation(date, jsonb) is
  'Atomically replace a month''s دوران الكبار (major_rotation) with an arbitrary set of members at arbitrary per-member amounts, and sync payments.major_extra to match (listed members get their own amount, everyone else 0). SECURITY INVOKER — no escalation; RLS + enforce_major_employed() + enforce_payment_update() all still apply. Raises unless public.is_admin(). Returns the number of rotation rows written; an empty array clears the month.';

revoke execute on function public.set_major_rotation(date, jsonb) from public;
grant execute on function public.set_major_rotation(date, jsonb) to authenticated;
