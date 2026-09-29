# Fund balance plan — how much money the diwaniya actually has

Status: **in progress** on `feat/fund-balance`.

The app shows each month's target, what was collected against it, and spending against the
month's budget — but nowhere says how much money the group holds. Nothing carries over between
months, and the budget screen's "remaining" is target − spend, not cash. This adds one derived
number, **the total in the fund**, the fund's debts to members who paid out of pocket, and a
history of every movement behind the number.

## 1. What the group decided

| Question                                     | Answer                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| Money before the app (before Sep 2026)?      | **Start from zero.** Corrections go through manual adjustments.               |
| Does spending always come from the fund?     | **No — sometimes out of pocket.**                                             |
| Out-of-pocket: paid back?                    | **Sometimes repaid, sometimes a gift.**                                       |
| Other money in/out (donations, withdrawals)? | **Yes — manual adjustments**, admin-only, note required, visible to everyone. |
| Where is it shown?                           | **Home line + a full money screen** (`/money`), also listed in the More hub.  |

## 2. The number

**Derived, never stored.** A stored running balance can drift from the rows it summarises; a
derived one cannot, and editing/deleting any entry corrects it. For a 10-member group the read
cost is irrelevant.

```
balance =   sum(payments.amount where status = 'paid')
          + sum(fund_adjustments.amount where direction = 'in')
          − sum(spending.amount where paid_from = 'fund')
          − sum(spending.amount where paid_from = 'pocket' and reimbursement = 'repaid')
          − sum(fund_adjustments.amount where direction = 'out')

owed_to_members = sum(spending.amount where paid_from = 'pocket' and reimbursement = 'owed')
```

- A payment counts when **confirmed** (`paid`); claimed/unpaid never count, arrears included.
  Un-confirming removes it again.
- A gift never touches the fund.
- The balance may go negative (rendered in the danger tone).
- Production today: 365.000 in, 276.500 spent (both entries → `fund`) → **88.500**.

## 3. Database — one migration

### `spending` columns

- `paid_from text not null default 'fund' check (paid_from in ('fund','pocket'))` — the default
  keeps the existing rows, electricity bills (`20260902092000`) and planned-purchase rows
  meaning "from the fund".
- `reimbursement text null check (reimbursement in ('owed','repaid','gift'))`, with a check
  constraint: `paid_from = 'fund'` ⇔ `reimbursement is null`; `paid_from = 'pocket'` requires
  `payer_id is not null` and a non-null reimbursement (new pocket rows start `owed`).
- `settled_at timestamptz null`, `settled_by uuid null references profiles` — stamped
  server-side when leaving `owed`.
- Spending writes are **admin-only** already (`20260620212415`); the admin picks the payer and
  the paid-from when logging. The reimbursement/settled columns are **not client-writable**
  (column grants), except insert of `paid_from` + the initial `owed`, which a BEFORE trigger
  normalises (pocket → `owed`, fund → null) so the client can't insert a pre-settled row.
- **Settled rows are final.** Once `repaid` **or** `gift`, `amount` / `paid_from` / `payer_id`
  are locked (trigger `enforce_spending_update`) — a repaid row is money that moved, and a gift
  must not be revived to `owed` by switching `paid_from` pocket → fund → pocket. The edit sheet
  disables those fields for both, with a note.
- **Repaid rows are undeletable** (BEFORE DELETE trigger, `23503` like the other
  "this row keeps history" refusals) — deleting one would cancel a real repayment. Owed, gift
  and fund rows delete normally.
- **Electricity bills are fund-only** and **not edited from the spending sheet.** A row that an
  `electricity_readings` row owns (`spending_id`) refuses `paid_from = 'pocket'` (`23514`) — its
  amount is recomputed from the meter, and a pocket + repaid bill would freeze the reading or be
  deleted under a repayment. In the spending log, القايد tapping such a row goes to
  `/electricity` with a one-line hint (the log embeds the reverse FK to know which rows).
- Clearing `payer_id` on a pocket row: when the member's profile is being deleted (FK
  `on delete set null`) it raises `23503` so remove-member reports `member_has_activity`; a
  direct edit raises «out of pocket needs the member who paid» as `23514`. The trigger tells them
  apart by the payer's profile no longer existing.
- While verifying the electricity baseline reset, it turned out a reading that becomes a
  baseline could not delete its صرف from inside its own BEFORE trigger (the FK set-null re-entered
  the same row). The migration now unlinks it there and deletes it in an AFTER UPDATE trigger.
