# HANDOFF — الديوانية

Read `CLAUDE.md` first (especially **Deployment & live ops** — live project ref,
CI-as-deploy-path, `app_config` pattern, token/keychain gotchas). This file is the working
handoff: current state, the gotchas that cost real time, and the queued work.

Details of shipped work live in the commit messages — they are long on purpose. This file points
at them rather than repeating them.

## State (2026-09-03)

- **A قسط is now ONE number per member per month, and the month is COMPOSED when it is
  opened.** `payments.base_amount + major_extra` collapsed into `payments.amount`,
  `payments.is_major` became the كبير mark, and `public.major_rotation` (table +
  `set_major_rotation`) is **dropped** — replaced by `set_month_composition(month, entries)`,
  one transaction that opens the month, writes every member's own قسط and mark, and sets the
  target to their sum. القايد does all of it in one sheet («افتح شهر جديد» / «عدّل أقساط
  الشهر»); nothing is defaulted and then corrected. Migration `20260903120000` carries the data
  (`amount := base_amount + major_extra`, `is_major` from the old rotation), so no month
  restates what anybody owed. **`base_split` / `member_target` no longer derive anything** —
  the first is the sheet's pre-fill, the second is for the group's own reference.
- **Live** at https://diwaniya.extbh.dev (HTTPS enforced), Supabase project
  `nfqgbxsfvocqbptqxept`. CI deploys migrations → config → functions → secrets → Pages on every
  push to main. Last deploy: run `33442913787`, all three jobs green, all migrations applied.
- 10 commits shipped since the previous handoff (`9f3204e`).
- **Local OTP login works again** — the cause was never the email template (see gotcha 4). The
  Android-keyboard fix (`1041ac1`) is confirmed on a real device.
- Features: fund/payments, spending, requests, votes, instant votes, events, food, members,
  chores, keepalive cron, notifications + Web Push, Resend SMTP.
- **A per-minute pg_cron job is now live in production** (`send-vote-closing-reminders`,
  `* * * * *`) — the first thing in this app running that often. Worth a glance at the Supabase
  logs for a day. Its early-exit is an index-only probe, so idle cost is near zero.
- **دوران الكبار is composed per month, not configured.** `diwaniya.major_count`
  / `major_extra` are DROPPED, the random draw is gone, and القايد picks who pays
  and types each person's own amount — editable mid-month (add, raise, lower,
  remove) through the one atomic `set_major_rotation`.
- **Inviting a member actually emails them now.** It never did: `createUser` was
  silently provisioning the account while `templates/invite.html` sat deployed and
  unused. See gotcha 14 — the account is left UNCONFIRMED on purpose.
- **القايد can send a manual notification** from `/admin` — a title, an optional message, and
  either الكل or a chip-picked subset. That closed plan D1's last item: `notify_member` and
  `notify_all` are now revoked from `authenticated`, so a member can no longer forge a
  notification to anyone.
- **The notification matrix is complete**: all **23 of 23** events notify, up from 3. Shipped as
  two branches — `feat/notifications-p0` (8 events) and `feat/notifications-p1-p2` (12 more, plus
  the `/requests/$id` route). 24 notification types, all mirrored in the client's enum + icon map.
- **Every cron now runs at 10:00 Bahrain (07:00 UTC) or later** — chores 10:00, the new daily
  reminder sweep 10:10, keepalive 10:20. `send-vote-closing-reminders` stays `* * * * *` by
  decision: it is deadline-driven, and clamping it would mean a vote closing overnight reminds
  nobody.

## Shipped since the last handoff

| Commit    | What                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `015cc1c` | Delete votes / instant votes (creator or admin) — the RLS policies had existed since June with no client path                                                                                                                      |
| `bd672f3` | **Web Push root cause**: the endpoint-conflict upsert was _hard-rejected_ by RLS (42501), plus `send-push` pruning with nothing re-registering. Definer `upsert_push_subscription` RPC, honest `getPushStatus()`, launch self-heal |
| `ae2a169` | Two-stage pull-to-refresh: a long pull purges CacheStorage + updates the SW, so a new deploy no longer needs a reinstall                                                                                                           |
| `865e426` | Install gate moved **ahead of** login (root route)                                                                                                                                                                                 |
| `e8998c7` | Home surfaces the open vote waiting on you, votable inline (1 tap, was 4)                                                                                                                                                          |
| `902cfeb` | `docs/notifications-plan.md` — the notification matrix                                                                                                                                                                             |
| `6aec037` | Vote deadline reminders, 8 escalating tiers (1d→1m) + the shared `ref_id`/`dedupe_key` schema                                                                                                                                      |
| `af7c9fe` | Notification gate after login (`/enable-notifications`)                                                                                                                                                                            |
| `5228f26` | دوران الكبار hand-composed: any member, custom amount each, fund target follows                                                                                                                                                    |
| `1041ac1` | Android keyboard no longer hides bottom sheets (one viewport attribute)                                                                                                                                                            |

