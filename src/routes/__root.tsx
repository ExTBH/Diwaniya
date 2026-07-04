import { createRootRoute, Outlet } from '@tanstack/solid-router';
import { createSignal, lazy, onMount, Show, Suspense } from 'solid-js';
import { BrandLoader, Toaster } from '~/components/ui';
import { useAuth } from '~/lib/auth';

// Minimum time the boot splash stays up, so the wordmark is actually seen rather
// than flashing away when auth resolves instantly.
const MIN_SPLASH_MS = 650;

// Dev-only floating panel, mounted at the ROOT so it's reachable on every screen
// — including /login and the /install gate (its install-bypass toggle is what
// lets you into the app on a non-standalone device). Both the lazy wrapper and
// the dynamic import sit behind `import.meta.env.DEV`, so prod tree-shakes it.
const DevMenu = import.meta.env.DEV ? lazy(() => import('~/lib/dev/DevMenu')) : null;

export const Route = createRootRoute({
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