- The "new صرف" push (`on_spending_added`) credited `created_by` even when a member paid out
  of pocket. Fund rows keep the old wording; pocket rows now name the **payer**, say he paid from
  his own pocket and the fund owes him. Recipients unchanged (everyone but the logger, so a payer
  who didn't log it is notified).

### `settle_out_of_pocket(p_spending_id uuid, p_outcome text) returns jsonb`

- The ONE writer of `reimbursement` after insert. `p_outcome in ('repaid','gift')`.
- `repaid`: admin only. `gift`: the admin **or the payer** (`auth.uid() = payer_id`) — this is
  why it is SECURITY DEFINER (a member has no UPDATE on spending), with `set search_path = ''`
  and every rule checked explicitly inside. Only from `owed`; locks the row `for update`.
- Revoke EXECUTE from `public`, `anon` by name; grant to `authenticated`.
- `repaid` notifies the payer (existing `notify_members` helper; add the new notification type
  to the DB enum/check and the client's type enum + icon map, as prior notification migrations
  did).

### `fund_adjustments`

- `id, direction ('in'|'out'), amount numeric(10,3) > 0, note text not null (non-blank),
happened_on date default Bahrain today, created_by uuid default auth.uid(), created_at`.
- **Adjustment dates are never in the future:** `happened_on <= (now() at time zone
'Asia/Bahrain')::date`, enforced by a trigger (not a CHECK — "today" is not immutable, and
  the server's `current_date` is UTC). The form's default and `max` use Bahrain's today too
  (`todayInBahrain()`), and Zod refuses a later day.
- RLS: select for all authenticated members; insert/update/delete `is_admin()` only;
  `created_by` forced to `auth.uid()` by trigger.

### Reads

- `fund_balance() returns jsonb` `{balance, owed_to_members, total_in, total_out}` — SECURITY
  INVOKER (every source table is member-readable), stable.
- `fund_movements` view, `security_invoker = true`: one row per movement —
  `kind ('payment'|'spending'|'repayment'|'adjustment_in'|'adjustment_out'), occurred_at, amount
(signed), label, member_id, ref_id`. Payments use `confirmed_at`; spending uses `spent_on`;
  repayments use `settled_at`; adjustments use `happened_on`. Indexes as the queries need.

Then regenerate types (global `supabase` CLI — `pnpm db:types` is broken locally, see
`docs/close-month-early-plan.md`) and mirror everything in Zod.

## 4. Client

- **`src/features/fund-balance/`** (own async chunk): `queries.ts` (`fetchFundBalance`,
  `fetchFundMovements`, `fetchOwedToMembers`, `settleOutOfPocket`, `addAdjustment`,
  `deleteAdjustment`), `schema.ts`, components.
- **Home:** one line under the fund card — total in the fund, plus what the fund owes members
  when non-zero — tapping through to `/money`. Its own silent Section; never holds up Home.
- **`/money` route** (lazy): hero with the total; **Fund owes** list (admin: _Paid back_ /
  _Mark as gift_; the payer: _It's on me_; others read-only); **History** grouped by month;
  admin **Adjust** button → bottom sheet (in/out, amount, required note, date).
- **More hub:** a _Money_ entry → `/money`.
- **Log spending sheet** (admin): _Paid from: fund / own pocket_. Spending list rows for pocket
  entries show a status badge (owed / paid back / gift). A new log defaults the payer to the
  admin; editing never re-fills a row that has no payer.
- Settling on `/money` that fails (e.g. the payer gifted it meanwhile → "already settled")
  refreshes the owed list and the balance so the stale row disappears, with a friendly toast.
- All via `lib/data` resources; mutations use `patch`/`remove`, and `refresh()` the balance
  (server-derived). Design-system tokens and existing components only; new screen composes
  them. Bahraini-dialect copy in the UI.

## 5. Out of scope

An opening balance (use an adjustment), splitting one purchase between the fund and a pocket,
partial repayments, notifications beyond "you've been paid back".

## 6. Verification

Local SQL (rolled-back transactions, admin and member JWTs): the balance formula across every
movement kind; un-confirming a payment lowers it; gift vs repaid; a member can't adjust, can't
mark repaid, can gift only their own; client can't insert a pre-settled row or edit a settled
(repaid or gift) entry's amount/payer/source; a repaid row can't be deleted (23503), owed/gift
rows can; an electricity-owned row can't go pocket; the baseline reset still drops its fund row;
a hand-cleared payer is 23514 while member removal is 23503; an adjustment dated after Bahrain's
today is refused; grants (no `anon`/`PUBLIC` EXECUTE). Browser pass at 390×844 as admin and
member. `pnpm typecheck`, `pnpm lint`, `pnpm build`, prettier.