Plan doc: `docs/notifications-plan.md` — all 23 events, **all live**, with §6 rewritten from open
questions into the answers the group gave and the reasoning each one encodes. Same content as a
page, kept in sync from `docs/notifications-plan.html`:
https://claude.ai/code/artifact/60dfe6ac-ae36-4919-9292-d709897945cf

## Gotchas that will cost you time if you don't know them

1. **`revoke execute … from public` is NOT sufficient on Supabase.** Default privileges grant
   EXECUTE on every new `public` function _directly_ to `anon`/`authenticated`, and those
   named-role grants survive a revoke aimed at `PUBLIC`. Always
   `revoke execute … from anon, authenticated`, and verify via
   `information_schema.role_routine_grants`. **This is also queued task 1 — some pre-existing
   functions are still exposed in production.** Everything the P0 notifications batch added is
   revoked by name, and `on_vote_created()` was fixed on the way past.
2. **Guard order is load-bearing** (`src/lib/auth/guards.ts`): root `requireInstalled()` →
   `_app` `requireAuth()` → `_app` `requireNotifications()`. `/login`, `/install` and
   `/enable-notifications` sit _outside_ the `_app` layout, which is what makes it loop-free with
   no exemption list. Don't reorder — the reasons are in the guard docstrings.
3. **To reach the app in a normal browser tab** you need both dev bypasses in `localStorage`:
   `dwn-dev-bypass-install=1` and `dwn-dev-bypass-notifications=1`. Both are
   `import.meta.env.DEV`-gated. Never weaken the gates themselves to test.
4. **Editing an email template needs `supabase stop && supabase start`, not just a restart.**
   The CLI bind-mounts each template as an _individual file_ into kong, which serves them to
   GoTrue over HTTP. `supabase start` reuses existing containers, so a template rewritten by an
   editor (write-temp + rename) leaves the container pinned to the old, now-unlinked inode — and
   if that inode was captured mid-write, GoTrue fetches a **truncated** file and dies with
   `html/template: … ends in a non-text context: {stateCSS … attrStyle}`, i.e. it ran out of
   document inside a `style="…"`. That 500s `/auth/v1/otp` with no mail in Mailpit, and it reads
   exactly like a template-authoring bug — it is not. This bit us on `magic_link.html`
   (5896 bytes on disk, 5513 served, `Last-Modified` two months stale) and cost real time in the
   previous session. Diagnose with
   `docker exec supabase_kong_diwaniya wc -c /home/kong/templates/email/<name>.html` — if it
   disagrees with the file on disk, recreate the containers. The templates themselves are valid:
   all five parse and execute clean under Go's `html/template`.
5. **`supabase db reset` invalidates every existing local session** — re-mint after resetting.
6. **`ON CONFLICT` against a _partial_ unique index** must restate the index predicate, or
   Postgres cannot infer the arbiter.
7. **Every cron must stay at 10:00 Bahrain (07:00 UTC) or later** — a group decision, not a
   technical constraint. The one exception is `send-vote-closing-reminders`: it is driven by each
   vote's deadline rather than a schedule, so clamping it would silently kill reminders for any
   vote closing overnight. If you add a scheduled job, put it after 07:00 UTC and stagger it off
   the existing three (07:00 / 07:10 / 07:20).
8. **`interactive-widget=resizes-content` (`index.html`) changes `dvh` behaviour app-wide.** It is
   safe today only because every `dvh` in the codebase is `min-height`/`max-height`, never a fixed
   `height`. If you introduce `height: 100dvh`, re-check the keyboard case.
9. **Never create notification rows client-side** — triggers / cron / definer helpers only.
   `notify_members()` takes its dedupe key as a `{member}` **template** and raises without the
   placeholder: a shared literal key collides on the unique index and silently reaches only one
   member. `notify_member` / `notify_all` are **no longer client-callable** (revoked from
   `authenticated`); القايد's manual message goes through `admin_notify()`, which is admin-gated
   inside. If you need a new manual path, extend that one rather than re-granting the old two.

