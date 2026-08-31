# HANDOFF — الديوانية

Read `CLAUDE.md` first (especially **Deployment & live ops** — live project ref, CI-as-deploy-path,
`app_config` pattern, token/keychain gotchas). This file is the working handoff: current state +
the queued tasks, with diagnostics already gathered.

## State (2026-08-31)

- **Everything is live** at https://diwaniya.extbh.dev (HTTPS enforced), Supabase project
  `nfqgbxsfvocqbptqxept`. CI (`.github/workflows/deploy.yml`) deploys migrations → config →
  functions → secrets → Pages on every push to main. All jobs green.
- Features shipped: fund/payments, spending, requests, votes (+ `vote_created` notifications),
  instant votes, events, food, members (invite w/ required name, `has_entered` «معزوم» badge,
  remove-member, set-admin promote/demote w/ Crown badge), chores (rotation/fixed, pg_cron
  generator), keepalive cron, notifications + Web Push, Resend SMTP
  (`no-reply@diwaniya.extbh.dev`).
- First admin exists (`natheer@extbh.dev`, is_admin). Diwaniya singleton bootstrapped by
  migration; القايد opens months from /admin.
- Edge functions: `send-push`, `invite-member`, `remove-member`, `set-admin`, `keepalive`.
- Working conventions: implement via subagents; every task loads the `.agents/skills/` skills for
  its area; gates = `pnpm typecheck && pnpm lint && pnpm build` + `supabase db reset`; verify
  UI claims in a real browser (playwright MCP, 390×844); nothing is done until verified. Commit
  with the noreply email (already in local git config); push deploys via CI.

## Queued tasks (user-reported, in priority order)

### 1. Can't delete a vote or an instant (quick) vote

- DB is ready: `votes_delete_own`/`votes_delete_admin` and `instant_votes_delete_own`/
  `instant_votes_delete_admin` policies + grants all exist
  (`supabase/migrations/20260620151910_votes_events_food.sql:104-120,613-619`).
- Missing entirely on the client: no `deleteVote`/`deleteInstantVote` in
  `src/features/votes/queries.ts` (or the instant-votes feature) and no UI affordance.
- Follow the events pattern: `DeleteEventSheet.tsx` in `src/features/events/components/` —
  destructive confirmation bottom sheet, creator-or-admin visibility, `useTransition` refetch.
  Cascade check: vote_options/ballots FKs — verify `on delete cascade` exists before assuming.

### 2. Web Push: user gets NO pushes on their device (friend gets them fine)

- Symptoms: in-app notifications + counter work (rows are created), pushes deliver to the
  friend's device, not to the user's. Reinstalling the PWA fixed the friend, not the user.
- Debug path: check `push_subscriptions` rows for the user's member_id on prod (are there stale
  endpoints? zero rows? multiple?). `send-push` auto-deletes 404/410 endpoints — check its logs
  in the dashboard (Functions → send-push → logs) for per-endpoint failures. Client flow is
  `src/lib/push/index.ts` (`subscribeToPush` upserts on endpoint conflict) and the toggle UI is
  `src/features/profile/components/PushSettingsRow.tsx`.
- Suspects: iOS standalone quirks (permission granted but subscription never re-created after
  reinstall), upsert keyed on endpoint leaving the member with no CURRENT endpoint row, or the
  device subscription silently expired. Consider a "re-sync subscription on every app launch
  when permission is granted" effect — cheap and self-healing.
- Task 4 (disable button bug) is in the same files — fix together.

### 3. Pull-to-refresh should hard-refresh and purge caches

- Goal: avoid delete-and-reinstall of the PWA to pick up new deploys. Make the existing
  pull-to-refresh (`src/components/shell/PullToRefresh.tsx`) do a REAL refresh: clear
  `caches` (CacheStorage), `registration.update()` the service worker (skipWaiting flow if
  applicable — check `src/pwa/sw.ts` update handling), then `location.reload()`.
- Gate every API through `src/lib/capabilities.ts` per the `#available` rule; keep the current
  lightweight data-refetch as the fallback. Consider keeping normal pull = refetch and only
  long-pull/second-stage = hard refresh, to not nuke state on every casual pull — UX judgment,
  design tokens for any new indicator, and it must respect `design/design-system.json`.

### 4. Disabling notifications does nothing (after enabling, the toggle won't turn off)

- UI: `src/features/profile/components/PushSettingsRow.tsx`; logic: `unsubscribeFromPush()` in
  `src/lib/push/index.ts`. Errors may be swallowed; likely `getSubscription()` returns null
  (subscription already gone → row never deleted → UI still shows enabled), or the DB delete
  fails silently (RLS/order), or the toggle state is derived from permission (which can't be
  revoked programmatically — if so, the toggle should reflect subscription state, not
  permission, with copy explaining OS-level permission stays).
- Reproduce locally in the browser first; fix root cause; make the row state honest.

## Notes for whoever picks this up

- Local stack quirks (Docker wedging, dead edge-runtime container, psql-in-container usage) are
  documented in CLAUDE.md. Local mgmt-API CLI calls need `supabase login` first (keychain token
  was revoked); CI has the working token.
- Prod one-off SQL: `supabase db query "<sql>" --linked` (after login).
- 18 pre-existing lint WARNINGS (useTransition destructuring house style) are expected — 0 errors
  is the gate.
- After DB schema changes: `pnpm db:types` + keep Zod schemas 1:1 (feature `schema.ts`).
