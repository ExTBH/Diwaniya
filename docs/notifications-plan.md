# Notifications plan — الديوانية

Status: **proposal, awaiting review**. Nothing here is implemented yet.

Today **2** things in the whole app send a notification. This plan wires the rest, with
recipients targeted per event and deep links that land on the exact thing being talked about.

---

## 1. Where we are now

| Event | Type | Recipients | Link | Mechanism |
| --- | --- | --- | --- | --- |
| A regular vote is created | `vote_created` | all except creator | `/votes` ⚠️ list, not the vote | `votes_notify_created` trigger on `votes` |
| A chore falls due today | `chore_assigned` | that day's assignee | `/chores` | `generate_chore_occurrences()`, pg_cron 03:30 UTC |

Delivery, shared by every row: `notifications_dispatch_push` (AFTER INSERT on `notifications`)
→ pg_net → `send-push` Edge Function → Web Push. **In-app row and push are always the same
event** — there is no separate "push" concept to wire.

Built but **never called**: `notify_member()`, `notify_all()`, and the column-scoped admin
INSERT grant. `src/features/notifications/queries.ts` only ever reads.

---

## 2. Decisions to make before writing code

These shape every row in the matrix, so settle them first.

**D1 — Triggers, not client calls.** Every event below is derivable from a row change, so it
belongs in an `AFTER INSERT/UPDATE` trigger, not a client `notify_member()` call. A client call
is skippable (offline, crash, a second client, an Edge Function doing the same write); a trigger
is not. Consequence: once the matrix is implemented, **revoke `notify_member` from
`authenticated`** — it currently lets any member forge a notification to anyone, which the
migration notes as a trusted-group trade-off. Triggers make that grant unnecessary.

**D2 — Deep links must name the row.** `vote_created` linking to `/votes` is the bug in
miniature: the member still has to find the vote. Detail routes that exist today —
`/votes/$id`, `/instant-vote/$id`, `/events/$id`, `/members/$id`. Routes that **do not** exist,
so those rows link to the list: `/requests`, `/payments`, `/spending`, `/chores`. Worth adding
`/requests/$id` in P1 — it is the one where "which request?" actually matters.

**D3 — Reminders need idempotency, which needs schema.** Anything scheduled (deadline soon,
payment due, event tomorrow) runs daily and must not re-notify every day. Add a `dedupe_key`
with a unique index; the cron inserts with `on conflict do nothing`. Without this, do not build
any P1 reminder.

**D4 — Constrain `type`.** It is free-text `text` today. A check constraint (or enum) makes the
UI's per-type icon/color mapping exhaustive instead of a silent fallback, and stops typos
creating an unrenderable row.

**D5 — Never notify the actor.** Every "all members" row means *all except whoever did it*
(`new.created_by` / `auth.uid()`). Needs one helper so it is not re-derived per trigger.

**D6 — Cron runs in UTC; Bahrain is UTC+3, no DST.** Chores already fire 03:30 UTC = 06:30
local. Schedule the reminder sweep at **04:00 UTC = 07:00 local** — one sweep for all
scheduled types, not a job per type.

**D7 — Volume.** 10 members, so an "all except actor" event is 9 rows and 9 pushes. Nothing here
needs batching or digests. If `spending_added` proves noisy in practice, it is the first
candidate to demote to a digest.

---

## 3. The matrix

`Recipients` is who gets a row. **P0** = wire now, **P1** = needs the D3 schema work or a new
route, **P2** = nice, do last.

### Votes

| # | Event | Fires on | Recipients | Type | Deep link | Draft copy (title / body) | P |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Vote created | `votes` INSERT | all except `created_by` | `vote_created` | `/votes/{id}` | «تصويت يديد» / «{name} فتح تصويت: '{title}' — شارك برايك» | **P0** ✅ exists, fix link |
| 2 | Vote closed / result in | `votes` UPDATE → `status='closed'` | all except closer | `vote_closed` | `/votes/{id}` | «طلعت النتيجة» / «تصويت '{title}' سكّر — شوف الفوز لمنو» | P2 |
| 3 | Deadline within 24h, no ballot yet | daily sweep, `deadline` | members with **no** ballot on it | `vote_closing_soon` | `/votes/{id}` | «باقي يوم على التصويت» / «'{title}' يسكّر باچر — رايك ناقص» | P1 |

