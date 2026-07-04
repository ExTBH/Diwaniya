/**
 * `_app` — the pathless guarded layout for every in-app screen. Its `beforeLoad`
 * enforces auth then standalone-install (the install gate); both throw redirects
 * on failure. The component renders the app shell: a scrolling content column
 * (with bottom padding so content clears the 72px nav + safe-area), the fixed
 * BottomNav with the center FAB, the Create + Location bottom sheets, and — in dev
 * builds only — the floating DevMenu (lazy-loaded so it never ships to prod).
 */
import { createFileRoute, Outlet } from '@tanstack/solid-router';
import { BottomNav, CreateSheet, LocationSheet, PullToRefresh } from '~/components/shell';
import { requireAuth, requireStandalone } from '~/lib/auth';

// The dev floating menu is mounted at the root route (so it's reachable on the
// /login and /install screens too — outside this guarded layout).

export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ location }) => {
    await requireAuth(location.href);
    await requireStandalone();
  },
  component: AppLayout,
});

function AppLayout() {
  return (
    <div class="bg-bg text-ink mx-auto flex min-h-dvh w-full max-w-md flex-col">
      {/* Scroll area — leave room for the 72px nav + iOS home indicator.
          Wrapped in PullToRefresh since standalone PWAs have no native gesture. */}
      <PullToRefresh>
        <div
          class="flex-1"
          style={{ 'padding-bottom': 'calc(72px + env(safe-area-inset-bottom) + 18px)' }}
        >
          <Outlet />
        </div>
      </PullToRefresh>

      <BottomNav />
      <CreateSheet />
      <LocationSheet />
    </div>
  );
}
