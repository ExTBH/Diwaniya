# The Diwaniya — الديوانية

A **mobile-only, offline-capable PWA** for a 10-member group to manage their shared monthly
fund: dues/payments, spending, requests, votes, events, member rotation, and reminders.
RTL Arabic, **Bahraini dialect (بحراني)** voice. "Majlis night" visual identity with Bahraini
Sadu textile motifs.

This file is the contract for how this codebase is built. Follow it exactly.

---

## Stack & hosting

- **App:** Vite + **Solid** + **`@tanstack/solid-router`** — a prerendered **SPA**. Not SSR.
- **Hosting:** GitHub Pages at **`diwaniya.extbh.dev`** (root `/`, via `public/CNAME`).
- **Backend:** **Supabase** (Postgres + Auth + Storage). **Local-first dev** via `supabase start`.
- **UI:** **Kobalte** unstyled primitives + **Tailwind v4** design system.
- **Push:** Web Push; dispatch via a **Supabase Edge Function** (the only server-side code).
- **Package manager:** **pnpm only.**

### Hard platform constraints (do not violate)

- **GitHub Pages is static-only.** There is **no runtime server**. Never write or rely on
  TanStack server functions, SSR-at-runtime, or API routes. Everything is build-time prerender
  plus client-side hydration.
- **All DB operations run client-side** against Supabase. **RLS is the entire security
  boundary** — see the Security section. The one exception is push _dispatch_ (needs the VAPID
  private key), which lives in the `send-push` Edge Function only.
- **Mobile-only.** Design and test for phone viewports. No desktop layouts.

---

## ⭐ Required skills (`.agents/skills/`)

Before acting in these areas, **invoke the matching skill first** — it carries the rules and
patterns that override default behavior:

| When you are…                                                                                 | Use skill                              |
| --------------------------------------------------------------------------------------------- | -------------------------------------- |
| Doing **anything** with Supabase (auth, client, edge functions, storage, config)              | **`supabase`**                         |
| Doing **any DB work** (schema, migrations, RLS, queries, indexes, SQL)                        | **`supabase-postgres-best-practices`** |
| Doing **any planning, new feature, or implementation design**                                 | **`improve-codebase-architecture`**    |
| Touching **anything that affects the PWA** (service worker, manifest, offline, install, push) | **`pwa-development`**                  |
| Writing **Solid** components, stores, reactivity, or router code                              | **`solidjs`**                          |

These are mandatory, not optional. DB work typically uses **both** `supabase` and
`supabase-postgres-best-practices`. When a task spans areas (e.g. a feature that adds tables +
UI + offline), load each relevant skill.

---

## Commands (pnpm only — never hand-edit `package.json`)

| Task                | Command                                |
| ------------------- | -------------------------------------- |
| Install             | `pnpm install`                         |
| Add dep             | `pnpm add <pkg>` / `pnpm add -D <pkg>` |
| Dev server          | `pnpm dev`                             |
| Build               | `pnpm build`                           |
| Lint                | `pnpm lint`                            |
| Format              | `pnpm format`                          |
| Typecheck           | `pnpm typecheck`                       |
| Supabase local      | `pnpm db:start` (`supabase start`)     |
| New migration       | `supabase migration new <name>`        |
| Regenerate DB types | `pnpm db:types` (`supabase gen types`) |

Always add dependencies via `pnpm add`. Never manually edit dependency versions.

---

## Repo structure

```
diwaniya/
├── .github/workflows/deploy.yml     # pnpm build → deploy dist/ to GitHub Pages
├── public/
│   ├── CNAME                        # diwaniya.extbh.dev
│   ├── icons/  apple-splash/        # PWA icons (maskable) + iOS standalone splash
├── design/design-system.json        # ⭐ SOURCE OF TRUTH for all UI/UX (see below)
├── src/
│   ├── routes/                      # @tanstack/solid-router file-based routes
│   ├── features/<feature>/          # diwaniya, payments, spending, votes, events,
│   │   ├── components/               #   requests, rotation, members, ...
│   │   ├── queries.ts                # Supabase queries for the feature
│   │   └── schema.ts                 # zod schemas / types
│   ├── components/ui/               # design-system primitives (Kobalte + Tailwind tokens)
│   ├── lib/
│   │   ├── data/                    # ⭐ createListResource / createRecordResource (+ Section)
│   │   ├── supabase/                # client.ts, types.gen.ts
│   │   ├── auth/                    # session context + route guards
│   │   ├── push/                    # subscribe + install/permission flow
│   │   ├── capabilities.ts          # ⭐ runtime Web-API gates (the #available layer)
│   │   ├── format.ts                # Arabic-Indic numerals, BHD currency, dates
│   │   └── i18n/                    # ar-BH strings (Bahraini dialect)
│   ├── pwa/sw.ts                    # service worker: push + notificationclick
│   ├── styles/                      # Tailwind v4 entry + @theme tokens
│   ├── router.tsx  entry-client.tsx
├── supabase/
│   ├── config.toml  seed.sql
│   ├── migrations/                  # schema + RLS policies (versioned SQL)
│   └── functions/send-push/         # VAPID dispatch (service-role, server-only)
```

