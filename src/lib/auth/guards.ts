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
 * Require the app to be running as an installed standalone PWA. Assumes auth is
 * already established by an outer guard. A dev-only bypass (the install gate
 * toggle in the dev menu) is dead-code-eliminated in production.
 */
export async function requireStandalone(): Promise<void> {
  await whenAuthReady();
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
