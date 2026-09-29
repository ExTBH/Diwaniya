-- كم في الصندوق — the money the diwaniya actually holds, what it owes members who
-- paid out of their own pocket, and every movement behind both numbers.
--
-- The app could already say, for one month, what the target was, what was
-- collected against it and what was spent. Nowhere could it say how much money
-- the group HAS: nothing carried over between months, and the budget screen's
-- «الباقي» is target − spend, which is a plan, not cash. The group's answers
-- (docs/fund-balance-plan.md §1) shape everything below:
--
--   * Money before the app → start from zero; corrections are adjustments.
--   * Spending does not always come out of the fund — sometimes a member pays
--     from his own pocket, and then the fund either pays him back or he lets it
--     go as a gift.
--   * Other money in or out (a donation, a withdrawal) → a manual adjustment,
--     القايد only, a note required, visible to everyone.
--
-- THE NUMBER IS DERIVED, NEVER STORED.
--
--   balance =   Σ payments.amount            where status = 'paid'
--             + Σ fund_adjustments.amount    where direction = 'in'
--             − Σ spending.amount            where paid_from = 'fund'
--             − Σ spending.amount            where paid_from = 'pocket'
--                                              and reimbursement = 'repaid'
--             − Σ fund_adjustments.amount    where direction = 'out'
--
--   owed_to_members = Σ spending.amount where paid_from = 'pocket'
--                                          and reimbursement = 'owed'
--
-- A stored running balance can drift from the rows it summarises — every writer
-- (the composition RPC, the electricity trigger, القايد editing a صرف, a
-- confirmation undone) would have to remember to move it, and the first one that
-- forgets makes the number a lie forever. A derived one cannot drift: edit or
-- delete any row and the balance is right on the next read. For ten members the
-- read cost is nothing.
--
-- What counts, precisely:
--   * A payment counts once it is CONFIRMED (`paid`). A claim is a member saying
--     «دفعت»; the money is in the fund when القايد says so. Arrears in a closed
--     month count the day they are confirmed. Un-confirming removes them again —
--     enforce_payment_update already nulls confirmed_at on that path.
--   * A pocket expense touches the fund only if it is REPAID, and only then; a
--     gift never touches it. An expense still `owed` is not in the balance — it
--     is in owed_to_members, which is exactly the money the fund would need to
--     settle up.
--   * The balance may go negative. That is information, not an error.
--
-- THE SHAPE OF A POCKET EXPENSE
--
--              paid_from   reimbursement   settled_at / settled_by
--   fund       'fund'      NULL            NULL
--   owed       'pocket'    'owed'          NULL          ← every pocket row starts here
--   repaid     'pocket'    'repaid'        stamped       ← money left the fund NOW
--   gift       'pocket'    'gift'          stamped       ← never touches the fund
--
-- One CHECK holds that table, so no writer — client, trigger or one-off SQL —
-- can produce a row outside it. A pocket row needs a payer: «someone paid» with
-- no someone is a debt nobody can be repaid for.
--
-- WHO WRITES WHAT
--
--   * spending INSERT/UPDATE stays القايد-only (20260620212415). He picks the
--     payer and paid_from when he logs it. The new `paid_from` column DEFAULTS to
--     'fund', which is what every existing row, every electricity bill
--     (20260902092000 inserts without naming it) and every اشتريته purchase
--     already meant — none of those paths changes.
--   * `reimbursement`, `settled_at`, `settled_by` are NOT in any client grant.
--     A BEFORE INSERT trigger derives the initial state from paid_from (pocket →
--     owed, fund → NULL) and a BEFORE UPDATE trigger re-derives it when paid_from
--     changes, so a client cannot insert or edit its way to a pre-settled row —
--     the grants refuse the column, and the trigger would overwrite it anyway.
--   * settle_out_of_pocket() is the ONE writer of a settlement. `repaid` is
--     القايد's call (it moves fund money); `gift` is القايد's OR the payer's own
--     («عليّ») — the payer is the one giving it up. Because a member has no
--     UPDATE on spending, that is SECURITY DEFINER, with every rule checked
--     inside.
--   * Settled rows are final. Once `repaid` OR `gift`, amount / paid_from /
--     payer_id are locked: a repaid row is money the fund handed that exact
--     member, and a gift is a debt he let go — editing either after the fact
--     would rewrite history under the balance (or bring a gift back to `owed`).
--   * A repaid row cannot be deleted — that would cancel a real repayment.
--   * An electricity bill (a row electricity_readings owns) is always paid from
--     the fund: its amount belongs to the meter, not to a pocket.
--   * fund_adjustments: القايد-written, member-readable, note mandatory, and
--     never dated after today in Bahrain.
--
-- READS
--
--   * fund_balance() → {balance, owed_to_members, total_in, total_out}.
--     SECURITY INVOKER: every source table is member-readable already, so there
--     is nothing to bypass, and an invoker function cannot leak more than the
--     caller can already select.
--   * fund_movements (view, security_invoker) → one row per movement, signed,
--     for the history screen. The balance is exactly Σ fund_movements.amount;
--     §6 of the migration verification asserts it.
--
-- Plus a fix to the electricity baseline reset (end of §3): a reading that
-- became a baseline could not drop its صرف row from inside its own BEFORE
-- trigger, so deleting the first reading always failed.
--
-- Plus one notification type, spending_repaid — «رجعت لك فلوسك» — to the payer.
-- Out of scope (plan §5): an opening balance (use an adjustment), splitting one
-- purchase between fund and pocket, partial repayments.

