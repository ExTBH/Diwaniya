# Handoff — The Diwaniya (الديوانية)

A **mobile-only, offline-capable PWA** for a ~10-person group to manage their shared monthly
fund: dues/payments, spending, requests, votes, events, member rotation, notifications. RTL
Arabic, **Bahraini dialect (بحراني)**, "majlis night" identity with Sadu motifs.

This file is the practical handoff: **current state**, **how to run**, **architecture invariants**,
and — most importantly — the **gotchas** discovered while building, so you don't relearn them.
Read `CLAUDE.md` (the build contract) and `docs/PLAN.md` / `docs/FEATURES.md` for the spec.

---

## Current state

**All phases P4→P9 are built, gated, and verified**, plus a long polish round. Foundation
(P1–P3) pre-existed.

- **Auth**: email-OTP, invite-only. Onboarding forces name+phone on first Home load.
- **Money**: fund/payments (admin-authoritative), rotation draw (employed-only), split/fund config.
- **Spending/requests/budget**: spending is **القايد-only to log**; requests auto-promote to planned at threshold; budget chart.
- **Votes/events/instant-vote/food directory** — all with create flows + detail pages.
- **Notifications + Web Push plumbing + badging** (push delivery is deploy-gated, see gotchas).
- **القايد admin**: invite (email + optional username), employment toggle, settings, rotation draw, edit any member's details.
- **Polish**: branded الديوانية loader (boot + route pending), custom pull-to-refresh (wordmark fills 0→100 + haptics on Android), toasts for all mutation feedback, clickable member rows → member profiles, grouped "More" table view, light-mode default.

**Gates**: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm build` all pass. ~9 `solid/reactivity`
lint **warnings** remain (admin form fields seeding signals from props — benign, accepted).

**Nothing is committed yet** (per the owner's git policy — commit only when asked). The working
tree holds everything. 8 migrations under `supabase/migrations/`.

---

## How to run

```
pnpm install
pnpm db:start              # local Supabase (Docker)
pnpm dev --host 0.0.0.0    # bound to 0.0.0.0 so it's reachable over LAN / Tailscale
```

- **Login**: `admin@diwaniya.test` (القايد) or any `*@diwaniya.test` (ali, yousif, hamad, sayed,
  jasim, fadhel, mahmood, khalid, redha). It's **OTP** — the 6-digit code lands in **Mailpit**
  (`http://localhost:54324`, or `<tailscale-ip>:54324`). No passwords.
- **Dev menu**: the green wrench (bottom-start). It's mounted at the **root** so it's reachable on
  `/login` and `/install` too — its **install-bypass** toggle is how you get past the hard install
  gate in a browser. Also has route jumps, role/theme/payment sims, and **toast testers**.
- After login in a browser you hit the **install gate** (standalone-only). Use the dev menu's
  install-bypass → toggle on → tap a route → you're in.

---

## Architecture invariants (don't violate)

- **Static host (GitHub Pages)** — no runtime server. All DB ops are client-side under RLS. The
  only server code is two Edge Functions: `invite-member` and `send-push`.
- **RLS is the entire security boundary.** Every table: deny-by-default, per-op policies,
  ownership from `auth.uid()`. **Admin = JWT `app_metadata.is_admin`** via `public.is_admin()` —
  never a column, never client-trusted.
- **Money/decision integrity is server-side**: payment status (`enforce_payment_update` trigger),
  request promotion (`promote_request_on_approval`), vote winner / instant-vote result
  (`enforce_*_update`), rotation employed-only (`enforce_major_employed`). Column-scoped grants bound
  what's writable; triggers bound the values. Don't move these to the client.
- **Zod 1:1 with the DB**: every table has a Zod mirror in its feature `schema.ts`; parse on read
  and on write. After any schema change: migration → `pnpm db:types` → update the Zod mirror.
- **Supabase is code-only**: schema/RLS/policies/functions live in `supabase/migrations/`. No dashboard click-ops.
- **RTL ar-BH always**: logical properties (ms/me/start/end), Arabic-Indic numerals + BHD via
  `lib/format`, Lucide icons only, design tokens only (no ad-hoc colors). `design/design-system.json`
  is the source of truth for UI.
