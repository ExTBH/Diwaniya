# One-time chores — مهمة مرة وحدة

Status: **implemented** in `20260902090000_one_time_chores`. It closes a gap in
`20260704203922_chores`: every مهمة had to recur, so there was no way to say «رتّبوا الديوانية
قبل الجمعة» — once.

Shares one piece of reasoning with `docs/planned-spending-plan.md`: recurring things may skip a
missed day, one-off things may not. That difference is the whole design.

---

## 0. Why there is no such thing today

`chores.frequency` is `check (frequency in ('daily','weekly','monthly'))`, and
`generate_chore_occurrences()` matches a chore to today by its weekday/monthday. A task with a
single date has nowhere to put that date, so القايد's only options are to invent a monthly chore
and delete it afterwards, or to not use the app.

The obvious shortcut — let the client insert a `chore_occurrences` row directly — is closed on
purpose:

> `-- NO insert policy (and no INSERT grant): occurrences are created only by the`
> `-- security-definer generator. A client cannot forge turns for anyone.`

That is a good rule and this feature does not get to bend it. A one-time chore is therefore still
a chore **definition** that the generator turns into exactly one occurrence.

A separate `one_off_tasks` table was the other option and is worse: it duplicates the member pool,
the assignment, the done-toggle, the overdue nag and the history for a row that differs from a
chore in one field. `frequency = 'once'` reuses all of it.

---

## 1. Schema

Migration `supabase/migrations/<ts>_one_time_chores.sql`.

```sql
-- The inline CHECK is named chores_frequency_check; re-create it with 'once'.
alter table public.chores drop constraint chores_frequency_check;
alter table public.chores add constraint chores_frequency_check
  check (frequency in ('daily', 'weekly', 'monthly', 'once'));

alter table public.chores add column due_on date;

alter table public.chores add constraint chores_once_needs_due_on
  check (frequency <> 'once' or due_on is not null);
alter table public.chores add constraint chores_recurring_has_no_due_on
  check (frequency =  'once' or due_on is null);
```

Both halves matter. The first stops a dateless one-off; the second stops a stray date on a weekly
chore quietly implying something the generator ignores.

`due_on` joins the column-scoped grants (it is ordinary القايد-writable input, like `monthday`):

```sql
grant insert (title, description, frequency, weekday, monthday, due_on,
              assignment_mode, assignees_per_occurrence, active, created_by)
  on public.chores to authenticated;
grant update (title, description, frequency, weekday, monthday, due_on,
              assignment_mode, assignees_per_occurrence, active)
  on public.chores to authenticated;
```

**`due_on` may not be in the past at insert.** A CHECK cannot express this (`now()` is not
immutable), so it is a `before insert` trigger — `raise exception 'ما نقدر نسوي مهمة لأمس.'` —
with the date input's `min` as the UI half. This is what keeps `due_date = due_on` true in every
case and removes a whole family of "the task says today but the date says last week" bugs.

`active` becomes the spent flag for a one-off: the generator sets it `false` after producing the
one occurrence. No new column, and `active` already means exactly "the generator should skip
this".

---

## 2. The generator — three changes, one of them a bug in waiting

`public.generate_chore_occurrences()` is recreated. The due-chore selection gains a branch:

```sql
or (frequency = 'once' and due_on <= today)
```

`<=`, not `=`. If cron were dead on the due day, `=` would mean the task never appears at all —
and unlike a swept floor, an unperformed one-off is still owed. Same reasoning as the bills
generator in `docs/planned-spending-plan.md` §4.

### The idempotency check is wrong for `once` as written

Today the guard is:

```sql
continue when exists (
  select 1 from public.chore_occurrences o
  where o.chore_id = c.id and o.due_date = today
);
```

For a `once` chore generated on Tuesday, Wednesday's run compares against **Wednesday**, finds
nothing, and generates the task a second time with a new `due_date`. The unique constraint
`(chore_id, member_id, due_date)` does not catch it, because the date differs. So the guard splits:

```sql
if c.frequency = 'once' then
  continue when exists (select 1 from public.chore_occurrences o where o.chore_id = c.id);
else
  continue when exists (... and o.due_date = today);
end if;
```

"Any occurrence at all, ever" for a one-off. The `active = false` write below is then a second
lock on the same door, not the only one — a deactivation that failed to commit must not become a
duplicate task.

### Occurrences carry the real date, and the copy says so

Insert with `due_date = c.due_on` for `once` (not `today`), so a late generation is honestly
labelled late and the row-23 overdue nag has a date to reason about. The `chore_assigned` body
becomes conditional:

| frequency | body                                                    |
| --------- | ------------------------------------------------------- |
| recurring | «عليك «رتّب الديوانية» اليوم — لا تنساها» _(unchanged)_ |
| `once`    | «عليك «رتّب الديوانية» — ٥ سبتمبر»                      |

No new notification type: the assignment is the same event, and `notifications_type_check` stays
at 25 values.

### Then it retires itself

```sql
if c.frequency = 'once' then
  update public.chores set active = false where id = c.id;
end if;
```

`rotation_pointer` still advances for a rotation-mode one-off. That is meaningless rather than
wrong — the chore never fires again — and special-casing it would be code nobody can observe.

