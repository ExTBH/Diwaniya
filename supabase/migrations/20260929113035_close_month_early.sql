-- سكّر الشهر بدري — القايد closes a month early, and opens the next one ahead.
--
-- Until now a month only ever closed by itself being left behind: the board
-- showed whichever month was open, and القايد had no way to say «this month is
-- done» before the calendar did. In practice the group settles the month in the
-- last week — everybody has paid, the ديوانية is stocked — and القايد wants to
-- start collecting for next month straight away. So:
--
--   * `fund_months.closed_at` — WHEN it was closed. History shows an early close
--     as early; `status` alone can't say that.
--   * `close_month(p_month)` — the one audited way to close. Admin-only,
--     SECURITY INVOKER (fund_months_update_admin already lets القايد write the
--     row; this is a transaction wrapper with a lock and a precondition, not an
--     RLS bypass). The existing AFTER UPDATE OF status trigger
--     (fund_months_notify_closed) sends «سكّرنا الشهر» — nothing new here.
--     It returns how many rows were left unpaid / claimed, so the UI can say
--     «سكّرنا، وباقي ٢ ما دفعوا» instead of pretending the month balanced.
--   * `fund_months_one_open` — a partial unique index: at most one open month,
--     for every writer. This is the real enforcement (see section 1b).
--   * `set_month_composition` gains three guards, ONLY on the path that inserts
--     a new month: no other month may still be open (the friendly face of the
--     index), the new month may be at most next calendar month (Bahrain time),
--     and it may not be at or behind the latest closed month. Editing an
--     existing open month is unchanged.
--
-- What deliberately does NOT change:
--   * `enforce_payment_update` — a member can still claim, and القايد still
--     confirm, a payment in a closed month. Closing a month does not forgive
--     what is owed on it; arrears stay collectable.
--   * The daily payment_due sweep stays open-months-only: arrears are not nagged.

------------------------------------------------------------------------------
-- 1) When a month was closed.
------------------------------------------------------------------------------
alter table public.fund_months
  add column closed_at timestamptz;

comment on column public.fund_months.closed_at is 'When the month was closed (status → closed) by public.close_month(). Null while open, and for months closed before this column existed. An early close shows as a closed_at before the month''s end.';

------------------------------------------------------------------------------
-- 1b) One open month — enforced by the table, not by a function.
------------------------------------------------------------------------------
-- The EXISTS check in set_month_composition (section 3) only gives the FRIENDLY
-- error. It cannot be the guarantee: under READ COMMITTED two concurrent opens
-- of two different months each lock only their own (not-yet-existing) row, both
-- see no other open month, and both insert. And fund_months_update_admin /
-- the insert policy let القايد write the table directly over PostgREST, which
-- never runs the RPC at all — an UPDATE flipping a closed month back to 'open'
-- would sail past it. A partial unique index on a constant is the rule itself:
-- at most one row may satisfy `status = 'open'`, whoever writes it, however.
-- (Production was checked before this shipped: exactly one open month.)
create unique index fund_months_one_open
  on public.fund_months ((true))
  where status = 'open';

comment on index public.fund_months_one_open is 'At most ONE open fund month, enforced for every writer (RPC, direct PostgREST insert/update, concurrent transactions). set_month_composition''s EXISTS check only exists to raise a friendlier error first.';

------------------------------------------------------------------------------
-- 2) close_month — القايد closes a month, early or not.
------------------------------------------------------------------------------
-- The row is locked FOR UPDATE before the status is checked, so two taps (or two
-- devices) cannot both pass the «is it open?» check; the second one waits, then
-- sees 'closed' and raises. The counts are taken after the update, inside the
-- same transaction, so they describe exactly the month that was closed.
create function public.close_month(p_month date)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status  text;
  v_unpaid  integer := 0;
  v_claimed integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Only القايد can close the month.';
  end if;

  if p_month is null then
    raise exception 'Closing needs a month.';
  end if;

  select f.status into v_status
  from public.fund_months f
  where f.month = p_month
  for update;

  if v_status is null then
    raise exception 'That month was never opened — nothing to close.';
  end if;

  if v_status <> 'open' then
    raise exception 'That month is already closed.';
  end if;

  update public.fund_months
  set status = 'closed',
      closed_at = now()
  where month = p_month;

  select
    count(*) filter (where p.status = 'unpaid'),
    count(*) filter (where p.status = 'claimed')
  into v_unpaid, v_claimed
  from public.payments p
  where p.month = p_month;

  return jsonb_build_object(
    'month', p_month,
    'unpaid', v_unpaid,
    'claimed', v_claimed
  );
