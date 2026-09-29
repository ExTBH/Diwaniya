# Close the month early — سكّر الشهر

Status: **implemented, verified locally, not yet deployed** on `feat/close-month-early`
(stacked on `feat/guest-members`, PR #27 — this builds on the guest-aware
`set_month_composition`). Migration `20260929113035_close_month_early.sql` is not on
production yet, so it is still edited in place.

Today nothing can close a month: no RPC or UI writes `fund_months.status = 'closed'`, so the
`fund_months_notify_closed` trigger («سكّرنا الشهر») has never fired, and the admin card can
only ever compose the current CALENDAR month. This lets القايد close the open month — early if
he wants — and open the next one straight away.

## 1. What the group decided

| Question                                    | Answer                                                                           |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| Unpaid / claimed rows when closing?         | **Warn, القايد confirms.** Rows stay recorded as unpaid/claimed — nothing moves. |
| What month opens after an early close?      | **The next calendar month**, opened early. Month keys stay first-of-month dates. |
| Can a closed month's debt be settled later? | **Yes.** Members claim, القايد confirms, on closed months. Amounts stay frozen.  |

Approach: **close is its own act** (`close_month`), then the existing composition flow opens
the next month. `set_month_composition` stays the single writer of a month.

## 2. Database — one migration

- `fund_months.closed_at timestamptz null` — when it was closed (history shows early closes).
- `public.close_month(p_month date) returns jsonb` — admin-only (`is_admin()` check, raises
  otherwise), SECURITY INVOKER, locks the row `for update`, raises if the month doesn't exist or
  isn't `open`. Sets `status = 'closed', closed_at = now()`. Returns
  `{month, unpaid, claimed}` (row counts left outstanding). The existing status trigger sends
  «سكّرنا الشهر». `revoke execute … from public, anon` by name; `grant … to authenticated`.
- `fund_months_one_open` — `create unique index … on public.fund_months ((true)) where
status = 'open'`. **This is the real "one open month" enforcement.** The RPC's EXISTS check
  below only exists for the friendly error: under READ COMMITTED two concurrent opens of two
  different months both pass it, and القايد can write `fund_months` directly over PostgREST
  (insert, or an UPDATE flipping a closed month back to `open`), which never runs the RPC.
  Production had exactly one open month (2026-09-01) when checked, so the index builds.
- `set_month_composition` (create or replace, keeping the guest logic verbatim) — three new
  guards that apply **only when the call inserts a new month** (`v_status is null`):
  1. No other month may be `open` → «سكّر الشهر المفتوح أول» (friendly face of the index).
  2. `p_month` must be ≤ the first of next month in `Asia/Bahrain` time → no opening two ahead.
  3. `p_month` must be **after the latest closed month** → «That month is behind the last
     closed one — months only move forward.» Without it, closing October then opening a
     never-opened September would put a month back behind its successor.
- `enforce_payment_update` is unchanged: it already allows claim/confirm regardless of month
  status, and freezes amount/is_major for members; the composition RPC already refuses closed
  months for القايد.
- The daily `payment_due` sweep stays open-months-only: arrears are not nagged.

Then regenerate types, and the Zod mirror: `fundMonthSchema` gains `closed_at`, plus a
`closeMonthResultSchema`.

The RPCs raise in English; `monthErrorMessage()` in `features/fund/queries.ts` maps each
`raise exception` clause (another month open, too far ahead, behind the last closed, already
closed, never opened, month closed, admin-only, ضيف has no قسط) to a Bahraini line, with
«ما زبطت» as the fallback. Keep the two in step. `isMonthAlreadyClosedError()` picks out the
«already closed» case for the close sheet.

> **Local tooling gotcha:** `pnpm db:types` / `pnpm db:start` are broken locally — pnpm's
> `supabase` binary is killed on launch, and `db:types`' shell redirect then **truncates
> `types.gen.ts` to empty**. Use the global CLI (`/opt/homebrew/bin/supabase`) instead, and
> generate into a temp file before copying over: `supabase gen types typescript --local >
/tmp/types.ts && cp /tmp/types.ts src/lib/supabase/types.gen.ts`. `supabase db query` runs
> one statement per call; for multi-statement/transactional checks use
> `docker exec -i supabase_db_diwaniya psql -U postgres`.

## 3. Client

### Admin `MonthSection`

- Managed month = the latest **open** month if any; otherwise the later of (calendar month,
  month after the latest closed month). The «لسا مفتوح» straggler note goes — a straggler IS the
  managed month now, closable in place.
- Open month: «عدّل أقساط الشهر» (secondary) + «سكّر الشهر» (**primary**). The confirm is
  `ConfirmSheet` in its **`primary` tone**, not danger: closing is one-way but destroys
  nothing — unpaid/claimed rows stay collectable. The sheet lists who's still unpaid/claimed —
  «اللي ما دفع يبقى عليه ويقدر يسدّد بعدين». Confirm → `closeMonth()` → refresh → card shows
  «افتح شهر <next>» → existing `ComposeMonthSheet`.
- If the month was **already closed** from another phone, the close sheet closes itself, toasts
  that it was closed already (info, not an error), and asks the card to refresh so it moves on.
- **"Too early" state:** when the next month to open is beyond next calendar month (Bahrain) —
  only reachable by opening early AND closing early — the «افتح شهر …» button is **disabled**
  and the card says when it unlocks («تقدر تفتح … أول ما يدخل …»), instead of a button the
  server can only refuse.
- `ComposeMonthSheet` is mounted **keyed on the month** (a close gives the next month a fresh
  sheet) and re-seeds its draft whenever `open` flips true (`createComputed(on(() =>
props.open, …, { defer: true }))`). The earlier re-seed lived in the Sheet's
  `onOpenChange`, which Kobalte never calls for a parent-driven open — so October pre-filled
  with September's amounts and كبار marks.

### متأخرات (arrears) on `/payments`

- `fetchArrears()` in `features/payments/queries.ts`: payment rows with status `unpaid`/`claimed`
  in **closed** months, joined to profiles, oldest month first.
- A card that renders only when non-empty. Members see their own rows with the existing claim
  action; القايد sees everyone's and confirms. Reuses the existing payment mutations.
- The PaySheet opened from an arrears row names its month («ادفع قسط يونيو ٢٠٢٦») via its
  optional `month` prop; from the dues hero it stays «ادفع قسطك».

### Consistency

- Every كبير badge — profile, the members list, a member's page — keys off the current OPEN
  month via the shared `fetchOpenMonthMajors()` (payments/queries → `fetchCurrentFundMonth`),
  not the calendar month; **no badge while no month is open**. Each is a `createListResource`
  synced in its own silent `Section` (no skeleton, failure just omits the badge), so it never
  holds or re-suspends the page. Budget/spending stay calendar-keyed (spending is dated by
  when it happened).

## 4. Out of scope

Reopening a closed month; reminders for arrears; free-dated cycles.

## 5. Verification

Local `supabase start`: close blocks a second open month; the +1 guard; claim/confirm on a closed
month; the notification row. Then `pnpm lint`, `pnpm typecheck`, `pnpm build`, and a phone-width
browser pass.

Verified locally (rolled-back transactions as القايد, plus one real two-session race):

- Two concurrent sessions opening July and August after June closed: the second passes the
  EXISTS check (the first is uncommitted), then fails on `fund_months_one_open` at insert.
- Direct `insert … status 'open'` beside an open month, and direct `update … set status =
'open'` on a closed month while another is open: both fail on the index.
- Opening May after closing June raises «behind the last closed one»; opening Nov (+2) raises
  the +1 guard; opening Oct after closing June works.
