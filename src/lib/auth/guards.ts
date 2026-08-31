/**
 * Route `beforeLoad` guards for @tanstack/solid-router. Each awaits the initial
 * auth load, then either returns (allow) or throws a redirect.
 */
import { redirect } from '@tanstack/solid-router';
import { can } from '~/lib/capabilities';
import { devState } from '~/lib/dev/store';
import { useAuth, whenAuthReady } from './store';

const authState = useAuth();

/** Require a signed-in session; otherwise send to the login screen. */
export async function requireAuth(redirectHref?: string): Promise<void> {
  await whenAuthReady();
  if (authState.status() !== 'signedIn') {
    throw redirect({ to: '/login', search: redirectHref ? { redirect: redirectHref } : {} });
  }
}

/**
 * Require the app to be running as an installed standalone PWA.
 *
 * Deliberately does NOT touch auth: this is the OUTERMOST gate, enforced from the
 * root route so it runs ahead of `requireAuth` on every screen — including /login.
 * A visitor who opens the URL in a browser tab therefore never reaches the login
 * form; they're sent to /install first and sign in from the installed app. That
 * ordering is only safe because login is email-OTP with a typed 6-digit code
 * (`supabase/templates/magic_link.html` sends `{{ .Token }}`, no click-through
 * link) — if a magic-link/callback URL is ever introduced, it MUST be exempted
 * here, or the link will open in Safari and dead-end on this gate.
 *
 * Synchronous by design (no `whenAuthReady()`): the install decision is pure
 * display-mode, and awaiting auth here would gate the install screen behind a
 * session lookup it doesn't need.
 *
 * A dev-only bypass (the install-gate toggle in the dev menu) is dead-code-
 * eliminated in production.
 */
export function requireInstalled(): void {
  const installed = can.standalone() || (import.meta.env.DEV && devState.installBypassed());
  if (!installed) {
    throw redirect({ to: '/install' });
  }
}

/**
 * Require notifications to be enabled on this device for the signed-in member.
 *
 * PLACE IN THE GUARD ORDER — third, and it must stay there:
 *   1. root route      → `requireInstalled()`  (standalone PWA, auth-free)
 *   2. `_app` beforeLoad → `requireAuth()`     (a session exists)
 *   3. `_app` beforeLoad → `requireNotifications()`  ← here
 *
 * Both later steps live in `_app`'s `beforeLoad`, which is what guarantees the
 * ordering: this is per-MEMBER state, so it cannot run before auth; and on iOS
 * Safari `PushManager` only exists inside an installed standalone PWA, so gating a
 * non-installed visitor on notifications would demand something their browser
 * physically cannot offer — the install gate has to clear first.
 *
 * Because /login, /install and /enable-notifications all sit OUTSIDE the `_app`
 * layout, none of them is gated by this, and there is no loop: the gate screen
 * re-asks the same memoised decision and sends the member on the moment it says
 * 'pass'.
 *
 * `~/lib/push/gate` is `import()`-ed so lib/push (and its zod schema) stays out of
 * the app-shell chunk — same reason `_app` dynamic-imports the launch sync.
 *
 * Fail-open on `unsupported` and on `unknown`; see the mapping table in
 * `~/lib/push/gate`. A dev-only bypass keeps local development possible (there is
 * no service worker in `pnpm dev`) and is dead-code-eliminated in production.
 */
export async function requireNotifications(redirectHref?: string): Promise<void> {
  if (import.meta.env.DEV && devState.notificationsBypassed()) return;
  // Cheap synchronous exit for a device that can't do Web Push at all — no chunk
  // fetch, no round-trip, and no chance of ever seeing the gate.
  if (!can.webPush()) return;

  const { notificationGate } = await import('~/lib/push/gate');
  if ((await notificationGate()) === 'pass') return;

  throw redirect({
    to: '/enable-notifications',
    search: redirectHref ? { redirect: redirectHref } : {},
  });
}

/** Require the JWT `is_admin` claim; otherwise bounce to home. */
export async function requireAdmin(): Promise<void> {
  await whenAuthReady();
  if (!authState.isAdmin()) {
    throw redirect({ to: '/' });
  }
}
