import { createRootRoute, Outlet } from '@tanstack/solid-router';
import { createSignal, lazy, onMount, Show, Suspense } from 'solid-js';
import { BrandLoader, Toaster } from '~/components/ui';
import { requireInstalled, useAuth } from '~/lib/auth';

// Minimum time the boot splash stays up, so the wordmark is actually seen rather
// than flashing away when auth resolves instantly.
const MIN_SPLASH_MS = 650;

// Dev-only floating panel, mounted at the ROOT so it's reachable on every screen
// — including /login and the /install gate (its install-bypass toggle is what
// lets you into the app on a non-standalone device). Both the lazy wrapper and
// the dynamic import sit behind `import.meta.env.DEV`, so prod tree-shakes it.
const DevMenu = import.meta.env.DEV ? lazy(() => import('~/lib/dev/DevMenu')) : null;

/**
 * The install gate lives on the ROOT route so it runs before every other guard —
 * `_app`'s `requireAuth` included. Opening the URL in a plain browser tab lands on
 * /install, not on /login: the PWA route comes first, then you sign in from the
 * installed app.
 *
 * /install itself is the one exemption, or the redirect would chase its own tail.
 * The comparison is on `pathname` (not `href`) so a stray `?redirect=…` can't slip
 * past it, and the app is served from the domain root (`public/CNAME`), so there is
 * no base path to strip.
 */
const GATE_EXEMPT = '/install';

export const Route = createRootRoute({
  beforeLoad: ({ location }) => {
    if (location.pathname !== GATE_EXEMPT) {
      requireInstalled();
    }
  },
  component: RootLayout,
});

function RootLayout() {
  const auth = useAuth();
  const [minElapsed, setMinElapsed] = createSignal(false);
  onMount(() => {
    setTimeout(() => setMinElapsed(true), MIN_SPLASH_MS);
  });

  // Boot splash: the animated الديوانية wordmark, shown until BOTH the session/
  // profile have resolved (status leaves 'loading') AND the minimum splash time
  // has passed — so it's reliably visible on every cold start, not a flash.
  const ready = (): boolean => auth.status() !== 'loading' && minElapsed();

  return (
    <div class="bg-bg text-ink min-h-dvh">
      <Show when={ready()} fallback={<BrandLoader fullscreen size="lg" />}>
        <Outlet />
      </Show>
      {import.meta.env.DEV && DevMenu && (
        <Suspense>
          <DevMenu />
        </Suspense>
      )}
      {/* Toast overlay — app-wide, never shifts layout. */}
      <Toaster />
    </div>
  );
}