end;
$$;

comment on function public.close_month(date) is 'Admin-only: close an OPEN month (early or on time) — sets status = closed and closed_at = now() under a row lock; the fund_months_notify_closed trigger tells everyone. Raises if the month does not exist or is not open. Payments in a closed month stay claimable/confirmable (enforce_payment_update is unchanged). SECURITY INVOKER (RLS fund_months_update_admin applies). Returns {month, unpaid, claimed} — the rows left outstanding.';

revoke execute on function public.close_month(date) from public;
revoke execute on function public.close_month(date) from anon;
grant execute on function public.close_month(date) to authenticated;

------------------------------------------------------------------------------
-- 3) set_month_composition — one open month at a time, at most one ahead.
------------------------------------------------------------------------------
-- Identical to the 20260920092125_guest_members definition (الضيف logic
-- included) except for the three guards inside `if v_status is null`. They sit
-- AFTER the month row lock, and only on the insert path: re-composing the month
-- that is already open must keep working, and a closed month is refused above
-- them already. The other open month is checked by `f.month <> p_month`, which
-- is always true on this path (v_status is null means p_month has no row) — it
-- is written out so the guard reads correctly on its own.
create or replace function public.set_month_composition(p_month date, p_entries jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_status  text;
  v_written integer := 0;
  v_dropped integer := 0;
  v_kept    integer := 0;
  v_target  numeric(10, 3);
begin
  if not public.is_admin() then
    raise exception 'Only القايد can compose the month.';
  end if;

  if p_month is null then
    raise exception 'A composition needs a month.';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'The composition must be a JSON array of {member_id, amount, is_major} entries.';
  end if;

  -- Validate the WHOLE payload before touching anything, so a malformed entry
  -- cannot leave the month half-composed.
  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
    where e.member_id is null or e.amount is null or e.amount < 0
  ) then
    raise exception 'Every entry needs a member_id and a non-negative amount.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
    group by e.member_id
    having count(*) > 1
  ) then
    raise exception 'A member can only appear once in a month''s composition.';
  end if;

  -- الضيف ما عليه قسط. Only entries that would actually create a row are
  -- checked: a ضيف sitting at 0 in a stale sheet means the same thing the mark
  -- does, and refusing that would block a save that changes nothing about them.
  if exists (
    select 1
    from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
    join public.profiles pr on pr.id = e.member_id
    where e.amount > 0 and pr.is_guest
  ) then
    raise exception 'A ضيف has no قسط — take the ضيف mark off before giving them one.';
  end if;

  -- Lock the month row (if any) first: everything after this is decided against
  -- a month no concurrent writer can move underneath us.
  select f.status into v_status
  from public.fund_months f
  where f.month = p_month
  for update;

  if v_status = 'closed' then
    raise exception 'That month is closed — reopen it before changing its أقساط.';
  end if;

  -- 1) Open the month if it isn't already. The target is set at the end, from
  --    the rows themselves; 0 here is a placeholder that never survives the call.
  if v_status is null then
    -- One open month at a time. Opening a new one while another is still
    -- collecting is how two boards end up asking for money at once; القايد
    -- closes the running month first (early, if he wants — see close_month).
    if exists (
      select 1
      from public.fund_months f
      where f.status = 'open'
        and f.month <> p_month
    ) then
      raise exception 'Another month is still open — close it first (سكّر الشهر المفتوح أول).';
    end if;

    -- Early close lets القايد open NEXT month ahead of time, never further:
    -- a month two ahead has no business existing yet. «Now» is Bahrain time,
    -- so the boundary is the group's calendar, not the server's UTC one.
    if p_month > (
      date_trunc('month', (now() at time zone 'Asia/Bahrain'))
      + interval '1 month'
    )::date then
      raise exception 'You can open next month at the most, not further ahead.';
    end if;

    -- …and never BEHIND the last closed month: months only move forward. Without
    -- this, closing October and then opening September (never opened, so no row
    -- to refuse it) would put a month back on the board after its successor,
    -- and the «next month = after the latest closed» rule the admin card uses
    -- would go backwards with it.
    if exists (
      select 1
      from public.fund_months f
      where f.status = 'closed'
        and f.month >= p_month
    ) then
      raise exception 'That month is behind the last closed one — months only move forward.';
    end if;

    insert into public.fund_months (month, target, status)
    values (p_month, 0, 'open');
  end if;

  -- 2) One payment row per participating member: their own amount, their own
  --    mark. An existing row keeps its status / claim / confirmation — القايد is
  --    editing what is owed, not undoing what has been paid.
  insert into public.payments (month, member_id, amount, is_major, status)
  select
    p_month,
    e.member_id,
    round(e.amount, 3),
    coalesce(e.is_major, false),
    'unpaid'
  from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
  where e.amount > 0
  on conflict (month, member_id) do update
    set amount   = excluded.amount,
        is_major = excluded.is_major;

  get diagnostics v_written = row_count;

  -- 3) Members no longer in the composition. Unpaid rows go; anything claimed or
  --    confirmed stays and is reported.
  select count(*) into v_kept
  from public.payments p
  where p.month = p_month
    and p.status <> 'unpaid'
    and not exists (
      select 1
      from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
      where e.member_id = p.member_id and e.amount > 0
    );

  delete from public.payments p
  where p.month = p_month
    and p.status = 'unpaid'
    and not exists (
      select 1
      from jsonb_to_recordset(p_entries) as e(member_id uuid, amount numeric, is_major boolean)
      where e.member_id = p.member_id and e.amount > 0
    );

  get diagnostics v_dropped = row_count;

  -- 4) The goal IS the sum of the rows. Computed, never supplied.
  select coalesce(sum(p.amount), 0) into v_target
  from public.payments p
  where p.month = p_month;

  update public.fund_months
  set target = v_target
  where month = p_month
    and target is distinct from v_target;

  return jsonb_build_object(
    'month', p_month,
    'target', v_target,
    'written', v_written,
    'dropped', v_dropped,
    'kept_paid', v_kept
  );
