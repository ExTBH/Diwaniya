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

/** Require the JWT `is_admin` claim; otherwise bounce to home. */
export async function requireAdmin(): Promise<void> {
  await whenAuthReady();
  if (!authState.isAdmin()) {
    throw redirect({ to: '/' });
  }
}