------------------------------------------------------------------------------
-- 1) spending: where the money came from, and what became of a pocket debt.
------------------------------------------------------------------------------
alter table public.spending
  add column paid_from text not null default 'fund'
    constraint spending_paid_from_check check (paid_from in ('fund', 'pocket')),
  add column reimbursement text
    constraint spending_reimbursement_check check (reimbursement in ('owed', 'repaid', 'gift')),
  add column settled_at timestamptz,
  add column settled_by uuid references public.profiles (id);

-- The whole state table above, as one constraint. Every existing row is 'fund'
-- with NULLs by the column defaults, so it validates without a backfill.
alter table public.spending
  add constraint spending_paid_from_consistent check (
    (
      paid_from = 'fund'
      and reimbursement is null
      and settled_at is null
      and settled_by is null
    )
    or (
      paid_from = 'pocket'
      and payer_id is not null
      and reimbursement is not null
      and ((reimbursement = 'owed') = (settled_at is null))
      and ((settled_at is null) = (settled_by is null))
    )
  );

comment on column public.spending.paid_from is 'fund = the صندوق paid (the default: existing rows, electricity bills, اشتريته purchases); pocket = payer_id paid from his own pocket. Client-writable by القايد at insert/update (locked once settled; always fund on a row electricity_readings owns); reimbursement follows it via spending_derive_reimbursement.';
comment on column public.spending.reimbursement is 'NULL for fund rows. For pocket rows: owed (the fund owes the payer) → repaid (the fund paid him back; leaves the balance at settled_at) | gift (he let it go; never touches the fund). NOT client-writable — set by trigger on insert, and only by public.settle_out_of_pocket() afterwards.';
comment on column public.spending.settled_at is 'When a pocket row left owed. For repaid, this is when the money left the fund (fund_movements dates the repayment here). Server-stamped by public.settle_out_of_pocket().';
comment on column public.spending.settled_by is 'Who settled it: القايد for repaid; القايد or the payer himself for gift. Server-stamped by public.settle_out_of_pocket(). No ON DELETE action: like payments.confirmed_by, it blocks removing a member who has settled money.';
comment on column public.spending.payer_id is 'Member who actually paid. Optional for fund rows (who went to the shop); REQUIRED for pocket rows — it is who the fund owes. Removing that member is refused (23503) while a pocket row names him.';

-- «The fund owes» list reads exactly the owed rows; the partial index is tiny
-- and stays tiny, since rows leave it as they are settled.
create index spending_owed_idx
  on public.spending (spent_on desc)
  where reimbursement = 'owed';

-- payer_id is an FK with ON DELETE SET NULL and had no index, so removing a
-- member seq-scanned spending. settled_by is the new FK, mostly NULL.
create index spending_payer_id_idx on public.spending (payer_id);
create index spending_settled_by_idx
  on public.spending (settled_by)
  where settled_by is not null;

------------------------------------------------------------------------------
-- 2) Insert: a new row's reimbursement follows paid_from — never the client.
------------------------------------------------------------------------------
-- The grants (section 4) already refuse reimbursement/settled_* from a client.
-- This trigger is what makes the state right for EVERY inserter, including the
-- security-definer ones (electricity_sync_spending) that grants do not bind, and
-- it is why a client that sends only paid_from = 'pocket' gets a valid `owed`
-- row instead of a CHECK violation.
create function public.spending_derive_reimbursement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.paid_from = 'pocket' then
    if new.payer_id is null then
      raise exception 'Out of pocket needs the member who paid (payer_id).'
        using errcode = 'check_violation';
    end if;
    new.reimbursement := 'owed';
  else
    new.reimbursement := null;
  end if;

  new.settled_at := null;
  new.settled_by := null;
  return new;
end;
$$;

comment on function public.spending_derive_reimbursement() is 'BEFORE INSERT on spending: derives the initial reimbursement from paid_from (pocket → owed, fund → NULL) and clears settled_at/settled_by, so no inserter — client or security-definer trigger — can create a pre-settled row. security definer; trigger-only.';