end;
$$;

comment on function public.set_month_composition(date, jsonb) is 'The SINGLE atomic writer for a month: opens it if needed, upserts one payment row per entry (each member''s own amount + كبير mark), drops the unpaid rows of members no longer in the composition (keeping any that are claimed/paid), and sets fund_months.target to the sum of the month''s rows — all in one transaction. Refuses an entry for a ضيف (profiles.is_guest). Opening a NEW month is refused while another month is still open (fund_months_one_open is the hard guarantee), for any month beyond next calendar month (Asia/Bahrain), and for any month at or behind the latest closed one. Both the OPEN and the EDIT path. Admin-only; SECURITY INVOKER (a transaction wrapper, not an RLS bypass). Returns {month, target, written, dropped, kept_paid}.';

revoke execute on function public.set_month_composition(date, jsonb) from public;
revoke execute on function public.set_month_composition(date, jsonb) from anon;
grant execute on function public.set_month_composition(date, jsonb) to authenticated;

------------------------------------------------------------------------------
-- 4) Assert the grants landed (HANDOFF gotcha 1): no anon EXECUTE on either.
------------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1
    from information_schema.role_routine_grants g
    where g.routine_schema = 'public'
      and g.routine_name in ('close_month', 'set_month_composition')
      and g.grantee in ('anon', 'PUBLIC')
      and g.privilege_type = 'EXECUTE'
  ) then
    raise exception 'close_month_early: anon/PUBLIC still holds EXECUTE on close_month or set_month_composition';
  end if;
end;
$$;