### Instant (quick) votes

| # | Event | Fires on | Recipients | Type | Deep link | Draft copy | P |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 4 | Instant vote created | `instant_votes` INSERT | all except `created_by` | `instant_vote_created` | `/instant-vote/{id}` | «تصويت سريع» / «{name} يبي رايكم بسرعة: '{title}'» | **P0** |
| 5 | Result resolved | `instant_votes` UPDATE → `result_place_id` set | all except `created_by` | `instant_vote_result` | `/instant-vote/{id}` | «طلع الاختيار» / «القرار: {place}» | P2 |

The silent gap that matters most: the *fast* feature is the one with no notification, so a quick
poll only works if everyone already happens to be in the app.

### Requests (طلب)

| # | Event | Fires on | Recipients | Type | Deep link | Draft copy | P |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 6 | Request created | `requests` INSERT | all except `proposer_id` | `request_created` | `/requests` → `/requests/{id}` (P1) | «طلب يديد» / «{name} يقترح '{title}' بـ {cost} — وافق أو لا» | **P0** |
| 7 | Approved (threshold hit → planned) | `requests` UPDATE → `status='approved'` | proposer | `request_approved` | `/requests` | «طلبك تمشّى» / «'{title}' وصل عدد الموافقات ودخل المشتريات» | **P0** |
| 8 | Approved — informational | same | all except proposer | `request_promoted` | `/spending` | «صار في الخطة» / «'{title}' دخل المشتريات المخططة» | P2 |
| 9 | Rejected | `requests` UPDATE → `status='rejected'` | proposer | `request_rejected` | `/requests` | «طلبك ما مشى» / «'{title}' ما جمع موافقات كافية» | **P0** |

Note `request_approvals_promote` already fires on approval — rows 7–9 hook the same path and add
no new logic, only the notification.

### Fund / payments

| # | Event | Fires on | Recipients | Type | Deep link | Draft copy | P |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | Month opened | `fund_months` INSERT (`status='open'`) | everyone | `month_opened` | `/payments` | «فتحنا شهر يديد» / «قسط {month} صار متاح — {amount} لكل واحد» | **P0** |
| 11 | Drawn in دوران الكبار | `major_rotation` INSERT | each drawn member | `rotation_drawn` | `/payments` | «طلعت عليك القرعة» / «هالشهر عليك {extra} زيادة — دوران الكبار» | **P0** |
| 12 | Payment confirmed | `payments` UPDATE → `status='paid'` | that `member_id` | `payment_confirmed` | `/payments` | «وصل قسطك» / «القايد ثبّت دفعتك لشهر {month} — عافيه» | **P0** |
| 13 | Member claims they paid | `payments` UPDATE → `status='claimed'` | admins only (`is_admin`) | `payment_claim_pending` | `/payments` | «دفعة تنطر تثبيت» / «{name} قال إنه دفع قسط {month}» | P1 |
| 14 | Still unpaid late in month | daily sweep | members with `status='unpaid'` | `payment_due_reminder` | `/payments` | «قسط الشهر» / «باقي قسط {month} — لا تنساه» | P1 |
| 15 | Month closed | `fund_months` UPDATE → `status='closed'` | everyone | `month_closed` | `/budget` | «سكّرنا الشهر» / «شهر {month} خلص — شوف الحساب» | P2 |

Row 13 is the only **admin-targeted** notification, and the only one that unblocks someone
else's action — worth not deferring too long.

### Events (مناسبة)

| # | Event | Fires on | Recipients | Type | Deep link | Draft copy | P |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 16 | Event created | `events` INSERT | all except `created_by` | `event_created` | `/events/{id}` | «مناسبة يديدة» / «{name} رتّب '{title}' {when} — تحضر؟» | **P0** |
| 17 | Event tomorrow | daily sweep, `starts_at` | RSVP `going` + those who never answered | `event_reminder` | `/events/{id}` | «باچر الموعد» / «'{title}' باچر {time} — {place}» | P1 |
| 18 | Time or place changed | `events` UPDATE (`starts_at`/`place_text`) | RSVP `going` | `event_updated` | `/events/{id}` | «تغيّر الموعد» / «'{title}' صار {when} — {place}» | P2 |

