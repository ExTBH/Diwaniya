# Notifications plan — الديوانية

Status: **complete.** All **23 of 23** events are implemented and live, up from 3. The §6
questions have been answered by the group and the answers are folded into the rows below.

Every event is trigger- or cron-driven, targeted at the people it concerns, and deep-linked to
the exact row being talked about. Nothing in the app creates a notification from client code.

---

## 1. How it works

One mechanism, shared by all 23 rows: something writes a row into `public.notifications`, and
the `notifications_dispatch_push` AFTER INSERT trigger fans it out — pg_net → the `send-push`
Edge Function → Web Push. **The in-app row and the push are the same event.** There is no second
system.

Rows are written by exactly three kinds of thing, never by a client:

| Writer                          | Rows                                                           |
| ------------------------------- | -------------------------------------------------------------- |
| `AFTER INSERT/UPDATE` triggers  | 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 18, 19, 20, 21 |
| `send_vote_closing_reminders()` | 3 — its own `* * * * *` job, driven by each vote's deadline    |
| `send_daily_reminders()`        | 14, 17, 23 — one sweep at 10:10 Bahrain                        |
| `generate_chore_occurrences()`  | 22 — the chore generator, 10:00 Bahrain                        |

`notify_member()`, `notify_all()` and the column-scoped admin INSERT grant still exist and are
still called by nothing — D1 holding. `src/features/notifications/queries.ts` only ever reads.

### Cron timing

The group's ruling: **no quiet hours** for trigger-driven notifications (they fire when the thing
happens, 2am included, and that is the point of them), but **nothing scheduled may wake anybody
early**. Bahrain is UTC+3 with no DST, so 10:00 local is 07:00 UTC:

| Job                           | UTC          | Bahrain | What                       |
| ----------------------------- | ------------ | ------- | -------------------------- |
| `generate-chore-occurrences`  | `0 7 * * *`  | 10:00   | today's chores (row 22)    |
| `send-daily-reminders`        | `10 7 * * *` | 10:10   | rows 14, 17, 23            |
| `keepalive-daily`             | `20 7 * * *` | 10:20   | free-tier keepalive        |
| `send-vote-closing-reminders` | `* * * * *`  | —       | row 3 — **exempt** (below) |

Order matters between the first two: the generator creates today's occurrences and notifies
today's assignee, then the sweep reads _yesterday's_ still-pending ones for row 23.

**Why row 3 is exempt.** It is not a scheduled digest whose time is a free choice — it is driven
by each vote's own deadline, and its tight tiers exist precisely to fire in the last minutes
before a vote closes. Clamping it to 10:00 would mean a vote closing overnight reminds nobody:
the reminder would arrive after the thing it was reminding you about had already ended.

---

## 2. Decisions to make before writing code

These shape every row in the matrix, so settle them first.

**D1 — Triggers, not client calls.** ✅ holds, and the consequence has landed: `notify_member`
and `notify_all` are revoked from `authenticated`, with `admin_notify()` (admin-gated) as the one
manual door. Every event below is derivable from a row change, so it belongs in an
`AFTER INSERT/UPDATE` trigger, not a client `notify_member()` call. A client call
is skippable (offline, crash, a second client, an Edge Function doing the same write); a trigger
is not. Consequence: once the matrix is implemented, **revoke `notify_member` from
`authenticated`** — it currently lets any member forge a notification to anyone, which the
migration notes as a trusted-group trade-off. Triggers make that grant unnecessary.

**D2 — Deep links must name the row.** ✅ applied throughout P0; `vote_created`'s `/votes` link
was the bug in miniature — the member still had to find the vote — and now points at
`/votes/{id}`. Detail routes that exist today —
`/votes/$id`, `/instant-vote/$id`, `/events/$id`, `/members/$id`. Routes that **do not** exist,
so those rows link to the list: `/requests`, `/payments`, `/spending`, `/chores`. Worth adding
`/requests/$id` — the one where "which request?" actually matters — now exists, so rows 6, 7 and
9 name their row. The remaining list links (`/payments`, `/spending`, `/chores`, `/budget`) are
screens where the notification's subject IS the whole screen, so a detail route would add a tap
rather than remove one.