---

## 3. The UI half, which is not optional

`/chores` renders `fetchTodayOccurrences()`, which is `.eq('due_date', todayLocal())`. Under that
query a one-time chore is **invisible before its day and gone after it** — the two states a
to-do spends most of its life in. Shipping §2 alone would produce a task that flashes into
existence for 24 hours.

**The fix is scoped, deliberately.** The chores migration states a decision:

> `-- TODAY-ONLY, no catch-up: a missed day is simply skipped, matching the human`
> `-- reality of the majlis (yesterday's sweep doesn't pile up).`

That stands for recurring chores. Carrying every missed daily sweep forward is exactly the pile-up
it rejects. So carry-over is limited to `once`:

`fetchTodayOccurrences` → **`fetchOpenOccurrences`**, the union of

1. everything due today (as now), and
2. still-`pending` occurrences with `due_date < today` **whose chore is `frequency = 'once'`** —
   via an inner-joined embed, `chore:chores!inner(...)` filtered on `chore.frequency=eq.once`.

Two round trips merged client-side rather than one clever `or` across an embedded resource: the
PostgREST syntax for that is unreadable and this is a ten-row table.

Overdue rows render in the same list with a `danger` Badge «متأخرة» and their date, sorted above
today's.

### The rest of the client, most of which the compiler will demand

- `choreFrequencySchema` gains `'once'`. `choreScheduleLabel()` is a `switch` over that union with
  no `default`, so **it stops compiling until it is handled** — which is the intended design of
  that function. Label: «مرة وحدة · ٥ سبتمبر» through `lib/format` (Arabic-Indic).
- `choreSchema` gains `due_on: z.string().nullable()`; `choreInsertBaseSchema` gains
  `due_on: z.string().nullable().optional()`.
- `choreInsertSchema.superRefine` gains the mirror of both DB constraints: `once` requires
  `due_on`, and non-`once` must not carry one — the file already does exactly this for
  weekday/monthday, so it is a third case in an established pattern.
- `CreateChoreSheet`: a fourth segment «مرة وحدة» in `FREQUENCY_OPTIONS`, and a date input
  (`min = today`) shown in its branch beside the existing conditional weekday/monthday pickers.
  Because §2's immediate-visibility path is القايد-only anyway, `createChore` follows a successful
  insert of a `once` chore due **today** with `supabase.rpc('generate_chore_occurrences')` — the
  same call the manual "run now" already makes, already admin-gated inside the function, so no new
  surface. Without it the task would not appear until tomorrow morning, which for a task due today
  is the same as not working.
- `fetchChores` (the «كل المهام» definitions list) excludes spent one-offs —
  `frequency = 'once' and active = false`. A finished one-time task is not a chore definition any
  more; it lives in the occurrence feed and in `fetchChoreOccurrences` history. A deactivated
  _recurring_ chore still lists, as today.

---

## 4. What the overdue nag does with this

Row 23 of `send_daily_reminders()` fires on `due_date = today_local - 1`, keyed
`'chore_overdue:' || occurrence_id`, "one nudge per missed chore, ever". A one-time chore inherits
that for free and correctly: one nudge the morning after.

The gap this leaves is a one-off that stays undone for a week — it is nagged once and then only
sits in the carry-over list. That is a deliberate non-change: the group asked for exactly one
repeating reminder (row 14, the قسط), and turning row 23 into a daily nag would change behaviour
for every recurring chore too. The carry-over row is the standing reminder.

---

## 5. Build order

1. **Migration + `pnpm db:types` + Zod.** Constraint, column, grants, past-date trigger, the
   generator rewrite (§2), and the schema mirrors. Testable alone.
2. **`fetchOpenOccurrences`** + the overdue badge — a self-contained change that also makes step 3
   observable.
3. **`CreateChoreSheet`**: the «مرة وحدة» segment, the date input, the post-insert generator call,
   `choreScheduleLabel`, `fetchChores` filtering.

1 is the only migration. 2 before 3, so the first one-time chore created has somewhere to appear.

---

## 6. Tests worth writing, since all four are invisible from the screen

- Create a `once` chore due today → **one** occurrence, `active` flips false.
- Run the generator again the next day → still one occurrence (this is the §2 bug; without the
  split guard it silently becomes two).
- Create a `once` chore due in three days → nothing today; the occurrence appears on the day.
- Cron dead: `due_on` three days ago, never generated → generates now with `due_date = due_on`,
  and the carry-over query surfaces it as متأخرة.
- Insert `frequency='weekly', due_on='2026-09-05'` → rejected by `chores_recurring_has_no_due_on`.
- Insert `frequency='once'` with yesterday's date → rejected by the before-insert trigger.

---

## 7. Not in scope

- **A due _time_.** «قبل ٨ المغرب» would mean a timestamp, a timezone question and a sweep that
  runs more than daily. Chores are day-granular everywhere else in this feature.
- **Sub-tasks / checklists on one chore.** A different feature wearing this one's clothes.
- **Turning a one-off into a recurring chore after the fact.** القايد creates a new one; the
  history of the one-off stays attached to the one-off.