---

## ⭐ Design system governance (`design/design-system.json`)

**`design/design-system.json` is the single source of truth for all UI/UX.** It defines themes
(light/dark), colors, semantic tokens, gradients, typography, spacing, radii, elevation,
Sadu motifs, iconography, component specs, navigation, domain model, and voice/tone.

Rules:

1. **Every UI change MUST conform to `design/design-system.json`.** Never introduce ad-hoc colors,
   spacing, radii, fonts, or component styles. Use only the tokens/specs defined there
   (exposed as Tailwind v4 `@theme` tokens / CSS custom properties — `--bg`, `--maroon`,
   `--gold`, etc.).
2. **When the user asks to change how something looks or behaves**, do **not** silently edit
   the code. First **ask the user to update `design/design-system.json`** (or propose the exact diff
   to it and get confirmation), **then update the related code** to match the new spec. The
   design system changes first; code follows.
3. Tailwind `@theme` tokens are **derived from** `design/design-system.json` — keep them in sync. If a
   token isn't in the design system, it doesn't exist.
4. **Icons:** Lucide only, line/outline, `currentColor`, sized at `1em`. **No emoji in UI
   chrome** — emoji are allowed only inside user-authored content and sparingly in copy.
5. Respect component contracts (radius/padding/weight) exactly as specified per component
   (`buttonPrimary`, `card`, `raisedCard`, `bottomSheet`, `bottomNav`, `fab`, etc.).

---

## RTL, Arabic & formatting (non-negotiable)

- Root `dir="rtl"`, `lang="ar"`, locale `ar-BH`. Mirror all leading/trailing logic; prefer
  CSS logical properties (`inline-start`/`inline-end`, `ms-*`/`me-*`) over left/right.
- **All digits render as Arabic-Indic** (٠١٢٣٤٥٦٧٨٩). Use `lib/format.ts` — never raw numbers
  in the UI.
- **Currency:** BHD, symbol `د.ب`, **3 decimals**. Format e.g. `٤٥٠٫٠٠٠ د.ب`.
- Amounts, dates, and stats use the **Reem Kufi** numeric font; headings **Aref Ruqaa**; body
  **Tajawal** — per the typography scale in the design system.
- **Voice:** warm Bahraini dialect, like friends in the majlis — never corporate/stiff. Follow
  the `voice.do` / `voice.dont` examples.
- **Fonts:** self-host (e.g. Fontsource) the design-system font families rather than the Google
  CDN — required for offline PWA and to avoid external CDN dependency. Same families/weights.

---

## Browser targeting & the `#available` discipline

Single source of truth is **`browserslist`** in `package.json`, scoped to mobile:

```
iOS >= 16.4
Safari >= 16.4
ChromeAndroid >= 120
not dead
```

Two separate axes — handle each with the right tool:

1. **JS/CSS syntax** (transpilable) → driven automatically from browserslist into the Vite/
   esbuild `build.target`. **Never hand-gate syntax.** esbuild downlevels or errors.
2. **Runtime Web APIs** (NOT transpilable — `startViewTransition`, `PushManager`,
   `navigator.share`, etc.):
   - **Static check:** `eslint-plugin-compat` errors when you use an API unsupported by the
     target set. Treat these errors as blocking.
   - **Runtime gate:** wrap every newer/optional Web API in a guard from
     **`src/lib/capabilities.ts`** with a graceful fallback (our `#available` analog).
   - **The loop:** call gated API → lint errors → wrap it in a `capabilities` guard → add that
     API to `eslint-plugin-compat`'s `settings.polyfills` allowlist. The allowlist entry is
     your assertion "the unavailable case is handled." **Never** leave a raw, unguarded Web API.

Rule: **No raw optional Web API outside a `capabilities` guard.**

---

## Bundle optimization (async imports + tree-shaking)

The app must ship the smallest possible bundle — it's a mobile PWA on cellular.

- **Tree-shaking is enabled** (Vite/Rollup, `"sideEffects": false` in `package.json` except for
  CSS and the service worker). Author all modules side-effect-free so dead code is dropped.