revoke execute on function public.spending_derive_reimbursement() from public;
revoke execute on function public.spending_derive_reimbursement() from anon, authenticated;

create trigger spending_derive_reimbursement
  before insert on public.spending
  for each row execute function public.spending_derive_reimbursement();

------------------------------------------------------------------------------
-- 3) Update: settlement is not an edit, and a settled row is history.
------------------------------------------------------------------------------
-- Pattern: enforce_payment_update (20260903120000). RLS decides WHO may update
-- a spending row (القايد); this decides WHAT may change.
--
-- Order matters:
--   a) The one write that may move reimbursement after insert is
--      settle_out_of_pocket(), which marks its own UPDATE with a transaction-
--      local setting (the diwaniya.promoting pattern from 20260620144830). It
--      has already checked everything, so it passes straight through.
--   b) payer_id → NULL on a pocket row, while that member's profile is already
--      gone, is the FK's ON DELETE SET NULL: somebody is removing the member the
--      fund owes, was paid back, or who gave it as a gift. (The RI action runs
--      after the profile row is deleted, in the same transaction, so the row is
--      no longer visible here — that is what tells the cascade apart from an
--      edit.) Raised as foreign_key_violation so remove-member reports
--      `member_has_activity`, exactly as it does for every other FK that keeps
--      a member's history in place. It comes before (c) so a settled row's
--      cascade also reports 23503, not the lock message.
--      القايد clearing the payer of a pocket row by hand is a different mistake
--      with a different answer — «who paid?» — raised by (e) as check_violation
--      (23514), never as 23503.
--   c) A settled row (repaid OR gift) has amount / paid_from / payer_id frozen.
--      Gift is final too: without this, switching paid_from pocket → fund → pocket
--      would re-derive a gift back to `owed`, and a debt the payer let go would
--      come back to life.
--   d) An electricity bill (a row an electricity_readings row owns) is always
--      paid from the fund. electricity_sync_spending rewrites its amount on every
--      reading save, and a pocket + repaid bill would then either freeze the
--      reading (the lock in (c) refuses the rewrite) or be deleted under a
--      repayment (a baseline reset deletes the row). Only UPDATE needs this: a
--      new row cannot be referenced by a reading until after it exists, and the
--      electricity trigger inserts with the 'fund' default.
--   e) Otherwise reimbursement is re-derived from paid_from when القايد switches
--      it (fund ↔ pocket) and must be left alone when he does not.
create function public.enforce_spending_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- a) settle_out_of_pocket() — the single settlement writer.
  if current_setting('diwaniya.settling', true) = 'on' then
    return new;
  end if;

  -- b) The member this row names is being deleted (FK ON DELETE SET NULL).
  if old.paid_from = 'pocket'
     and old.payer_id is not null
     and new.payer_id is null
     and not exists (select 1 from public.profiles p where p.id = old.payer_id) then
    raise exception 'This member paid a صرف out of pocket — that record keeps him.'
      using errcode = 'foreign_key_violation';
  end if;

  -- c) Settled: repaid (the money moved) or gift (he let it go) — history.
  if old.reimbursement in ('repaid', 'gift')
     and (
       new.amount is distinct from old.amount
       or new.paid_from is distinct from old.paid_from
       or new.payer_id is distinct from old.payer_id
     ) then
    if old.reimbursement = 'repaid' then
      raise exception 'Settled: the fund already paid this back — its amount, payer and source are locked.';
    end if;
    raise exception 'Settled: the payer let this go as a gift — its amount, payer and source are locked.';
  end if;

  -- d) Electricity bills come from the fund, always.
  if new.paid_from = 'pocket'
     and old.paid_from is distinct from 'pocket'
     and exists (
       select 1 from public.electricity_readings r where r.spending_id = new.id
     ) then
    raise exception 'An electricity bill is paid from the fund — change it from the meter reading, not as out of pocket.'
      using errcode = 'check_violation';
  end if;

  -- e) Settlement columns are not edited, they are derived or settled.
  if new.paid_from is distinct from old.paid_from then
    if new.paid_from = 'pocket' then
      if new.payer_id is null then
        raise exception 'Out of pocket needs the member who paid (payer_id).'
          using errcode = 'check_violation';
      end if;
      new.reimbursement := 'owed';
    else
      new.reimbursement := null;
    end if;
    new.settled_at := null;
    new.settled_by := null;
  elsif new.reimbursement is distinct from old.reimbursement
     or new.settled_at is distinct from old.settled_at
     or new.settled_by is distinct from old.settled_by then
    raise exception 'Settle an out-of-pocket صرف with settle_out_of_pocket(), not an edit.';
  elsif new.paid_from = 'pocket' and new.payer_id is null then
    raise exception 'Out of pocket needs the member who paid (payer_id).'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function public.enforce_spending_update() is 'BEFORE UPDATE on spending: lets settle_out_of_pocket() through (transaction-local diwaniya.settling marker); refuses the FK SET NULL of a pocket row''s payer as 23503 (member removal — detected by the payer''s profile being gone) while a hand-cleared payer is 23514; freezes amount/paid_from/payer_id once settled (repaid or gift); refuses pocket on an electricity-owned row (23514); re-derives reimbursement when paid_from changes and refuses any other change to reimbursement/settled_at/settled_by. security definer; trigger-only.';