**D3 — Reminders need idempotency, which needs schema.** Anything scheduled (deadline soon,
payment due, event tomorrow) runs daily and must not re-notify every day. Add a `dedupe_key`
with a unique index; the cron inserts with `on conflict do nothing`. Every scheduled row uses it:
rows 3, 14, 17 and 23, plus the mutable-row triggers (7, 8, 9, 10, 11, 12, 13, 21).

**D4 — Constrain `type`.** It is free-text `text` today. A check constraint (or enum) makes the
UI's per-type icon/color mapping exhaustive instead of a silent fallback, and stops typos
creating an unrenderable row.

**D5 — Never notify the actor.** Every "all members" row means _all except whoever did it_
(`new.created_by` / `auth.uid()`); `notify_all_except()` is that helper. Note it governs
BROADCASTS only — the targeted outcomes (rows 7, 9, 12) go to their subject even when the
subject is the actor, and row 10 deliberately includes القايد, whose قسط is due like everyone
else's.

**D6 — Cron runs in UTC; Bahrain is UTC+3, no DST.** Chores already fire 03:30 UTC = 06:30
local. Schedule the reminder sweep at **04:00 UTC = 07:00 local** — one sweep for all
scheduled types, not a job per type.

**D7 — Volume.** 10 members, so an "all except actor" event is 9 rows and 9 pushes. Nothing here
needs batching or digests. If `spending_added` proves noisy in practice, it is the first
candidate to demote to a digest.

---

## 3. The matrix

`Recipients` is who gets a row. Every row is ✅ **done** — live in production. The priority
column is kept as a record of the order they shipped in: P0 first, then P1, then P2.

### Votes

| #   | Event                                                                                                  | Fires on                                   | Recipients                       | Type           | Deep link     | Draft copy (title / body)                                                                                                                                 | P           |
| --- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------ | -------------------------------- | -------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| 1   | Vote created                                                                                           | `votes` INSERT                             | all except `created_by`          | `vote_created` | `/votes/{id}` | «تصويت يديد» / «{name} فتح تصويت: '{title}' — شارك برايك»                                                                                                 | ✅ **done** |
| 2   | Vote closed / result in                                                                                | `votes` UPDATE → `status='closed'`         | all except closer                | `vote_closed`  | `/votes/{id}` | «طلعت النتيجة» / «تصويت '{title}' سكّر — شوف الفوز لمنو»                                                                                                  | ✅ **done** |
| 3   | Deadline approaching, no ballot yet — **8 escalating tiers**: 1d · 12h · 6h · 1h · 30m · 10m · 5m · 1m | per-minute sweep (`* * * * *`), `deadline` | members with **no** ballot on it | `vote_closing` | `/votes/{id}` | one line per tier, escalating — «باقي يوم على التصويت» / «'{title}' يسكّر باچر — رايك بعده ناقص» … «آخر دقيقة» / «'{title}' يسكّر بعد دقيقة — أدرك صوّتك» | ✅ **done** |

### Instant (quick) votes

| #   | Event                | Fires on                                       | Recipients              | Type                   | Deep link            | Draft copy                                         | P           |
| --- | -------------------- | ---------------------------------------------- | ----------------------- | ---------------------- | -------------------- | -------------------------------------------------- | ----------- |
| 4   | Instant vote created | `instant_votes` INSERT                         | all except `created_by` | `instant_vote_created` | `/instant-vote/{id}` | «تصويت سريع» / «{name} يبي رايكم بسرعة: '{title}'» | ✅ **done** |
| 5   | Result resolved      | `instant_votes` UPDATE → `result_place_id` set | all except `created_by` | `instant_vote_result`  | `/instant-vote/{id}` | «طلع الاختيار» / «القرار: {place}»                 | ✅ **done** |

The silent gap that matters most: the _fast_ feature is the one with no notification, so a quick
poll only works if everyone already happens to be in the app.

### Requests (طلب)