10. **Money invariants.** `set_major_rotation()` is the single atomic writer for دوران الكبار:
    listed members get their own amount, every other member of the month gets `0`, in one
    transaction. `runDraw` routes through it too, so the random and manual paths cannot drift.
    Don't add a second write path.
11. **`fund_months.target` has exactly one writer** (the INSERT in `createFundMonth`) — there is
    no admin month-target UI. That is _why_ the no-clobber rule for target rewrites is provably
    safe. If you add target editing, revisit that rule (migration `20260831171110`).
12. **This machine sleeps and kills running subagents** (twice on 2026-08-31, 5 agent-runs). The
    work survives on disk — resume the agent rather than restarting it. `caffeinate -i` in a
    spare terminal avoids it entirely.
13. Docker Desktop wedges; the local edge-runtime container can stay dead after restarts. See
    CLAUDE.md.
14. **An invited member MUST be created with `email_confirm: true`.** This cost a
    production outage: `invite-member` briefly used `inviteUserByEmail`, which
    leaves the address unconfirmed, and with `enable_signup = false` GoTrue then
    refuses `/auth/v1/otp` with `signup_disabled`. The login screen renders that
    as «تأكد إن إيميلك مدعوّ للديوانية», so 17 newly invited members were told
    they were not invited while sitting in the members list.
    The trap that makes this non-obvious: you cannot have both. `email_confirm:
true` CONSUMES the invite token, so confirming after inviting ships a welcome
    mail with a dead button (`otp_expired`) — verified by isolating both
    orderings. There is no ordering that gives a live link AND a usable login.
    So: create CONFIRMED, then send a real login code with `signInWithOtp`.
    `templates/invite.html` is consequently unused — kept, not deleted, because
    the real fix is a welcome sent through Resend's HTTP API carrying a
    `generateLink` magiclink, which owes nothing to GoTrue's one-time token.
    Re-inviting now also REPAIRS a stranded member (confirms + resends), and
    revives a `revoked`/`accepted` ledger row back to `pending` — it used to
    leave the ledger claiming a just-invited member was revoked.

## Queued tasks (priority order)

### 1. Harden function privileges (security; small, self-contained)

Because of gotcha 1, these are callable by **any logged-in member** in production today:
`ping_keepalive()` and `generate_chore_occurrences()`. (`on_vote_created()` was on this list; the
P0 batch replaced and revoked it. `notify_member`/`notify_all` were too; the manual-notification
migration revoked both, and asserts it against `information_schema.role_routine_grants` — copy
that assertion pattern for the rest.) The trigger function errors out without a trigger
record, but **`generate_chore_occurrences()` inserts chore occurrences and notifications for
everyone** — a member can call it directly.

Fix: one forward migration doing `revoke execute … from anon, authenticated` across every
trigger/cron-only function, asserted with `information_schema.role_routine_grants`. Audit the full
`public` function list while you're there — only `upsert_push_subscription`, `set_major_rotation`,
`set_member_employed` and `notify_member`/`notify_all` should be client-callable.

### 2. Real-device verification (the honest debt from 2026-08-31)

None of this was provable in Playwright. In priority order:

- **Notification gate on real iOS standalone** (`af7c9fe`) — the `denied` recovery path and the
  Settings → Notifications instructions were only exercised against a stubbed permission API.
- **Actual push delivery** — still never confirmed end to end on a device. Opening the app once
  should self-heal the subscription row, and a `vote_closing` reminder arriving would validate
  `bd672f3` at the same time. If it fails, the prod SQL is in `bd672f3`'s commit message (members
  with zero endpoint rows; in `send-push` logs, `endpoints: 0` is this bug's signature).

### 3. Notifications — what's left

The matrix is done and the manual door is built. One thing deliberately left:

- **Per-type colour on `/notifications`.** Every row renders a maroon `IconTile`, so «طلبك ما مشى»
  and «وصل قسطك» look identical at a glance. The icons differ; the colour does not. This needs
  `design/design-system.json` to gain a per-type mapping FIRST (`iconTile.coloredVariant` exists
  but nothing maps types to it) — design system before code, so it was not smuggled into the
  migration PRs.
  Copy is hardcoded in the migrations by decision, so a wording change is a new migration. If that
  starts to bite, the escape hatch is a `notification_templates` table the triggers read from —
  considered and deliberately not built.

**Watch `spending_added` (row 19).** It is the one row most likely to be noisy: every purchase,
to everyone. The group chose that over a weekly digest; demoting it is a change to one function.