revoke execute on function public.enforce_spending_update() from public;
revoke execute on function public.enforce_spending_update() from anon, authenticated;

create trigger spending_enforce_update
  before update on public.spending
  for each row execute function public.enforce_spending_update();

-- A repaid صرف is not deleted: the fund handed that member real money, and
-- deleting the row would quietly put it back in the balance — the repayment
-- cancelled with no trail. (An owed row may still go: nothing moved. A gift may
-- go: it never touched the fund. A fund row may go — including the electricity
-- baseline-reset path, which only ever sees fund rows, per (d) above.)
-- foreign_key_violation, like the other "this row keeps history" refusals, so
-- anything that deletes on a member's behalf reads it as `member_has_activity`.
create function public.spending_refuse_repaid_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.reimbursement = 'repaid' then
    raise exception 'The fund already paid this back — a repaid صرف stays in the books.'
      using errcode = 'foreign_key_violation';
  end if;
  return old;
end;
$$;

comment on function public.spending_refuse_repaid_delete() is 'BEFORE DELETE on spending: refuses deleting a repaid out-of-pocket row (23503) — its repayment really left the fund. Owed, gift and fund rows delete normally. security definer; trigger-only.';

revoke execute on function public.spending_refuse_repaid_delete() from public;
revoke execute on function public.spending_refuse_repaid_delete() from anon, authenticated;

create trigger spending_refuse_repaid_delete
  before delete on public.spending
  for each row execute function public.spending_refuse_repaid_delete();

-- The electricity baseline reset, fixed while verifying it. When a reading
-- becomes a baseline (the reading before it was deleted, or its month moved to
-- the front), electricity_sync_spending (20260902092000) deleted its صرف row
-- from inside the reading's own BEFORE UPDATE. That delete fires the FK's ON
-- DELETE SET NULL back onto the very reading being updated, and Postgres refuses
-- it: «tuple to be updated was already modified by an operation triggered by the
-- current command». So deleting the first reading, or moving a month to the
-- front, has always failed. The BEFORE trigger now only unlinks the row
-- (new.spending_id := NULL), and an AFTER UPDATE trigger deletes the صرف once
-- the reading no longer points at it — by then the FK has nothing to set null.
-- The rest of electricity_sync_spending is unchanged.
create or replace function public.electricity_sync_spending()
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
    -- about money that no longer follows from the meter: unlink it here, and
    -- electricity_drop_unlinked_spending deletes it AFTER the row is written.
    new.spending_id := null;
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

comment on function public.electricity_sync_spending() is 'BEFORE INSERT/UPDATE on electricity_readings (runs after electricity_compute by name order): upserts the صرف row for this month and stores its id on the reading. A baseline (amount IS NULL) writes no spending row and UNLINKS one it previously owned — electricity_drop_unlinked_spending deletes it after the write (deleting it here re-entered this row through the FK and failed). Keyed on spending_id so editing a reading twice never leaves two صرف rows. security definer (spending is admin-only by RLS); trigger-only.';

create function public.electricity_drop_unlinked_spending()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.spending_id is not null and new.spending_id is null then
    delete from public.spending where id = old.spending_id;
  end if;
  return null;
end;
$$;

comment on function public.electricity_drop_unlinked_spending() is 'AFTER UPDATE on electricity_readings: deletes the صرف row a reading stopped owning when it became a baseline (electricity_sync_spending unlinks it). An FK SET NULL from deleting that صرف directly also lands here, and finds it already gone. security definer; trigger-only.';

revoke execute on function public.electricity_drop_unlinked_spending() from public;
revoke execute on function public.electricity_drop_unlinked_spending() from anon, authenticated;

create trigger electricity_drop_unlinked_spending
  after update on public.electricity_readings
  for each row execute function public.electricity_drop_unlinked_spending();

------------------------------------------------------------------------------
-- 4) spending grants: column-scoped, so the settlement columns are unreachable.
------------------------------------------------------------------------------
-- Before: `grant insert, update, delete on public.spending` — table-wide, which
-- would hand every new column to the client the moment it exists. RLS still
-- gates rows (القايد only); these gate columns. created_by is not granted: it is
-- the auth.uid() default, and no client path sends it (logSpending omits it,
-- security-definer writers like electricity_sync_spending are not bound by
-- grants). DELETE stays table-wide — a delete has no columns.
revoke insert, update on public.spending from authenticated;
grant insert (title, amount, category, payer_id, spent_on, note, paid_from)
  on public.spending to authenticated;