| #   | Event                              | Fires on                                | Recipients               | Type               | Deep link        | Draft copy                                                   | P           |
| --- | ---------------------------------- | --------------------------------------- | ------------------------ | ------------------ | ---------------- | ------------------------------------------------------------ | ----------- |
| 6   | Request created                    | `requests` INSERT                       | all except `proposer_id` | `request_created`  | `/requests/{id}` | «طلب يديد» / «{name} يقترح '{title}' بـ {cost} — وافق أو لا» | ✅ **done** |
| 7   | Approved (threshold hit → planned) | `requests` UPDATE → `status='approved'` | proposer                 | `request_approved` | `/requests`      | «طلبك تمشّى» / «'{title}' وصل عدد الموافقات ودخل المشتريات»  | ✅ **done** |
| 8   | Approved — informational           | same                                    | all except proposer      | `request_promoted` | `/spending`      | «صار في الخطة» / «'{title}' دخل المشتريات المخططة»           | ✅ **done** |
| 9   | Rejected                           | `requests` UPDATE → `status='rejected'` | proposer                 | `request_rejected` | `/requests`      | «طلبك ما مشى» / «'{title}' ما جمع موافقات كافية»             | ✅ **done** |

Note `request_approvals_promote` already fires on approval — rows 7–9 hook the same path and add
no new logic, only the notification.

### Fund / payments

| #   | Event                      | Fires on                                 | Recipients                     | Type                    | Deep link   | Draft copy                                                      | P                                                                                   |
| --- | -------------------------- | ---------------------------------------- | ------------------------------ | ----------------------- | ----------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 10  | Month opened               | `fund_months` INSERT (`status='open'`)   | everyone                       | `month_opened`          | `/payments` | «فتحنا شهر يديد» / «قسط {month} صار متاح — {amount} لكل واحد»   | ✅ **done**                                                                         |
| 11  | Marked من الكبار           | `payments` INSERT/UPDATE of `is_major`   | that member                    | `rotation_drawn`        | `/payments` | «أنت من الكبار هالشهر» / «هالشهر عليك {amount} — أنت من الكبار» | ✅ **done** (re-homed 2026-09: كبير is a mark on the قسط, `major_rotation` is gone) |
| 12  | Payment confirmed          | `payments` UPDATE → `status='paid'`      | that `member_id`               | `payment_confirmed`     | `/payments` | «وصل قسطك» / «القايد ثبّت دفعتك لشهر {month} — عافيه»           | ✅ **done**                                                                         |
| 13  | Member claims they paid    | `payments` UPDATE → `status='claimed'`   | admins only (`is_admin`)       | `payment_claim_pending` | `/payments` | «دفعة تنطر تثبيت» / «{name} قال إنه دفع قسط {month}»            | ✅ **done**                                                                         |
| 14  | Still unpaid late in month | daily sweep                              | members with `status='unpaid'` | `payment_due_reminder`  | `/payments` | «قسط الشهر» / «باقي قسط {month} — لا تنساه»                     | ✅ **done**                                                                         |
| 15  | Month closed               | `fund_months` UPDATE → `status='closed'` | everyone                       | `month_closed`          | `/budget`   | «سكّرنا الشهر» / «شهر {month} خلص — شوف الحساب»                 | ✅ **done**                                                                         |

Row 13 is the only **admin-targeted** notification, and the only one that unblocks someone
else's action — worth not deferring too long.

### Events (مناسبة)

| #   | Event                 | Fires on                                   | Recipients                              | Type             | Deep link      | Draft copy                                              | P           |
| --- | --------------------- | ------------------------------------------ | --------------------------------------- | ---------------- | -------------- | ------------------------------------------------------- | ----------- |
| 16  | Event created         | `events` INSERT                            | all except `created_by`                 | `event_created`  | `/events/{id}` | «مناسبة يديدة» / «{name} رتّب '{title}' {when} — تحضر؟» | ✅ **done** |
| 17  | Event tomorrow        | daily sweep, `starts_at`                   | RSVP `going` + those who never answered | `event_reminder` | `/events/{id}` | «باچر الموعد» / «'{title}' باچر {time} — {place}»       | ✅ **done** |
| 18  | Time or place changed | `events` UPDATE (`starts_at`/`place_text`) | RSVP `going`                            | `event_updated`  | `/events/{id}` | «تغيّر الموعد» / «'{title}' صار {when} — {place}»       | ✅ **done** |

### Spending, members, chores