### Spending, members, chores

| # | Event | Fires on | Recipients | Type | Deep link | Draft copy | P |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 19 | Spending added | `spending` INSERT | all except `created_by` | `spending_added` | `/spending` | «صرفة يديدة» / «{name} صرف {amount} على '{title}'» | P2 |
| 20 | Member joined | first entry / `has_entered` | all except them | `member_joined` | `/members/{id}` | «وصل واحد يديد» / «{name} دخل الديوانية — رحّبوا فيه» | P2 |
| 21 | Made القايد | `is_admin` granted | that member | `admin_granted` | `/profile` | «صرت القايد» / «عطوك صلاحيات القايد» | P2 |
| 22 | Chore due today | cron 03:30 UTC | assignee | `chore_assigned` | `/chores` | «دورك اليوم» / «عليك '{title}' اليوم — لا تنساها» | ✅ exists |
| 23 | Chore still pending next day | daily sweep | assignee | `chore_overdue` | `/chores` | «فاتتك مهمة» / «'{title}' من أمس بعدها معلّقة» | P1 |

**Totals:** 2 live today → **8 more in P0**, **6 in P1**, **8 in P2**.

---

## 4. Schema work (needed once, before P1)

```sql
-- D3: idempotent scheduled notifications.
alter table public.notifications
  add column ref_id uuid,          -- the vote/event/payment this is about
  add column dedupe_key text;      -- e.g. 'vote_closing_soon:<vote_id>:<member_id>'

create unique index notifications_dedupe_key_uniq
  on public.notifications (dedupe_key) where dedupe_key is not null;

-- D4: make `type` exhaustive so the UI mapping can be too.
alter table public.notifications add constraint notifications_type_check
  check (type in ('vote_created', 'vote_closed', 'vote_closing_soon', ...));
```

Then two helpers so D5 is not re-derived in 20 triggers:

- `notify_members(targets uuid[], type, title, body, url, ref_id, dedupe_key)`
- `notify_all_except(actor uuid, type, title, body, url, ref_id)`

Both `security definer`, `search_path=''`, **no `authenticated` grant** — trigger-only.

One cron sweep, not five: `public.send_scheduled_notifications()` at **04:00 UTC**, covering
rows 3, 14, 17, 23, each insert `on conflict (dedupe_key) do nothing`.

After the matrix is live: `revoke execute on function public.notify_member(...) from
authenticated` (D1) — closes the forge-a-notification hole.

---

## 5. Suggested sequencing

1. **Schema + helpers** (§4 minus the cron) — one migration, nothing user-visible.
2. **P0 triggers** (rows 1, 4, 6, 7, 9, 10, 11, 12, 16) — this is the batch that makes the app
   feel alive; all are pure trigger work, no new UI, no new routes.
3. **UI pass** — per-`type` icon + color map on `/notifications`, now that D4 makes the set
   closed. Confirm every deep link actually resolves.
4. **P1** — the cron sweep (3, 14, 17, 23), `payment_claim_pending` (13), and `/requests/$id`.
5. **P2** — the rest, reassessed after living with P0/P1 for a few weeks.
6. **Revoke `notify_member`** from `authenticated`.

Each step is independently shippable, and steps 1–2 touch no client code at all.

---

## 6. Open questions for you

1. **Copy** — all Bahraini strings above are my draft. You are the native speaker; correct them
   before I hardcode them into migrations, since changing copy later means a new migration.
2. **Row 8** (`request_promoted` to everyone) — useful, or noise on top of row 7?
3. **Row 19** (`spending_added`) — every purchase, or fold into a weekly digest?
4. **Row 14** (`payment_due_reminder`) — which day of the month, and repeat daily until paid or
   once only?
5. **Row 17** (`event_reminder`) — everyone, or only people who RSVP'd `going`?
6. **Quiet hours** — the sweep at 07:00 local is deliberate; anything trigger-driven fires
   whenever the action happens, including 2am. Cap it, or accept it in a 10-friend group?
