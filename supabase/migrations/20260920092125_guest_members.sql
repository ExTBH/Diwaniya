-- الضيف — a member of the diwaniya who does NOT pay.
--
-- The group has people who sit in the majlis every night and take part in
-- everything — votes, مناسبات, مهام, الأكل — but are not in on the money. Until
-- now the only way to say that was to leave them at 0 when composing the month,
-- which is a per-month act القايد had to remember, on a sheet that pre-fills
-- every row with `base_split`. Forget once and the board says a ضيف owes ٦٠.
--
-- So it becomes a MARK ON THE MEMBER, not a per-month decision:
--
--   * `profiles.is_guest` — set by القايد on the member's own page, alongside
--     موظف. It is not client-writable (the column-level UPDATE grant does not
--     cover it); the audited path is `set_member_guest` below, same shape as
--     `set_member_employed`.
--   * A ضيف is excluded from the month's composition ENTIRELY: no قسط row, no
--     كبير mark, nothing added to `fund_months.target`. The composition sheet
--     doesn't list them, and `set_month_composition` REFUSES an entry for one
--     rather than silently dropping it — a قسط القايد typed must never vanish
--     without being said.
--   * Everywhere else they are a full member. الضيافة is about the صندوق, not
--     about membership.
--
-- Marking somebody a ضيف while a month is already OPEN takes their قسط off that
-- month too (see §2): leaving it would mean the board keeps asking a ضيف for
-- money. Their UNPAID rows go and the month's target follows — the same
-- invariant `set_month_composition` keeps, target = sum(rows). A row that is
-- already claimed or confirmed is KEPT and reported: we never delete money the
-- group has actually collected.

------------------------------------------------------------------------------
-- 1) The mark.
------------------------------------------------------------------------------
alter table public.profiles
  add column is_guest boolean not null default false;

comment on column public.profiles.is_guest is 'الضيف — this member does not pay. A ضيف is excluded from every month''s composition (no قسط row, no كبير mark, nothing in fund_months.target) and is a full member everywhere else. Server-managed: not covered by the column-level UPDATE grant; القايد writes it through public.set_member_guest().';

------------------------------------------------------------------------------
-- 2) set_member_guest — the audited admin write path.
------------------------------------------------------------------------------
-- SECURITY DEFINER for the same reason set_member_employed is: it writes a
-- column no client holds a GRANT for. Gated to القايد inside the body; EXECUTE
-- is granted by name to authenticated only (a revoke aimed at PUBLIC does not
-- remove Supabase's default per-role grants).
--
-- Turning the mark ON also settles the month that is already open, because the
-- alternative is a board that contradicts the mark until القايد happens to edit
-- the composition. Closed months are never touched — what a closed month says
-- happened, happened.
create function public.set_member_guest(p_member uuid, p_guest boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row     public.profiles;
  v_dropped integer := 0;
  v_kept    integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Only القايد can mark a ضيف.';
  end if;

  if p_member is null or p_guest is null then
    raise exception 'set_member_guest needs a member and a value.';
  end if;

  update public.profiles
  set is_guest = p_guest,
      updated_at = now()
  where id = p_member
  returning * into v_row;

  if not found then
    raise exception 'No such member.';
  end if;

  if p_guest then
    -- Lock the open months first: everything below is decided against months no
    -- concurrent composition can move underneath us.
    perform 1
    from public.fund_months f
    where f.status = 'open'
    for update;

    -- What we are NOT allowed to remove — money already claimed or confirmed.
    select count(*) into v_kept
    from public.payments p
    join public.fund_months f on f.month = p.month
    where p.member_id = p_member
      and f.status = 'open'
      and p.status <> 'unpaid';

    delete from public.payments p
    using public.fund_months f
    where f.month = p.month
      and f.status = 'open'
      and p.member_id = p_member
      and p.status = 'unpaid';

    get diagnostics v_dropped = row_count;

    -- The target IS the sum of the month's rows. Only months that actually
    -- moved are rewritten.
    if v_dropped > 0 then
      update public.fund_months f
      set target = coalesce(
        (select sum(p.amount) from public.payments p where p.month = f.month),
        0
      )
      where f.status = 'open'
        and f.target is distinct from coalesce(
          (select sum(p.amount) from public.payments p where p.month = f.month),
          0
        );
    end if;
  end if;

  return jsonb_build_object(
    'member', to_jsonb(v_row),
    'dropped', v_dropped,
    'kept_paid', v_kept
  );
end;
$$;

comment on function public.set_member_guest(uuid, boolean) is 'Admin-only audited write path for profiles.is_guest (الضيف — a member who does not pay). Marking somebody a ضيف also removes their UNPAID قسط from every OPEN month and re-derives that month''s target from its rows; claimed/confirmed rows are kept and reported. SECURITY DEFINER; raises unless public.is_admin(). Returns {member, dropped, kept_paid}.';

revoke execute on function public.set_member_guest(uuid, boolean) from public;
revoke execute on function public.set_member_guest(uuid, boolean) from anon;
grant execute on function public.set_member_guest(uuid, boolean) to authenticated;

------------------------------------------------------------------------------
-- 3) A ضيف cannot be composed into a month.
------------------------------------------------------------------------------
-- The sheet already leaves them out, so reaching this is either a stale sheet
-- (somebody was marked ضيف while it was open) or a hand-made call. Either way it
-- RAISES instead of filtering: a composition is القايد's own arithmetic, and
-- quietly writing something other than what he submitted is how a target and
-- its أقساط drift apart. The rest of the function is unchanged — the check sits
-- with the other payload validations, before anything is written.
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

comment on function public.set_month_composition(date, jsonb) is 'The SINGLE atomic writer for a month: opens it if needed, upserts one payment row per entry (each member''s own amount + كبير mark), drops the unpaid rows of members no longer in the composition (keeping any that are claimed/paid), and sets fund_months.target to the sum of the month''s rows — all in one transaction. Refuses an entry for a ضيف (profiles.is_guest). Both the OPEN and the EDIT path. Admin-only; SECURITY INVOKER (a transaction wrapper, not an RLS bypass). Returns {month, target, written, dropped, kept_paid}.';

revoke execute on function public.set_month_composition(date, jsonb) from public;
revoke execute on function public.set_month_composition(date, jsonb) from anon;
grant execute on function public.set_month_composition(date, jsonb) to authenticated;