| #   | Event                        | Fires on                    | Recipients              | Type             | Deep link       | Draft copy                                            | P           |
| --- | ---------------------------- | --------------------------- | ----------------------- | ---------------- | --------------- | ----------------------------------------------------- | ----------- |
| 19  | Spending added               | `spending` INSERT           | all except `created_by` | `spending_added` | `/spending`     | «صرفة يديدة» / «{name} صرف {amount} على '{title}'»    | ✅ **done** |
| 20  | Member joined                | first entry / `has_entered` | all except them         | `member_joined`  | `/members/{id}` | «وصل واحد يديد» / «{name} دخل الديوانية — رحّبوا فيه» | ✅ **done** |
| 21  | Made القايد                  | `is_admin` granted          | that member             | `admin_granted`  | `/profile`      | «صرت القايد» / «عطوك صلاحيات القايد»                  | ✅ **done** |
| 22  | Chore due today              | cron 03:30 UTC              | assignee                | `chore_assigned` | `/chores`       | «دورك اليوم» / «عليك '{title}' اليوم — لا تنساها»     | ✅ **done** |
| 23  | Chore still pending next day | daily sweep                 | assignee                | `chore_overdue`  | `/chores`       | «فاتتك مهمة» / «'{title}' من أمس بعدها معلّقة»        | ✅ **done** |

**Totals: 23 of 23 live.** 3 before the batches, +8 in P0, +4 in P1, +8 in P2.

---

## 4. Schema work

**Status: ✅ implemented** in `supabase/migrations/20260831161839_vote_closing_reminders.sql`
(shipped together with row 3, its first consumer).

```sql
-- D3: idempotent scheduled notifications.  ✅ done
alter table public.notifications
  add column ref_id uuid,          -- the vote/event/payment this is about
  add column dedupe_key text;      -- 'vote_closing:<vote_id>:<member_id>:<tier>'

create unique index notifications_dedupe_key_uniq
  on public.notifications (dedupe_key) where dedupe_key is not null;
```

Neither column gets a client column grant, so both are server-set only — the table's
`grant insert (member_id, type, title, body, url)` / `grant update (read)` surface is unchanged.

- **D4** (`type` check constraint) — ✅ **done**. The constraint always existed; the P0 migration
  extends it with the six new values and the client mirrors it in `notificationTypeSchema`, whose
  union `TYPE_ICON` is a `Record` over — so a type added without an icon is a typecheck failure,
  not a silent fallback to the generic bell.

Helpers so D5 is not re-derived in 20 triggers:

- `notify_members(targets uuid[], type, title, body, url, ref_id, dedupe_key)` — ✅ **done**.
  `dedupe_key` is a **template** that must contain the `{member}` placeholder, substituted per
  target; a shared literal key would collide on the unique index and reach only one member, so
  a template without the placeholder raises. Pass `null` for non-scheduled notifications.
- `notify_all_except(actor uuid, type, title, body, url, ref_id)` — ✅ **done**. Delegates to
  `notify_members` with a null dedupe key (every caller is a one-shot creation event) and
  compares the actor with `is distinct from`, so a null actor means "everyone" rather than
  "nobody".

Both `security definer`, `search_path=''`, **no `authenticated` grant** — trigger-only. Note
that `revoke execute … from public` is _not_ enough on this database: Supabase's default
privileges grant EXECUTE on every new `public` function directly to `anon`/`authenticated`, so
the named roles must be revoked explicitly as well.

**Sweep granularity.** The original plan assumed one daily sweep at 04:00 UTC. Row 3's 1-minute
tier makes that impossible, so vote-closing reminders run on their own **`* * * * *`** job
(`public.send_vote_closing_reminders()`), which returns immediately — one index-only probe on
the partial `votes_open_deadline_idx` — when no open vote has a deadline inside 24h. Rows 14,
17 and 23 are day-granular and can still share a single daily sweep.