grant update (title, amount, category, payer_id, spent_on, note, paid_from)
  on public.spending to authenticated;

------------------------------------------------------------------------------
-- 5) notifications: spending_repaid.
------------------------------------------------------------------------------
-- The payer, only: he is the one whose money came back. Nobody else needs a
-- push about it — the balance screen shows the repayment to everyone.
alter table public.notifications
  drop constraint notifications_type_check;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'payment_due', 'vote_created', 'vote_closing', 'event_tomorrow',
    'request_approved', 'rotation_drawn', 'chore_assigned', 'generic',
    'instant_vote_created', 'request_created', 'request_rejected',
    'month_opened', 'payment_confirmed', 'event_created',
    'payment_claim_pending', 'chore_overdue',
    'vote_closed', 'instant_vote_result', 'request_promoted', 'month_closed',
    'event_updated', 'spending_added', 'member_joined', 'admin_granted',
    'request_reopened',
    'planned_due', 'planned_overdue',
    -- The fund paid a member back for a صرف he covered out of pocket.
    'spending_repaid'
  ));

comment on column public.notifications.type is 'Closed set of 28, mirrored 1:1 by the client''s notificationTypeSchema and its exhaustive TYPE_ICON Record. Adding a value here without adding its icon is a client typecheck failure, which is the point of the constraint.';

------------------------------------------------------------------------------
-- 6) settle_out_of_pocket — the one way a pocket debt ends.
------------------------------------------------------------------------------
-- SECURITY DEFINER because the payer — an ordinary member — may call it for
-- `gift`, and a member has no UPDATE on spending at all. That makes this
-- function the boundary, so every rule is checked here, explicitly:
--   * a caller at all (auth.uid() not null);
--   * an outcome we know;
--   * the row exists, is a pocket row, and is still `owed` — checked AFTER
--     locking it FOR UPDATE, so two taps (القايد's «رجعناها» and the payer's
--     «عليّ» at the same moment) cannot both settle it: the second waits, then
--     sees it settled and raises;
--   * repaid → القايد only; gift → القايد or the payer himself.
-- No undo: a settlement is a money event, and a mistaken one is corrected by an
-- adjustment, which leaves a trail, rather than by silently rewriting the row.
create function public.settle_out_of_pocket(p_spending_id uuid, p_outcome text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.spending%rowtype;
  v_now timestamptz := now();
begin
  if v_uid is null then
    raise exception 'Sign in first.';
  end if;

  if p_outcome is null or p_outcome not in ('repaid', 'gift') then
    raise exception 'The outcome is repaid or gift.';
  end if;

  select * into v_row
  from public.spending s
  where s.id = p_spending_id
  for update;

  if not found then
    raise exception 'That صرف does not exist.';
  end if;

  if v_row.paid_from <> 'pocket' then
    raise exception 'The fund paid for this one — nothing is owed.';
  end if;

  if v_row.reimbursement <> 'owed' then
    raise exception 'This one is already settled.';
  end if;

  if p_outcome = 'repaid' and not public.is_admin() then
    raise exception 'Only القايد pays members back from the fund.';
  end if;

  if p_outcome = 'gift'
     and not public.is_admin()
     and v_row.payer_id is distinct from v_uid then
    raise exception 'Only the member who paid (or القايد) can let it go.';
  end if;

  perform set_config('diwaniya.settling', 'on', true);
  update public.spending
  set reimbursement = p_outcome,
      settled_at = v_now,
      settled_by = v_uid
  where id = p_spending_id;
  perform set_config('diwaniya.settling', 'off', true);

  -- «رجعت لك فلوسك» — unless القايد is repaying himself.
  if p_outcome = 'repaid' and v_row.payer_id is distinct from v_uid then
    perform public.notify_members(
      targets      => array[v_row.payer_id],
      p_type       => 'spending_repaid',
      p_title      => 'رجعت لك فلوسك',
      p_body       => 'الصندوق رجّع لك ' || public.ar_bhd(v_row.amount)
                      || ' عن «' || v_row.title || '»',
      p_url        => '/money',
      p_ref_id     => v_row.id,
      -- A row is repaid at most once (owed → repaid is one-way), so this can
      -- only ever collide on a replay — which is exactly when it should.
      p_dedupe_key => 'spending_repaid:' || v_row.id::text || ':{member}'
    );
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'reimbursement', p_outcome,
    'settled_at', v_now,
    'settled_by', v_uid
  );
end;
$$;

