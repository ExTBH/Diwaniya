# Planned spending — المخطط له, and the bills that come back every month

Status: **implemented** in `20260902091000_recurring_planned_spending` + the مخطط tab. Companion
to `docs/electricity-plan.md`; the two share a category list but not a table. §0 is the record of
what was broken and is the most useful part to read first.

---

## 0. What is wrong with المخطط له right now

`planned_spending` was written as one thing: the landing place for a طلب that crossed its approval
threshold. It does that correctly and nothing else, and five gaps follow from that narrow origin.
Four are visible in `src/routes/_app/spending.tsx`; the fifth is a security detail that only
matters once the table grows columns.

| #   | Gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Where it shows                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1   | **No date of any kind.** The list is `order('created_at', desc)`. Rent due tomorrow sorts below a coffee machine somebody proposed this morning.                                                                                                                                                                                                                                                                                                                                            | `queries.ts` → `fetchPlannedSpending` |
| 2   | **No way to add an item from the app.** RLS has `planned_spending_insert_admin`, but no screen calls it. The empty state — «أول ما يتوافق على طلب، بيطلع هني» — is an accurate description of the only way a row can appear.                                                                                                                                                                                                                                                                | `spending.tsx` PlannedTab             |
| 3   | **No category.** `MarkPurchasedSheet` hardcodes `setCategory('other')` on every open, so a recurring bill is logged as غير ذلك unless whoever taps اشتريته remembers to change it.                                                                                                                                                                                                                                                                                                          | `MarkPurchasedSheet.tsx`              |
| 4   | **No recurrence and no reminder.** Rent is the same row, retyped monthly, by a person who has to remember unaided.                                                                                                                                                                                                                                                                                                                                                                          | —                                     |
| 5   | **`enforce_planned_update()` whitelists by enumeration.** It rejects a non-admin who changes `title`, `est_cost` or `source_request_id` — so any column added to the table is, by default, absent from that list. Defence in depth rather than a live hole: `20260620212415` dropped `planned_spending_update_member`, so RLS already denies a non-admin UPDATE outright. The enumeration still has to be kept correct: it is the documented contract, and that member policy existed once. | `20260620144830`                      |

Gap 5 is the reason this is a schema plan and not a screen plan. Every column below has to be added
to that trigger in the same migration, or the trigger stops describing what it claims to describe.

---

## 1. The shape of the fix

Two tables, not one, and the split matters:

```
recurring_spending          the DEFINITION      «إيجار الديوانية، ٢٠٠ د.ب، كل شهر يوم ١»
        │                   admin-written, edited rarely
        │  generator (pg_cron, daily)
        ▼
planned_spending            the OBLIGATION      «إيجار الديوانية — تستحق ١ أكتوبر»
        │                   one row per occurrence, carries a due_date
        │  اشتريته
        ▼
spending                    the MONEY           the books move here, and only here
```

This is the same definition → occurrence shape as `chores` → `chore_occurrences`, deliberately, so
there is one recurrence idiom in the codebase rather than two. The generator differs in one
important way — see §4.

The alternative, a `recurring` flag on `planned_spending` that re-arms itself when purchased, was
rejected: it makes a single row mean both «هذا الشهر» and «كل شهر», so paying September's rent
either erases September or silently mutates the definition, and there is nowhere to record that
August was skipped.

---

## 2. Schema

### 2.1 `public.planned_spending` — new columns

| column                | type                                                   | notes                                                                                                            |
| --------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `due_date`            | `date` **nullable**                                    | Nullable on purpose: a طلب-promoted item genuinely has no due date. NULL means «متى ما صار», not «مستحقة اليوم». |
| `category`            | `text not null default 'other'`                        | Free text like `spending.category`, enum-checked on input only. Seeds `MarkPurchasedSheet` (gap 3).              |
| `source_recurring_id` | `uuid` → `recurring_spending(id)` `on delete set null` | Which definition produced this occurrence. NULL for hand-added and طلب-promoted items.                           |

Plus:

