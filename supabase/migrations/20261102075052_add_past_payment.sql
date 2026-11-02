-- قسط قديم — القايد records a member's قسط for a month that is already behind us.
--
-- set_month_composition only writes the open month (it refuses a closed month,
-- and refuses to open one behind the last closed month). That leaves no way to
-- say «فلان عليه قسط مايو» after the fact. add_past_payment is that way:
--
--   * The month must be strictly before the current calendar month (Bahrain)
--     AND before the open month, if one is open.
--   * A month with no row is only accepted when a later month exists (a gap
--     behind the group's history), and is then created ALREADY CLOSED — so it never touches
--     fund_months_one_open, never fires fund_months_notify_opened (open-only),
--     and never moves the «next month» rule (it is behind the latest closed).
--   * One payment row: unpaid (→ shows in متأخرات and is collected through the
--     existing claim/confirm flow), or already paid (stamped confirmed here,
--     because payments_enforce_update only runs on UPDATE). A paid row counts
--     toward the fund balance from now.
--   * is_major is always false and the row is INSERTED, so no notification
--     trigger fires (major: unmarked rows skip; claimed/confirmed: UPDATE only).
--   * The month's target is re-derived as the sum of its rows, as everywhere.
--
-- SECURITY INVOKER: admin RLS on fund_months/payments applies; this is a
-- transaction wrapper with guards, not an RLS bypass.

create function public.add_past_payment(
  p_month date,
  p_member_id uuid,
  p_amount numeric,
  p_paid boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_month  date := date_trunc('month', p_month)::date;
  v_id     uuid;
  v_target numeric(10, 3);
  v_status text;
begin
  if not public.is_admin() then
    raise exception 'Only القايد can add a past قسط.';
  end if;
  if p_month is null or p_member_id is null or p_amount is null or p_amount <= 0 then
    raise exception 'A past قسط needs a month, a member and an amount above zero.';
  end if;
  if v_month >= date_trunc('month', (now() at time zone 'Asia/Bahrain'))::date then
    raise exception 'Only months before this one — the current month goes through the composition.';
  end if;
  -- …and before the open month too: a month left open (or opened early) is the
  -- composition's to write, and a closed month created AFTER it would make the
  -- «next month = after the latest closed» rule skip ahead.
  if exists (
    select 1 from public.fund_months f
    where f.status = 'open' and f.month <= v_month
  ) then
    raise exception 'Only months before the open one — the open month goes through the composition.';
  end if;
  if exists (select 1 from public.profiles pr where pr.id = p_member_id and pr.is_guest) then
    raise exception 'Guests (ضيف) have no past قسط.';
  end if;
  -- A month that never existed is only created when a LATER month exists: a gap
  -- behind the group's history. The newest not-yet-opened month (e.g. October,
  -- skipped so far) must stay the composition's — creating it closed for one
  -- member would lock the other nine out of it and skip «next month» past it.
  if not exists (select 1 from public.fund_months f where f.month = v_month)
     and not exists (select 1 from public.fund_months f where f.month > v_month) then
    raise exception 'That month was never opened and nothing comes after it — open it through the composition.';
  end if;

  -- A month that was never opened is created closed. ON CONFLICT keeps an
  -- existing month (open or closed) exactly as it is; the lock serialises
  -- concurrent writers on the target below.
  insert into public.fund_months (month, target, status)
  values (v_month, 0, 'closed')
  on conflict (month) do nothing;
  select f.status into v_status from public.fund_months f where f.month = v_month for update;
  -- Re-checked under the lock: a concurrent composition may have opened it
  -- between the guard above and the insert.
  if v_status <> 'closed' then
    raise exception 'Only months before the open one — the open month goes through the composition.';
  end if;

  if exists (
    select 1 from public.payments p
    where p.month = v_month and p.member_id = p_member_id
  ) then
    raise exception 'That member already has a قسط for that month.';
  end if;

  insert into public.payments (month, member_id, amount, is_major, status, confirmed_by, confirmed_at)
  values (
    v_month,
    p_member_id,
    round(p_amount, 3),
    false,
    case when p_paid then 'paid' else 'unpaid' end,
    case when p_paid then (select auth.uid()) end,
    case when p_paid then now() end
  )
  returning id into v_id;

  select coalesce(sum(p.amount), 0) into v_target
  from public.payments p
  where p.month = v_month;

  update public.fund_months
  set target = v_target
  where month = v_month
    and target is distinct from v_target;

  return jsonb_build_object(
    'id', v_id,
    'month', v_month,
    'target', v_target,
    'paid', coalesce(p_paid, false)
  );
end;
$$;

comment on function public.add_past_payment(date, uuid, numeric, boolean) is 'Admin-only: add ONE member''s قسط for a month strictly before the current one (Asia/Bahrain) and before any open month. Creates a never-opened month as CLOSED, but only when a later month exists (a gap behind the history). Inserts the row unpaid (collected via متأخرات) or already paid (confirmed_by/at stamped). Never major, never notifies. Refuses ضيف, duplicates, and non-positive amounts. Re-derives the month target. SECURITY INVOKER. Returns {id, month, target, paid}.';

revoke execute on function public.add_past_payment(date, uuid, numeric, boolean) from public;
revoke execute on function public.add_past_payment(date, uuid, numeric, boolean) from anon;
grant execute on function public.add_past_payment(date, uuid, numeric, boolean) to authenticated;