comment on function public.settle_out_of_pocket(uuid, text) is 'The ONE writer of spending.reimbursement after insert: settles an owed out-of-pocket صرف as repaid (القايد only; the money leaves the fund now, and the payer is notified with spending_repaid) or gift (القايد or the payer himself; never touches the fund). Only from owed, under a FOR UPDATE row lock; stamps settled_at/settled_by. SECURITY DEFINER because the payer has no UPDATE on spending — every rule is checked inside. Returns {id, reimbursement, settled_at, settled_by}.';

revoke execute on function public.settle_out_of_pocket(uuid, text) from public;
revoke execute on function public.settle_out_of_pocket(uuid, text) from anon;
grant execute on function public.settle_out_of_pocket(uuid, text) to authenticated;

------------------------------------------------------------------------------
-- 7) fund_adjustments — money in or out that is not a قسط or a صرف.
------------------------------------------------------------------------------
-- A donation, a withdrawal, the cash that was in the box before the app. The
-- note is mandatory and non-blank: an adjustment nobody can explain is exactly
-- the thing a shared fund cannot have. `amount` is positive; the direction says
-- which way it went, so a sign can never be typed backwards.
create table public.fund_adjustments (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('in', 'out')),
  amount numeric(10, 3) not null check (amount > 0),
  note text not null check (btrim(note) <> '' and char_length(note) <= 500),
  -- Bahrain's today, not the server's UTC one: between 21:00 and 24:00 UTC the
  -- group is already on tomorrow.
  happened_on date not null default ((now() at time zone 'Asia/Bahrain')::date),
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now()
);

comment on table public.fund_adjustments is 'Manual money in/out of the صندوق that is neither a payment nor a صرف (donation, withdrawal, opening cash). Member-readable; القايد-written; note required. Counted by public.fund_balance() and listed by public.fund_movements.';
comment on column public.fund_adjustments.direction is 'in = money into the fund; out = money out of it. amount is always positive.';
comment on column public.fund_adjustments.happened_on is 'The day the money actually moved (may be earlier than created_at, never after today in Asia/Bahrain — fund_adjustments_guard_happened_on). fund_movements dates the adjustment here.';
comment on column public.fund_adjustments.created_by is 'Who recorded it. Forced to auth.uid() on insert (fund_adjustments_set_created_by) and frozen on update; not client-writable.';

create index fund_adjustments_happened_on_idx
  on public.fund_adjustments (happened_on desc);
create index fund_adjustments_created_by_idx
  on public.fund_adjustments (created_by);

-- created_by is who is logged in, never what the payload says. coalesce keeps a
-- JWT-less writer (one-off `supabase db query` SQL) able to name who it was for;
-- a client always has a uid, so for a client this is always auth.uid().
create function public.fund_adjustments_set_created_by()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by);
  else
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

comment on function public.fund_adjustments_set_created_by() is 'BEFORE INSERT/UPDATE on fund_adjustments: created_by is auth.uid() on insert (a JWT-less SQL writer may supply it) and never changes afterwards. security definer; trigger-only.';

revoke execute on function public.fund_adjustments_set_created_by() from public;
revoke execute on function public.fund_adjustments_set_created_by() from anon, authenticated;

create trigger fund_adjustments_set_created_by
  before insert or update on public.fund_adjustments
  for each row execute function public.fund_adjustments_set_created_by();

-- Money that «moved» on a day that has not come yet is a typo, and it would sit
-- in the balance before it happened. Not a CHECK: "today" is not immutable (a
-- CHECK is re-validated only on write and must not depend on the clock), and the
-- group's today is Bahrain's, not the server's UTC current_date. Checked on
-- insert, and on update only when the date itself changes, so correcting the
-- note of an old row never trips on it.
create function public.fund_adjustments_guard_happened_on()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.happened_on is distinct from old.happened_on)
     and new.happened_on > (now() at time zone 'Asia/Bahrain')::date then
    raise exception 'An adjustment cannot be dated after today (Bahrain).'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

comment on function public.fund_adjustments_guard_happened_on() is 'BEFORE INSERT/UPDATE on fund_adjustments: refuses a happened_on after today in Asia/Bahrain (23514). On update, only when happened_on changes. security definer; trigger-only.';

revoke execute on function public.fund_adjustments_guard_happened_on() from public;
revoke execute on function public.fund_adjustments_guard_happened_on() from anon, authenticated;

create trigger fund_adjustments_guard_happened_on
  before insert or update on public.fund_adjustments
  for each row execute function public.fund_adjustments_guard_happened_on();

alter table public.fund_adjustments enable row level security;

create policy "fund_adjustments_select_all_members"
  on public.fund_adjustments for select
  to authenticated
  using (true);

create policy "fund_adjustments_insert_admin"
  on public.fund_adjustments for insert
  to authenticated
  with check (public.is_admin());

create policy "fund_adjustments_update_admin"
  on public.fund_adjustments for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "fund_adjustments_delete_admin"
  on public.fund_adjustments for delete
  to authenticated
  using (public.is_admin());

