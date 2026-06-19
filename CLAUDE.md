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
  + client hydration.
- **All DB operations run client-side** against Supabase. **RLS is the entire security
  boundary** — see the Security section. The one exception is push *dispatch* (needs the VAPID
  private key), which lives in the `send-push` Edge Function only.
- **Mobile-only.** Design and test for phone viewports. No desktop layouts.

---

## ⭐ Required skills (`.agents/skills/`)

Before acting in these areas, **invoke the matching skill first** — it carries the rules and
patterns that override default behavior:

| When you are… | Use skill |
|---|---|
| Doing **anything** with Supabase (auth, client, edge functions, storage, config) | **`supabase`** |
| Doing **any DB work** (schema, migrations, RLS, queries, indexes, SQL) | **`supabase-postgres-best-practices`** |
| Doing **any planning, new feature, or implementation design** | **`improve-codebase-architecture`** |
| Touching **anything that affects the PWA** (service worker, manifest, offline, install, push) | **`pwa-development`** |
| Writing **Solid** components, stores, reactivity, or router code | **`solidjs`** |

These are mandatory, not optional. DB work typically uses **both** `supabase` and
`supabase-postgres-best-practices`. When a task spans areas (e.g. a feature that adds tables +
UI + offline), load each relevant skill.

---

## Commands (pnpm only — never hand-edit `package.json`)

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Add dep | `pnpm add <pkg>` / `pnpm add -D <pkg>` |
| Dev server | `pnpm dev` |
| Build | `pnpm build` |
| Lint | `pnpm lint` |
| Format | `pnpm format` |
| Typecheck | `pnpm typecheck` |
| Supabase local | `pnpm db:start` (`supabase start`) |
| New migration | `supabase migration new <name>` |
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
├── design-system.json               # ⭐ SOURCE OF TRUTH for all UI/UX (see below)
├── src/
│   ├── routes/                      # @tanstack/solid-router file-based routes
│   ├── features/<feature>/          # diwaniya, payments, spending, votes, events,
│   │   ├── components/               #   requests, rotation, members, ...
│   │   ├── queries.ts                # Supabase queries for the feature
│   │   └── schema.ts                 # zod schemas / types
│   ├── components/ui/               # design-system primitives (Kobalte + Tailwind tokens)
│   ├── lib/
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

## ⭐ Design system governance (`design-system.json`)

**`design-system.json` is the single source of truth for all UI/UX.** It defines themes
(light/dark), colors, semantic tokens, gradients, typography, spacing, radii, elevation,
Sadu motifs, iconography, component specs, navigation, domain model, and voice/tone.

Rules:
1. **Every UI change MUST conform to `design-system.json`.** Never introduce ad-hoc colors,
   spacing, radii, fonts, or component styles. Use only the tokens/specs defined there
   (exposed as Tailwind v4 `@theme` tokens / CSS custom properties — `--bg`, `--maroon`,
   `--gold`, etc.).
2. **When the user asks to change how something looks or behaves**, do **not** silently edit
   the code. First **ask the user to update `design-system.json`** (or propose the exact diff
   to it and get confirmation), **then update the related code** to match the new spec. The
   design system changes first; code follows.
3. Tailwind `@theme` tokens are **derived from** `design-system.json` — keep them in sync. If a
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

## Domain quick reference (see `design-system.json` → `domain`)

- **صندوق الشهر (fund):** monthly shared pot with a target + progress.
- **القسط (split):** fixed equal share per member (base 60 BHD).
- **دوران الكبار (major split rotation):** each month **3 random employed members** pay an
  extra fixed cut (30 BHD), drawn at end of month.
- **طلب (request):** a member proposes a purchase; enough approvals promote it to planned
  spending.
- **تصويت (vote):** majority group decision, options or yes/no, with deadline.
- **مناسبة (event):** gathering with date/time/place + RSVP.
- **Navigation:** bottom tab bar (home · payments · **center FAB** · more · profile) + a "more"
  hub. iOS-style bottom sheets preferred over full-screen modals.
