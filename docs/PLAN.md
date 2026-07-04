# The Diwaniya — Build Plan

Companion to `docs/FEATURES.md`. Maps every feature to routes, feature modules, DB tables + RLS,
edge functions, and capability gates, then sequences the work into phases.

Foundation already done: Vite+Solid+TanStack Router SPA · Tailwind v4 tokens · strict ESLint/TS/Prettier
· `eslint-plugin-compat` + `capabilities.ts` · Supabase local + `profiles` migration + `auto_enable_rls`
event-trigger · Zod mirrors · GitHub Pages CI · icons/logo.

> **`design/design-system.json` is the foundation** — tokens, components, motion, and UI/UX
> behaviours. It is NOT a feature backlog: do **not** add features/screens to it. New screens
> (Instant Vote, Food directory, القايد, Install, Dev menu) **compose existing tokens/components**;
> only add to the design system if a genuinely new _visual primitive or behaviour_ is needed.

---

## Routing map (`src/routes/`)

Auth/install are guarded layouts; the app shell hosts the tabbed screens.

```
/login                      email OTP (step: email → code)
/_app                       guard: authed → else /login; standalone → else /install
  /                         Home
  /payments                 Payments (+ Pay sheet)
  /spending                 Spending (صرف) ·  /spending/planned (مخطط) ·  /budget
  /events  /events/$id
  /votes   /votes/$id
  /requests
  /instant-vote
  /food
  /more
  /admin                    guard: is_admin (القايد) — invite, rotation, split/fund, benefit, details, mark-paid
  /notifications
  /profile
/install                    enforced PWA-install screen (guard: authed && !standalone)
```

Routes lazy-loaded; each `features/<f>` resolves to its own async chunk.

## Feature modules (`src/features/`)

`auth · members · fund · payments · spending · requests · votes · events · instant-vote · food ·
rotation · budget · admin · notifications · profile`. Each owns `components/`, `queries.ts`, `schema.ts`.

## UI conventions — loading, Suspense & data (mandatory)

- **Data via `createResource`.** Every async read is a `createResource` (Supabase query → Zod-parsed).
  Mutations refetch/`mutate` the resource. No ad-hoc fetch-in-effect.
- **Suspense everywhere.** Every screen/section that reads a resource is wrapped in
  `<Suspense fallback={<Skeleton .../>}>`; route-level Suspense for lazy chunks. Use `<ErrorBoundary>`
  around each Suspense for failed loads (with retry), and `<Show>/<For>` for conditional/list render.
- **Skeletons via Boneyard.** Loading fallbacks are **Boneyard** bones, not ad-hoc divs.
  Caveat: `boneyard-js` ships no Solid adapter — its bones JSON is framework-agnostic, so we add a
  thin **`components/ui/Skeleton.tsx`** Solid adapter over the generated bones + `boneyard-js build`
  CLI (`src/bones/`). Bones styled with design-system tokens (surface/line/shimmer). Fallback if the
  adapter proves brittle: a token-driven skeleton primitive.
- **Transitions.** Screen/sheet changes use `useTransition` + the `viewTransition` capability gate
  so navigation stays responsive while resources resolve.
- **Optimistic where it helps.** RSVP, approve, ballot, "دفعت" claim update local state immediately,
  then reconcile with the server result.

---

## Data model (tables · all RLS deny-by-default; member-read / admin-write unless noted)

- **diwaniya** _(single row, config)_ — name, location(name/address/lat/lng), base_split, major_count,
  major_extra, member_target, vote_majority, approval_threshold, benefit(collector_name, iban, phone).
  RLS: members read; 👑 update.
- **profiles** _(done)_ — + `employed` already; admin via JWT `is_admin`.
- **invitations** — email, invited_by, status(pending/accepted/revoked), created_at. RLS: 👑 only.
- **fund_months** — month(date), target, status(open/closed). 👑 manage; members read.
- **payments** — month, member_id, base_amount, major_extra, status(unpaid/claimed/paid),
  claimed_at, confirmed_by, confirmed_at. Member may set own → `claimed`; 👑 sets `paid/unpaid`. (RLS split by op.)