- **`capabilities.ts` gates every optional Web API** (#available discipline) + the
  `eslint-plugin-compat` `settings.polyfills` allowlist is the assertion "this case is handled."

---

## ⚠️ Gotchas (the expensive lessons)

### Build / tooling

- **lucide-solid floods dev with ~1700 requests.** Its package `solid` export condition (added to
  Vite's resolve.conditions by vite-plugin-solid) points at raw per-icon `.jsx` source, so every
  `import { X } from 'lucide-solid'` pulls the whole barrel as separate modules in dev. Fixed in
  `vite.config.ts`: a **dev-only** `resolve.alias` to the prebuilt ESM (`dist/esm/lucide-solid.mjs`)
  - `optimizeDeps.include: ['lucide-solid']` so it's pre-bundled into one dep. Prod keeps the source
    path (tree-shakes fine). If icons ever render wrong in dev, this alias is why.
- **Service worker caches stale dev code.** The dev SW is **disabled** (`devOptions.enabled: false`)
  and `entry-client.tsx` unregisters any leftover SW + clears caches in dev. If an **installed dev
  PWA** shows old code, you must **delete it from the home screen and re-add** (iOS won't drop a
  registered SW otherwise). Prod SW is real (offline cache) with `registerType: 'autoUpdate'`.

### Solid reactivity

- **Optimistic-then-refetch flashes Suspense.** A refetching `createResource` re-suspends, so its
  `<Suspense>` flashes the skeleton like a reload. Two fixes in use: (A) where the optimistic
  `mutate` already equals server truth (payments, members) — **drop the success-refetch, reconcile
  only on failure**; (B) where the server derives displayed state (requests promotion, vote winner,
  tallies — votes/events/instant-vote/requests) — **wrap the refetch in `useTransition`/`startTransition`**
  so it updates without re-suspending. Keep the error-rollback either way. Don't reintroduce a plain
  success-path `refetch()`.
- **Controlled-input sanitize that no-ops won't re-render.** If you sanitize input and the result
  equals the current model, Solid won't re-render, so a rejected char visually sticks. The
  `InputGroup` `sanitize` prop forces `el.value` in the handler. Reuse it instead of rolling your own.
- **`import.meta.env.DEV` in a JSX child slot is NOT tree-shaken.** Solid wraps JSX-child
  expressions in a reactive memo, so `{import.meta.env.DEV ? <A/> : <B/>}` keeps both branches in
  prod. Put the ternary in a **plain `const` outside JSX** (or a top-level `if`) so esbuild folds it.
  (See the dev-only InputGroup in `login.tsx`.)

### Routing (TanStack flat routes)

- **`foo.tsx` + `foo.$id.tsx` makes `foo.tsx` a parent layout** that needs an `<Outlet>`, so the
  detail page renders nothing/wrong. Fix: name the list **`foo.index.tsx`** with
  `createFileRoute('/_app/foo/')` and keep `foo.$id.tsx` as a sibling. Done for votes, events,
  instant-vote, members. If you add a new list+detail pair, do the same.

### Auth / PWA

- **iOS `navigator.standalone` exists even when false** — `'standalone' in navigator` is always true
  on iOS Safari, which silently defeated the install gate. `can.standalone()` reads the VALUE.
- **Install gate** redirects non-standalone users to `/install`; the dev menu (root-mounted) is how
  you bypass it locally. The iOS install steps are **version-aware** (iOS 26 moved Share under the
  "•••" menu) — see `routes/install.tsx`.
- **OTP email config is subtle**: top-level `[auth] enable_signup=false` (invite-only) but
  `[auth.email] enable_signup=true` — if you set the email one to false, the email OTP provider is
  **disabled entirely** and login breaks. The OTP code is rendered via the `magic_link` template
  (`supabase/templates/`). The seed inserts auth users with **empty-string** GoTrue token columns
  (NULL crashes GoTrue's scanner → 500 on `/otp`).

### Local-only limitations

- **The legacy `SERVICE_ROLE_KEY` fails locally** (`PGRST301: JWT cryptographic operation failed`)
  against this stack's new key signing — so `send-push`'s service-role query 500s **locally only**;
  it's correct on a properly-keyed cloud deploy. Real Web Push needs HTTPS + deployed function + a
  real push service anyway. (Web Vibration / pull-to-refresh haptics are **Android-only** — silent
  no-op on iOS; there's no programmatic web haptic on iOS.)
- **DB resets regenerate user UIDs**, so a browser session from before a `db reset` goes stale
  (reads still work via the valid JWT signature, but mutations fail FK on the dead uid). Re-login
  after a reset. The seed also has **no phone numbers**, so every seeded user triggers the
  name+phone onboarding sheet on first Home load (intended).

### Migrations

- Several early fixes **edited migrations in place** (fine pre-commit, since the DB is reproducible
  via `db reset`); later admin/spending changes are **new forward migrations**. Once you push to a
  cloud project, switch to forward-only migrations. Verify the `auto_enable_rls` event trigger
  installs on the first cloud `db push` (it needs privileges the local `postgres` role happens to
  have — it's only a backstop, every table also enables RLS explicitly).

---

## Patterns to reuse (so the app stays consistent)

- **Feedback = toasts**, never inline banners (they shift layout). `import { toast } from '~/lib/toast'`
  → `toast.success/error/show`. The `<Toaster>` is mounted at root. Only the login form keeps an
  inline auth error.
- **Loading = the الديوانية wordmark** (`BrandLoader`) for full-page/route loads; **Boneyard-style
  `Skeleton`** for in-section content. Pull-to-refresh uses the same wordmark.
- **Member avatars are clickable** via `MemberAvatar` (→ `/members/$id`); whole member rows are
  clickable too (inner buttons `stopPropagation`).
- **Per-feature lazy chunks** — routes/features code-split automatically; keep named imports.

---

## What remains (deploy-only — not done)

1. Create the cloud Supabase project; set the GitHub secrets listed in `.github/workflows/deploy.yml`.
2. `supabase db push` + `supabase config push` (auth settings + email templates) to cloud.
3. Provide production `SEND_PUSH_SECRET` + a **fresh VAPID keypair** (the local `supabase/functions/.env`
   values are dev-only and gitignored — rotate them).
4. Verify `auto_enable_rls` installs on cloud; confirm real Web Push end-to-end on an installed PWA.
5. First deploy → the prod service worker turns on; `autoUpdate` + `skipWaiting` roll installed PWAs
   onto new versions on next launch.

Everything else works locally against `pnpm db:start`.