### 4. Small debts

- Un-APPROVING a request is still not possible, deliberately: promotion writes a
  `planned_spending` row, and reopening would strand it. `reopenRequest` guards with
  `.eq('status','rejected')` so it can only ever move a rejection back. Doing it
  properly means answering "does the planned purchase disappear, and what if it was
  already bought?".
- The pending-invite list on `/admin` shows display names, not emails, because
  `public.invitations` is keyed by email with no link to the profile and
  `profiles` has no email column. Names are always set (القايد must type one to
  invite), so it works — but two invitees with the same name are indistinguishable.
  A `user_id` column on `invitations` would fix it properly.
- `RotationAdminSection` still takes the whole `Diwaniya` config as a prop but now
  reads only `base_split` / `member_target` from it. Narrowing that prop would make
  the dependency honest.
- Hardcoded hex/rgba colors outside the token system survive in ~13 more places —
  `members.index.tsx:236-238`, `members.$id.tsx:72`, `food.tsx:61,285,387`, `budget.tsx:44`,
  `MemberRow.tsx:145-147`, and the `#1f7a4d` success green repeated across `VoteCard`,
  `VoteBallotCards`, `RequestCard` and `InstantVoteCard`. All have tokens already
  (`--danger`, `--success`, `--maroon`); `WHATSAPP_GREEN` is the only one that genuinely doesn't.
  Tailwind v4 resolves `text-danger` / `border-danger/30` off the `@theme` tokens, so these are
  mechanical swaps.
- 20 lint **warnings** (`solid/reactivity` `useTransition` destructuring, house style) are
  expected — one per route that reconciles inside a transition, and `/requests/$id` added the
  twentieth. 0 errors is the gate.
- `docs/notifications-plan.html` is the published page's source. If the plan changes, update it and
  republish to the **same** artifact URL — don't create a second one.

## Verification debt — proven vs. inferred

Each commit message states its own limits; trust those. What is **not** proven anywhere: iOS 16.4
standalone behaviour (install gate, notification gate, hard refresh, push delivery), real OS-level
push delivery, and production behaviour of the per-minute cron. The P0 notification triggers are
proven against local Postgres — 39 assertions across the two batches, covering every row's
recipient set, the dedupe cases, the actor exclusions, the cron retiming and the five-message
rotation — and the inbox is proven in a real browser. But **whether any of them arrives as a
phone push is still the same unproven link** it was before, and it is now carrying twenty more
event types than when it was last looked at. That is the single highest-value thing left to
check on a real device.
Everything else claimed in those commits was executed against local Postgres and/or a real browser
at 390×844.

## Suggested skills

Invoke these before acting — CLAUDE.md makes them mandatory, not optional:

| Working on                                                          | Invoke                                                |
| ------------------------------------------------------------------- | ----------------------------------------------------- |
| Any DB work: schema, migrations, RLS, queries, indexes, SQL         | `supabase-postgres-best-practices` **and** `supabase` |
| Anything Supabase: auth, client, edge functions, storage, config    | `supabase`                                            |
| Service worker, manifest, offline, install, push, keyboard/viewport | `pwa-development`                                     |
| Solid components, stores, reactivity, router                        | `solidjs`                                             |
| Planning, a new feature, implementation design                      | `improve-codebase-architecture`                       |

Task 1 needs `supabase` + `supabase-postgres-best-practices`. Task 3 needs those two plus
`improve-codebase-architecture`. Task 2 is verification, not code.

## Working conventions

- **Implement via subagents**, one coherent task each, each loading the skills for its area. When
  several run in parallel, tell each which files are off-limits — they will otherwise collide on
  `src/lib/supabase/types.gen.ts` and `src/routeTree.gen.ts`.
- **Gates:** `pnpm typecheck && pnpm lint && pnpm build` + `supabase db reset`. 0 lint errors.
- **Verify UI claims in a real browser** (playwright MCP, 390×844). Nothing is done until
  verified, and an honest "not verified" beats a fabricated claim.
- **Design system first:** `design/design-system.json` changes _before_ the code that follows it.
  Never add features/screens to it — new screens compose it.
- **Commits** use the noreply email (already in local git config). **Pushing to `main` deploys**
  via `.github/workflows/deploy.yml` — never click-ops the Supabase dashboard.
- Prod one-off SQL: `supabase db query "<sql>" --linked`, after `supabase login` with a fresh
  token (the keychain token was revoked; CI has a working one).