- **major_rotation** — month, member_id, extra_amount. 👑 (draw writes here; members read).
- **spending** — title, amount, category, payer_id, spent_on, note. Member insert; 👑 edit/delete.
- **planned_spending** — title, est_cost, source_request_id, status(planned/purchased), purchased_spending_id.
- **requests** — title, reason, est_cost, proposer_id, threshold(default from diwaniya), status(open/approved/rejected).
- **request_approvals** — request_id, member_id (unique). Member insert/delete own.
- **votes** — title, type(options/yes_no), deadline, status(open/closed), created_by, winner_option_id.
- **vote_options** — vote_id, label, icon. **vote_ballots** — vote_id, member_id, option_id|bool (unique per voter).
- **instant_votes** — title, mode(poll/random), created_by, closes_at?, result_place_id.
  **instant_vote_ballots** — instant_vote_id, member_id, place_id (unique).
- **food_places** — name, category, area, phone, whatsapp, maps_url, note. 👑 curate; members read.
- **events** — title, starts_at, place_text|place_from_diwaniya, note, created_by.
  **event_rsvps** — event_id, member_id, status(going/declined) (unique).
- **notifications** — member_id, type, title, body, read, created_at. Member reads/updates own `read`.
- **push_subscriptions** — member_id, endpoint, p256dh, auth, ua. Member manages own.

Each table: explicit per-op policies (`auth.uid()` ownership; `public.is_admin()` for 👑 ops),
column grants for money-sensitive fields, Zod mirror in its feature `schema.ts`, regen `pnpm db:types`.

## Edge functions (`supabase/functions/`, service-role, server-only)

- **invite-member** — 👑→ creates the auth user (admin API) for an invited email, sets metadata,
  triggers OTP/invite email (Resend). Enforces invite-only with `enable_signup=false`.
- **send-push** — VAPID dispatch to `push_subscriptions`, triggered by notification inserts (DB webhook).

## Auth (email OTP, invite-only)

`supabase.auth.signInWithOtp({ email, options:{ shouldCreateUser:false } })` → `verifyOtp`.
`enable_signup=false` in config.toml so only القايد-created users can log in. SMTP=Resend (prod;
local uses Mailpit). Session context + route guards in `lib/auth/`.

## Capabilities to add (`lib/capabilities.ts`, all gated + ESLint `polyfills` allowlist)

- `webPush` (subscribe/permission flow in `lib/push/`) · `pushBadge` → `navigator.setAppBadge/clearAppBadge`
- `standalone` (drives the Install gate) · `beforeinstallprompt` capture for Android install
- `viewTransition` (already) for screen/sheet transitions · `share` (location/WhatsApp) · `vibrate`

## Dev menu (`lib/dev/`, dev-only)

Mounted only when `import.meta.env.DEV`; a dev store backs overrides for role, payment/install/push
state, theme, route jumps, sheet openers, feature flags. Zero footprint in prod (dead-code eliminated).

---

## Phases

- **P4 — Auth + shell + install gate.** OTP login, session context + guards, app shell (tab bar, FAB,
  Create + Location sheets), Install gate, theme; `invite-member` function + invitations table; dev menu v1.
- **P5 — Fund/Payments core.** diwaniya/fund_months/payments/major_rotation + RLS; Home pot card,
  Payments + **Pay sheet** (Benefit), member status; القايد mark-paid + rotation draw + settings.
- **P6 — Spending/Requests/Budget.** spending + planned_spending + requests(+approvals); log-spending &
  planned→purchased flows; Budget screen; Spending screen.
- **P7 — Votes / Events / Instant Vote / Food directory.** votes(+options/ballots), events(+rsvps),
  instant_votes(+ random pick), food_places; القايد curation.
- **P8 — Notifications + Web Push + Badging.** notifications + push_subscriptions; `send-push` function +
  DB-webhook trigger; subscribe flow; Badging on unread.
- **P9 — القايد admin polish, Profile, members, settings; design-system additions; e2e pass + security review.**

Each phase: migration → `pnpm db:types` → Zod → queries → components/routes → gates (typecheck/lint/format/build)
→ RLS verification (anon denied, member-scope, admin-only) → security-review of new policies.