- **Async / dynamic imports for code-splitting.** Routes are **lazily loaded** via the router's
  lazy route APIs. Anything heavy or rarely-used (charts, the create bottom-sheet flows, QR,
  export, edge-only logic) is `import()`-ed on demand, **never** in the initial chunk.
- **Per-feature splitting:** each `src/features/<feature>` should resolve to its own async chunk
  so the home screen doesn't pull in votes/events/rotation code.
- **Named imports only** from libraries that support it (e.g. `import { X } from 'lucide-solid'`)
  — never namespace/`import * as` from large libs, it defeats tree-shaking.
- Keep an eye on the bundle: prefer the smallest dependency that does the job; question anything
  that lands in the initial chunk.

---

## UI loading, Suspense & data fetching

**All screen data goes through `src/lib/data`** — `createListResource` (a list) or
`createRecordResource` (one record). They are `createResource` + a keyed `reconcile` store, and
they exist because a bare resource has two failure modes this app had everywhere: a refetch
**re-suspends** the boundary (the section, or the whole route, flashes back to skeletons to change
one row), and `<For>` being reference-keyed **rebuilds every row** from the fetch's new objects.
Read the module docstrings before changing them — the `.latest`-only read and the `<Sync>`
placement are load-bearing, and both were bugs first.

- **Never `createResource` + `<Suspense>` by hand for screen data.** Use the primitives, and render
  the data inside the resource's own **`<x.Section skeleton={…} error={(retry) => …}>`** — that is
  what owns the section's Suspense skeleton and its ErrorBoundary retry, and what keeps the read
  inside _that_ boundary. A resource whose `Section` (or `Sync`) never renders never syncs.
- **A second resource sharing one section** (a config singleton read beside a list) mounts
  **`<other.Sync />`** inside that Section. A plain `createResource` read inside a Section is fine
  only if nothing ever refetches it — its refetch re-suspends the boundary it's read in.
- **Mutations do the small thing:** `remove(id)` after a delete, `patch(id, changes)` for a field
  (both instant, no round trip), and `refresh()` only for state the SERVER derives (roll-up counts,
  a promotion, an ordering change). `refresh()` never re-suspends; it reconciles row by row.
- **Never put a change-version signal in a resource's SOURCE.** A source change leaves the resource
  unresolved, which re-suspends every section reading it. Key on the real key and drive updates with
  `createEffect(on(version, () => void x.refresh(), { defer: true }))`.
- **A keyed list that switches keys** (the month stepper) shows its skeleton again via
  `<Show when={!x.stale()} fallback={skeleton}>` — holding another month's rows under this month's
  heading is a lie; a same-key refresh is not stale and must not flash.
- **A component holding an optimistic override of a prop must clear it** when the server value
  lands (`createEffect(on(() => props.x, () => setOverride(null), { defer: true }))`). Rows are
  reconciled in place now, so a card is no longer destroyed and rebuilt by its host's refresh —
  which is what used to reset those signals.
- **Skeletons come from Boneyard** (`boneyard-js`), surfaced through a thin Solid adapter at
  `components/ui/Skeleton.tsx` (no official Solid build exists) — bones styled with design tokens.
  Never hand-roll one-off skeleton divs.
- **`design/design-system.json` is the foundation, not a feature list** — it defines tokens,
  components, motion and UX behaviour. Never add features/screens to it; new screens compose it.

## Schema validation — Zod, tied 1:1 to Supabase

**Zod is the single validation layer for all data crossing a boundary** (DB reads/writes, forms,
edge-function payloads, push payloads).

- **Every table has a Zod schema kept 1:1 with its Postgres shape** in the owning feature's
  `schema.ts`. The generated `types.gen.ts` is the type-level mirror; the Zod schema is the
  runtime mirror — they must agree. When the DB schema changes: migration → `pnpm db:types` →
  update the matching Zod schema in the same change.
- **Validate on the way in and on the way out.** Parse Supabase query results with the Zod
  schema before they enter app state (the client is untrusted of its own cache/network too), and
  parse all form/user input before any insert/update.
- Derive TS types from Zod (`z.infer`) for app-level models; reserve `types.gen.ts` for the raw
  DB row shapes the client library returns.
- Insert/update payloads use **dedicated input schemas** (omit DB-managed columns like `id`,
  `created_at`, and anything the RLS policy derives from `auth.uid()`).

---

## Supabase is managed entirely in code

No click-ops. The Supabase project is reproducible from this repo alone.

- **All schema, RLS policies, functions, triggers, roles, and config** live as versioned SQL
  **migrations** under `supabase/migrations/` and in `supabase/config.toml` — **never** created
  or edited through the Supabase dashboard.