revoke all on public.fund_adjustments from anon, authenticated;
grant select on public.fund_adjustments to authenticated;
grant insert (direction, amount, note, happened_on) on public.fund_adjustments to authenticated;
grant update (direction, amount, note, happened_on) on public.fund_adjustments to authenticated;
grant delete on public.fund_adjustments to authenticated;

------------------------------------------------------------------------------
-- 8) fund_balance() — the number.
------------------------------------------------------------------------------
-- total_in / total_out are the two sides of the balance, so the screen can show
-- «دخل … وطلع …» without a second query, and balance = total_in − total_out by
-- construction. SECURITY INVOKER: payments, spending and fund_adjustments are all
-- member-readable, so this reads nothing the caller could not.
create function public.fund_balance()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with
    paid as (
      select coalesce(sum(p.amount), 0) as total
      from public.payments p
      where p.status = 'paid'
    ),
    spent as (
      select
        coalesce(sum(s.amount) filter (
          where s.paid_from = 'fund'
             or (s.paid_from = 'pocket' and s.reimbursement = 'repaid')
        ), 0) as out_total,
        coalesce(sum(s.amount) filter (
          where s.paid_from = 'pocket' and s.reimbursement = 'owed'
        ), 0) as owed_total
      from public.spending s
    ),
    adjusted as (
      select
        coalesce(sum(a.amount) filter (where a.direction = 'in'), 0) as in_total,
        coalesce(sum(a.amount) filter (where a.direction = 'out'), 0) as out_total
      from public.fund_adjustments a
    )
  select jsonb_build_object(
    'balance',         (paid.total + adjusted.in_total) - (spent.out_total + adjusted.out_total),
    'owed_to_members', spent.owed_total,
    'total_in',        paid.total + adjusted.in_total,
    'total_out',       spent.out_total + adjusted.out_total
  )
  from paid, spent, adjusted;
$$;

comment on function public.fund_balance() is 'How much money the diwaniya holds, derived on every read (never stored): confirmed payments + adjustments in − fund-paid spending − repaid pocket spending − adjustments out. Also owed_to_members (pocket spending still owed) and the two sides total_in / total_out. May be negative. SECURITY INVOKER, stable. Returns {balance, owed_to_members, total_in, total_out}.';

revoke execute on function public.fund_balance() from public;
revoke execute on function public.fund_balance() from anon;
grant execute on function public.fund_balance() to authenticated;

------------------------------------------------------------------------------
-- 9) fund_movements — every movement behind the number, signed.
------------------------------------------------------------------------------
-- One row per thing that moved the balance, so Σ amount = fund_balance().balance
-- exactly. What is NOT here is as deliberate: an owed or gifted pocket صرف never
-- moved fund money (a repaid one moves it at settled_at, as a `repayment`), and
-- a claimed payment is not money yet.
--
--   kind            occurred_at                       amount   member_id    ref_id
--   payment         confirmed_at                      +        member_id    payments.id
--   spending        spent_on (Asia/Bahrain midnight)  −        payer_id     spending.id
--   repayment       settled_at                        −        payer_id     spending.id
--   adjustment_in   happened_on (Bahrain midnight)    +        created_by   fund_adjustments.id
--   adjustment_out  happened_on (Bahrain midnight)    −        created_by   fund_adjustments.id
--
-- Date-only sources become Bahrain midnight so a device in Bahrain groups them
-- under the right day and month. `label` is the line's text: the قسط's month
-- («قسط سبتمبر ٢٠٢٦»), the صرف's title, or the adjustment's note.
--
-- security_invoker so RLS on the three source tables applies to the caller
-- (views bypass RLS by default). ar_month_year/ar_digits are pure IMMUTABLE
-- formatting helpers; an invoker view calls them as the caller, so authenticated
-- needs EXECUTE on them — nothing about them is sensitive.
grant execute on function public.ar_month_year(date) to authenticated;
grant execute on function public.ar_digits(text) to authenticated;

create view public.fund_movements
with (security_invoker = true)
as
  select
    'payment'::text as kind,
    coalesce(p.confirmed_at, p.updated_at) as occurred_at,
    p.amount as amount,
    'قسط ' || public.ar_month_year(p.month) as label,
    p.member_id as member_id,
    p.id as ref_id
  from public.payments p
  where p.status = 'paid'

  union all

  select
    'spending'::text,
    (s.spent_on::timestamp at time zone 'Asia/Bahrain'),
    -s.amount,
    s.title,
    s.payer_id,
    s.id
  from public.spending s
  where s.paid_from = 'fund'

  union all

  select
    'repayment'::text,
    s.settled_at,
    -s.amount,
    s.title,
    s.payer_id,
    s.id
  from public.spending s
  where s.paid_from = 'pocket'
    and s.reimbursement = 'repaid'

  union all

  select
    case a.direction when 'in' then 'adjustment_in' else 'adjustment_out' end,
    (a.happened_on::timestamp at time zone 'Asia/Bahrain'),
    case a.direction when 'in' then a.amount else -a.amount end,
    a.note,
    a.created_by,
    a.id
  from public.fund_adjustments a;