**The tier-window rule (why escalating tiers can't blast).** A tier fires only while `now` sits
inside that tier's own window, i.e. between it and the _next smaller_ tier: 1440m fires on
remaining ∈ (720, 1440], 720m on (360, 720], … 1m on (0, 1]. The windows tile the last 24h
without overlap, so at most one tier is live per vote at any instant, and since `remaining` only
decreases, a window the clock never occupied is skipped **forever**. A vote created 20 minutes
before its deadline therefore fires the 30m tier only — the 1d/12h/6h/1h tiers stay unfired for
its whole life, with no `created_at` bookkeeping. Every insert is
`on conflict (dedupe_key) do nothing`, so a tier fires at most once per member per vote, ever.

**D1's last item is done.** `notify_member` and `notify_all` are both revoked from
`anon`/`authenticated`, so a member can no longer forge a notification to anyone. The one
argument for keeping `notify_member` reachable was "القايد might need to send one by hand" — and
that now has its own door, gated on `is_admin()` instead of on nothing:

```sql
-- Manual notification, admin-only. Omitting p_member_ids means everyone.
public.admin_notify(p_title text, p_body text default null, p_member_ids uuid[] default null)
```

It writes a `generic` notification through `notify_members`, intersects the ids with
`public.profiles` so a stale roster cannot target a ghost, and deliberately sets **no url** — an
admin-typed path would be handed straight to the router. The migration asserts the revokes
against `information_schema.role_routine_grants` rather than trusting them.

---

## 5. How it shipped

1. ~~**Schema + helpers** (§4 minus the cron) — one migration, nothing user-visible.~~ ✅ done
   (`ref_id`, `dedupe_key`, the unique partial index and `notify_members`), shipped alongside
   row 3.
2. ~~**P0 triggers** (rows 1, 4, 6, 7, 9, 10, 11, 12, 16)~~ ✅ done — the batch that makes the
   app feel alive. All pure trigger work; the only client change was the type enum and its icons.
3. ~~**P1**~~ ✅ done — `payment_claim_pending` (13) as a trigger, rows 14/17/23 as one daily
   sweep at 10:10 Bahrain, and the `/requests/$id` route so rows 6/7/9 can finally name their row.
4. ~~**P2**~~ ✅ done — rows 2, 5, 8, 15, 18, 19, 20, 21, shipped with P1 rather than after
   living with P0 for a few weeks, because the group answered the open questions that gated them.
5. **UI pass** — the per-`type` icon map on `/notifications` is ✅ done and exhaustive over all 24
   types. What is **NOT** done: a per-type **colour**. Every row still renders a maroon
   `IconTile`, so «طلبك ما مشى» and «وصل قسطك» look identical at a glance. That wants a
   design-system change first (`iconTile.coloredVariant` exists, but no per-type mapping does),
   so it is deliberately still open.
6. ~~**Revoke `notify_member`** from `authenticated`~~ ✅ done, together with `notify_all`, once
   `admin_notify()` gave القايد a supported way to send the legitimate manual message. See §4.

Each step was independently shippable, and steps 1–2 touched no client code at all.

---

## 6. The answers

The six questions are settled. Recording them here because each one is now a line of SQL that
looks arbitrary without the reason behind it.

1. **Copy** — approved as drafted. Hardcoded in the migrations, so a wording change costs a new
   migration; the escape hatch, if it starts to churn, is a `notification_templates` table the
   triggers read from.
2. **Row 8** (`request_promoted` to everyone) — **send it.** An approval now produces two
   notifications from one status change: «طلبك تمشّى» to the proposer and «صار في الخطة» to
   everyone else, pointed at `/spending` because that is where the thing now lives.
3. **Row 19** (`spending_added`) — **every purchase**, not a weekly digest. D7's note stands: if
   this is the noisy one, it is the first candidate to demote, and the demotion is a change to a
   single function.
4. **Row 14** (`payment_due_reminder`) — **daily until paid**, starting from the day the cycle
   opens. No grace period. Because a daily reminder with one sentence becomes wallpaper by the
   third day, it rotates **five** different naggings, picked by hashing (month, member, day) — so
   the variant is stable if the sweep re-runs, differs between members on the same day, and moves
   for a member from one day to the next. It stops the moment القايد confirms the دفعة, and it
   defers on the month's own opening day, when «فتحنا شهر يديد» has already said it.
5. **Row 17** (`event_reminder`) — **everyone**, not only members who RSVP'd `going`. The people
   who have not answered are exactly the ones a reminder is for.
6. **Quiet hours** — **none** for trigger-driven notifications; they fire when the thing happens.
   But every cron moves to **10:00 Bahrain or later**, with row 3's deadline ladder exempt. See
   §1 for the schedule and the reason.