- Edge Functions live in `supabase/functions/` and deploy from the repo.
- Local dev (`supabase start`) runs the exact same migrations as production; if it's not in a
  migration, it doesn't exist. Changes flow code → `db push`, never the reverse.

---

## Security — RLS is the whole boundary

The Supabase anon key is public by design; client code is fully untrusted. Therefore:

- **Every table:** `enable row level security`, **deny-by-default**, explicit policies per
  operation (select/insert/update/delete). No policy = no access.
- **`user_id` / ownership is always derived from `auth.uid()` inside the policy** — never
  trusted from a client-supplied column or payload.
- Membership/visibility (who can see/act in the diwaniya) is enforced **in policies**, not in
  client filters. Client-side filtering is UX only, never a security control.
- Money-sensitive logic (dues owed, rotation draw, fund totals) must be enforced server-side
  via RLS + DB constraints/functions where integrity matters — do not trust client writes.
- **Service-role key** is used **only** inside the `send-push` Edge Function. It must **never**
  appear in the client bundle or any `src/` file.
- RLS policies live as **versioned SQL migrations** so the security model is reviewable and
  reproducible. After any schema change, regenerate types (`pnpm db:types`) and run a security
  review of the new/changed policies.

---

## Tooling & quality gates

- **Strict ESLint (flat config) + Prettier**, latest versions, installed via pnpm.
- **Strict TypeScript** (`strict: true`, no implicit any). DB types are generated, not
  hand-written.
- Lint, format, and typecheck must pass before anything is considered done.
- `eslint-plugin-compat` is part of the lint gate (see API targeting above).

---

## Domain quick reference (see `design/design-system.json` → `domain`)

- **صندوق الشهر (fund):** monthly shared pot. Its target is the **sum of the month's أقساط** —
  never typed, never projected from settings.
- **القسط (split):** what **one member owes for one month**, as a single amount. القايد sets
  every member's own قسط when he **composes the month** (`set_month_composition`, one
  transaction: the month, every payment row, the target). `diwaniya.base_split` is only what
  the composition sheet PRE-FILLS a row with.
- **الكبار (major):** a **mark** on a member for one month — "this one is carrying more this
  month". It carries no money of its own: that member's قسط already says what they owe. No
  random draw, no default count, no default cut; `payments.is_major`, chosen again every month.
- **طلب (request):** a member proposes a purchase; enough approvals promote it to planned
  spending.
- **تصويت (vote):** majority group decision, options or yes/no, with deadline.
- **مناسبة (event):** gathering with date/time/place + RSVP.
- **Navigation:** bottom tab bar (home · payments · **center FAB** · more · profile) + a "more"
  hub. iOS-style bottom sheets preferred over full-screen modals.

---

## Deployment & live ops (state as of 2026-08-31)

- **Live Supabase project:** `nfqgbxsfvocqbptqxept` — fully deployed (all migrations, edge
  functions `send-push` / `invite-member` / `keepalive`, function secrets, auth config).
- **CI is the deploy path.** Every push to `main` runs `.github/workflows/deploy.yml`:
  `db push` → **`config push`** → `functions deploy` → `secrets set` → Pages build.
  Changing anything under `supabase/` (including `config.toml`) deploys itself — never
  click-ops the dashboard.
- **Per-environment auth config** lives in `config.toml` under `[remotes.production]`
  (e.g. prod `site_url = https://diwaniya.extbh.dev`); base `[auth]` keeps local-dev values.
- **Per-environment runtime config** (push dispatch URL/secret, keepalive URL) lives in the
  RLS-locked **`public.app_config` table** (read via `get_app_config()` by definer functions) —
  NOT in GUCs: hosted Supabase denies `alter database/role set app.*`. Upsert rows there when
  URLs/secrets change.
- **One-off prod SQL:** `supabase db query "<sql>" --linked` (psql is not installed here).
- **CLI auth:** the token in the macOS keychain was **revoked** during rotation — before any
  manual management-API CLI command, run `supabase login` with a fresh token (from
  supabase.com/dashboard/account/tokens). CI uses the `SUPABASE_ACCESS_TOKEN` repo secret
  (current, full-access). Never commit tokens; delete any local token file after use.
- **Git identity:** GitHub email privacy is on — commits must use
  `84900328+ExTBH@users.noreply.github.com` (already set in local git config).
- **Keepalive:** daily pg_cron (`keepalive-daily`, 01:00 UTC) → pg_net → `keepalive` edge
  function keeps the free-tier project from pausing. Chores generator runs at 03:30 UTC.
- **Local quirk:** Docker Desktop wedges often — `pkill -f "Docker Desktop"; open -a Docker`,
  poll `docker info`. The local edge-runtime container can stay dead after restarts
  (`docker start supabase_edge_runtime_diwaniya`).