comment on view public.fund_movements is 'Every movement of fund money, one row each, signed (+ in, − out): confirmed payments (at confirmed_at), fund-paid spending (at spent_on), repayments of pocket spending (at settled_at), and adjustments (at happened_on). Σ amount = fund_balance().balance. kind ∈ payment | spending | repayment | adjustment_in | adjustment_out; ref_id is the source row''s id. security_invoker — RLS of the source tables applies.';

revoke all on public.fund_movements from anon, authenticated;
grant select on public.fund_movements to authenticated;

------------------------------------------------------------------------------
-- 10) The "new صرف" notification names who actually paid.
------------------------------------------------------------------------------
-- on_spending_added (20260901074611) always credited created_by: "<creator>
-- صرف X". With out-of-pocket spending القايد logs it but a member paid — the
-- push said القايد spent money he never touched. Fund rows keep the old wording
-- word for word; pocket rows name the payer, say it came from his own pocket and
-- that the صندوق owes him. The recipient rule is unchanged (everyone except
-- created_by), so a payer who is not the logger is notified too.
create or replace function public.on_spending_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_body text;
begin
  if new.paid_from = 'pocket' then
    v_body := coalesce(
                (select c.display_name from public.profiles c where c.id = new.payer_id),
                'واحد من الربع'
              ) || ' دفع من جيبه ' || public.ar_bhd(new.amount) || ' على «' || new.title
              || '» — والصندوق مديون له';
  else
    v_body := coalesce(
                (select c.display_name from public.profiles c where c.id = new.created_by),
                'واحد من الربع'
              ) || ' صرف ' || public.ar_bhd(new.amount) || ' على «' || new.title || '»';
  end if;

  perform public.notify_all_except(
    actor    => new.created_by,
    p_type   => 'spending_added',
    p_title  => 'صرفة يديدة',
    p_body   => v_body,
    p_url    => '/spending',
    p_ref_id => new.id
  );

  return new;
end;
$$;

comment on function public.on_spending_added() is 'AFTER INSERT on spending (plan row 19): tell everyone except whoever recorded it (created_by) that a صرف happened. Fund rows: "<created_by> صرف X على «…»". Pocket rows name the PAYER instead — he paid from his own pocket and the صندوق owes him — and he is notified whenever he is not the one who logged it. The group chose per-purchase over a weekly digest. security definer; trigger-only.';

revoke execute on function public.on_spending_added() from public;
revoke execute on function public.on_spending_added() from anon, authenticated;

------------------------------------------------------------------------------
-- 11) Assert the grants landed (HANDOFF gotcha 1).
------------------------------------------------------------------------------
-- No anon/PUBLIC EXECUTE on the two RPCs, no client EXECUTE at all on the
-- trigger functions, and no client column grant on the settlement columns.
do $$
begin
  if exists (
    select 1
    from information_schema.role_routine_grants g
    where g.routine_schema = 'public'
      and g.privilege_type = 'EXECUTE'
      and (
        (g.routine_name in ('settle_out_of_pocket', 'fund_balance')
          and g.grantee in ('anon', 'PUBLIC'))
        or (g.routine_name in (
              'spending_derive_reimbursement',
              'enforce_spending_update',
              'spending_refuse_repaid_delete',
              'fund_adjustments_set_created_by',
              'fund_adjustments_guard_happened_on',
              'electricity_drop_unlinked_spending',
              'on_spending_added'
            )
          and g.grantee in ('anon', 'authenticated', 'PUBLIC'))
      )
  ) then
    raise exception 'fund_balance: anon/PUBLIC (or a client role on a trigger function) still holds EXECUTE';
  end if;

  if exists (
    select 1
    from information_schema.column_privileges c
    where c.table_schema = 'public'
      and c.table_name = 'spending'
      and c.column_name in ('reimbursement', 'settled_at', 'settled_by', 'created_by')
      and c.grantee in ('anon', 'authenticated', 'PUBLIC')
      and c.privilege_type in ('INSERT', 'UPDATE')
  ) then
    raise exception 'fund_balance: a client role can still write spending settlement columns';
  end if;

  if exists (
    select 1
    from information_schema.table_privileges t
    where t.table_schema = 'public'
      and t.table_name in ('fund_adjustments', 'fund_movements')
      and t.grantee in ('anon', 'PUBLIC')
  ) then
    raise exception 'fund_balance: anon/PUBLIC holds a privilege on fund_adjustments or fund_movements';
  end if;
end;
$$;