```sql
-- Idempotent generation: one occurrence per definition per due date, forever.
create unique index planned_spending_recurring_due_uniq
  on public.planned_spending (source_recurring_id, due_date)
  where source_recurring_id is not null;

-- Serves both the sorted list and the daily reminder sweep.
create index planned_spending_open_due_idx
  on public.planned_spending (due_date)
  where status = 'planned';
```

**`status` does not gain an `overdue` value.** Overdue is derived — `status = 'planned' and
due_date < today` — because a stored third state needs a cron to maintain it and is wrong between
midnight and whenever that cron runs. The same call was already made for chores.

**Grants change from blanket to column-scoped.** Today the table has
`grant insert, update, delete on public.planned_spending to authenticated`. That becomes:

```sql
grant insert (title, est_cost, category, due_date, source_request_id) on public.planned_spending to authenticated;
grant update (title, est_cost, category, due_date, status, purchased_spending_id) on public.planned_spending to authenticated;
```

`source_recurring_id` appears in **neither** — only the security-definer generator writes it, so a
client can never forge a row that claims to be a generated occurrence and collide with the unique
index above.

### 2.2 `enforce_planned_update()` — the load-bearing edit

Recreated with the new columns in the non-admin rejection list:

```sql
if new.title              is distinct from old.title
   or new.est_cost        is distinct from old.est_cost
   or new.category        is distinct from old.category        -- new
   or new.due_date        is distinct from old.due_date        -- new
   or new.source_request_id   is distinct from old.source_request_id
   or new.source_recurring_id is distinct from old.source_recurring_id  -- new
then
  raise exception 'Only القايد can edit a planned item; you may only mark it purchased.';
end if;
```

Without these three lines the trigger claims to constrain a non-admin and does not. Today RLS denies
that UPDATE before the trigger is ever consulted — verified, the UPDATE plan carries
`Filter: is_admin()` — so this is belt to an existing brace. The brace was removed once already,
which is why the belt is written.

### 2.3 `public.recurring_spending` — the definition

| column                      | type                                                   | notes                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                        | `uuid` pk                                              |                                                                                                                                                           |
| `title`                     | `text not null`                                        | «إيجار الديوانية»                                                                                                                                         |
| `amount`                    | `numeric(10,3) not null check (amount >= 0)`           | Expected amount; copied into the occurrence's `est_cost`. The final figure is still confirmed at اشتريته, so a rent rise costs one edit, not a migration. |
| `category`                  | `text not null default 'other'`                        |                                                                                                                                                           |
| `frequency`                 | `text check (frequency in ('monthly','yearly'))`       |                                                                                                                                                           |
| `monthday`                  | `smallint check (monthday between 1 and 31)`           | Required for both frequencies. 29–31 clamp to the last day of shorter months, exactly as `chores.monthday` does.                                          |
| `month_of_year`             | `smallint check (between 1 and 12)`                    | Required for `yearly`, null otherwise.                                                                                                                    |
| `lead_days`                 | `smallint not null default 3 check (between 0 and 31)` | How early the occurrence appears and the nagging starts.                                                                                                  |
| `starts_on`                 | `date not null default current_date`                   | Nothing is generated before this — stops a new definition backfilling.                                                                                    |
| `ends_on`                   | `date` nullable                                        | A lease that ends. Nothing generated after it.                                                                                                            |
| `active`                    | `boolean not null default true`                        | Inactive stops generation, keeps history.                                                                                                                 |
| `created_by`                | `uuid default auth.uid()` → `profiles(id)`             |                                                                                                                                                           |
| `created_at` / `updated_at` | `timestamptz`                                          |                                                                                                                                                           |

Table constraints mirror the chores pattern:

```sql
constraint recurring_needs_monthday   check (monthday is not null),
constraint recurring_yearly_needs_month
  check (frequency <> 'yearly' or month_of_year is not null),
constraint recurring_monthly_has_no_month
  check (frequency <> 'monthly' or month_of_year is null),
constraint recurring_range_sane
  check (ends_on is null or ends_on >= starts_on)
```

**`weekly` is deliberately absent.** Nothing this group pays is billed weekly, and the frequency
list is a CHECK constraint plus a client enum — adding it later is two lines in one migration. An
unused branch in the generator is a branch nobody has ever tested.

**RLS:** members read; القايد inserts/updates/deletes. `created_by` excluded from the UPDATE grant.

**Deleting a definition** sets `source_recurring_id` to NULL on its occurrences — history survives,
but a re-created definition would regenerate the same dates, since the unique index has nothing
left to conflict with. `active = false` is the intended off switch and the UI offers that, not
delete; delete is for a definition entered by mistake.

---

## 3. What the group has to decide

Two of these change the schema, so they are settled here rather than in the sheet.

| Question                                | Answer taken                                               | Why                                                                                                                                                                                                                                                  |
| --------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who gets the «الإيجار مستحق» push?      | **القايد only.**                                           | القايد is the only person who can act on it: `spending` inserts are admin-locked (`20260620212415`), and the اشتريته button is admin-gated. Nine people told about a bill they cannot pay is noise, and noise is what gets notifications turned off. |
| Who gets told when it goes **overdue**? | **القايد only, daily.**                                    | Same reasoning; the group finds out through `spending_added` when it is actually paid. If the group would rather see a late rent, it is a one-line change to `notify_all_except` in one function — worth knowing, not worth guessing.                |
| Is the amount fixed or per-occurrence?  | **Per-occurrence `est_cost`, seeded from the definition.** | A rent rise, or a month with a late fee, must not rewrite the definition or past occurrences.                                                                                                                                                        |

The first two are the one thing to confirm with the group before the migration is written.

---

## 4. The generator — `public.generate_planned_spending()`

Mirrors `generate_chore_occurrences()` in structure, security posture and cron guarding, and
differs in exactly one way that is the whole point:

> **Chores are today-only with no catch-up. Bills are not.** A missed sweep on a chore means
> yesterday's sweeping is simply not owed any more. A rent occurrence that failed to generate is
> still owed. So this generator is **windowed and self-healing**, not today-only.

For each active definition, it computes every due date in

```
[ greatest(starts_on, today - 31) , least(coalesce(ends_on, 'infinity'), today + lead_days) ]
```

and inserts an occurrence for each, `on conflict do nothing` against
`planned_spending_recurring_due_uniq`. A week of dead cron heals on the next run; a run twice in
one hour changes nothing. The 31-day back window is what stops a definition added today from
backfilling a year of rent it was never going to pay.

Each generated row: `title`, `est_cost = amount`, `category`, `due_date`, `source_recurring_id`,
`status = 'planned'`.

Everything else follows the house pattern exactly: `security definer`, `set search_path = ''`,
`revoke execute from public`, `grant execute to authenticated` with the real gate **inside** —
`public.is_admin() or auth.uid() is null` — so القايد can run it manually («ولّدها الحين») and the
cron context can run it, and an ordinary member gets an exception.

### Cron

The existing jobs run at 07:00 / 07:10 / 07:20 UTC (10:00 / 10:10 / 10:20 Bahrain). Generation must
land **before** the reminder sweep reads its output:

```
5 7 * * *   generate-planned-spending     ← new, 10:05 Bahrain
10 7 * * *  send-daily-reminders          ← existing, now reads generated occurrences
```

Wrapped in the same `to_regprocedure('cron.schedule(text,text,text)')` guard every other pg_cron
block in this repo uses, so a local `supabase db reset` without the extension still applies.

---

## 5. Reminders

Two new notification types. The nagging goes into **`send_daily_reminders()`** as a fourth block
rather than a new job — that function's header already argues for one job covering every
day-granular reminder, and this is one. It is recreated wholesale in the new migration.

| Type              | Fires                                                              | Body                                                |
| ----------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| `planned_due`     | `status='planned'`, `due_date` within `[today, today + lead_days]` | «إيجار الديوانية ٢٠٠٫٠٠٠ د.ب مستحق بعد ٣ أيام»      |
| `planned_overdue` | `status='planned'`, `due_date < today`                             | «إيجار الديوانية متأخر من ١ سبتمبر — بعده ما انصرف» |

Dedupe key carries the local day, exactly like row 14's `payment_due`:
`'planned_due:' || planned_id || ':{member}:' || today_local` — so a manual re-run today is silent
and tomorrow's run legitimately nags again.

Adding a type touches **four** places, and the CHECK constraint exists to make forgetting one a
build failure:

1. the `notifications_type_check` constraint — dropped and re-added with the **full** list (26 values),
2. `notificationTypeSchema` in `src/features/notifications/schema.ts`,
3. `TYPE_ICON` in `src/routes/_app/notifications.tsx` — an exhaustive `Record` over the union, so a
   missing entry is a typecheck error rather than a silent bell,
4. `design/design-system.json` → `iconography.map` — **first**, per the governance rule.

Icons: `planned_due` → lucide `calendar-clock`; `planned_overdue` → `calendar-x`.

Note the interaction that already exists and needs no code: اشتريته inserts a `spending` row, and
`spending_notify_added` fires `on_spending_added`, so the group hears «صرفة يديدة … إيجار
الديوانية» the moment the rent is actually paid — القايد excluded, since they are `created_by`.

---

## 6. UI

All inside the existing `/spending` route's **مخطط** tab — no new route, no new chunk.

**Sorting and sections.** The flat newest-first list becomes three groups:

1. **مستحق** — `due_date` non-null and within the lead window, or overdue. Sorted `due_date` ascending.
2. **المخطط** — no due date, or due later. Newest first, as today.
3. Purchased items keep their `تم الشراء` badge at the bottom.

**The row.** Subtitle gains the date next to the amount: «تستحق ٣ سبتمبر» — and when overdue, a
`danger` Badge «متأخرة» plus the date in the danger role. Dates and amounts through `lib/format`,
Arabic-Indic, never raw.

**Adding an item (القايد).** New `PlannedItemSheet` — title, amount, category, optional due date,
and a «يتكرر كل شهر» switch. With the switch off it inserts one `planned_spending` row; with it on
it inserts a `recurring_spending` definition instead and immediately runs the generator, so the
first occurrence appears without waiting for tomorrow's cron. This closes gap 2 — the first time
القايد can put anything on the plan from inside the app.

**Managing recurrences (القايد).** A `RecurringSheet` listing definitions with amount, schedule
(«كل شهر يوم ١»), an active Switch, edit and delete. Reached from a small admin-only link in the
مخطط tab header. Sheets rather than a route, to keep nav and bundle unchanged.

**`MarkPurchasedSheet`.** One-line fix with an outsized effect: seed `category` from
`props.planned.category` instead of `'other'`.

**Voice.** «ضيف مخطط»، «يتكرر كل شهر»، «تستحق ٣ سبتمبر»، «متأخرة من أول الشهر»، «ولّدها الحين».

---

## 7. Build order

1. **Migration + `pnpm db:types` + Zod.** New columns, `recurring_spending`, the
   `enforce_planned_update()` rewrite (§2.2), column-scoped grants, the generator, the two
   notification types, the `send_daily_reminders()` rewrite, cron. Then the Zod schemas 1:1.
   Testable alone with `supabase db reset` plus a definition and a few `select
public.generate_planned_spending();` calls — including the re-run-is-silent and the
   dead-for-a-week-heals cases.
2. **Design system first**, then the two notification icons and the client type mirrors (§5).
3. **مخطط tab**: due dates, grouping, overdue badge, category prefill in `MarkPurchasedSheet`.
4. **`PlannedItemSheet`** — one-off items and the recurring switch.
5. **`RecurringSheet`** — list, toggle, edit, and القايد's manual «ولّدها الحين».

Each is a PR. 1 is the only one that touches the database; 2 must precede 3–5 only for the icons.

---

## 8. Deliberately not in scope

- **Weekly recurrence** (§2.3) and **arbitrary intervals** («كل ٤٥ يوم»). Nothing here is billed
  that way.
- **Auto-marking a bill paid.** A generated occurrence never becomes a `spending` row on its own.
  Somebody must say اشتريته, because generating money movements from a schedule means the books
  claim a payment nobody made. Electricity is the deliberate exception, and only because a meter
  reading is a human act with evidence attached — see `docs/electricity-plan.md`.
- **Committed-spend on الميزانية.** A due rent is a known upcoming outflow and the budget screen
  could show it as مرصود. Real, and a separate change to `features/budget`.
- **Per-member split of a recurring bill.** It comes out of the fund, like everything else.
