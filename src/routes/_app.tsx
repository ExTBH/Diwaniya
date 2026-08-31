/**
 * `_app` — the pathless guarded layout for every in-app screen. Its `beforeLoad`
 * enforces auth then standalone-install (the install gate); both throw redirects
 * on failure. The component renders the app shell: a scrolling content column
 * (with bottom padding so content clears the 72px nav + safe-area), the fixed
 * BottomNav with the center FAB, the Create + Location bottom sheets, and — in dev
 * builds only — the floating DevMenu (lazy-loaded so it never ships to prod).
 *
 * It also owns the Web Push self-heal: once per launch (and again when the app is
 * brought back to the foreground after a while) it re-syncs this device's push
 * subscription with the DB. See `syncPushSubscription` — it is idempotent, never
 * prompts, and does nothing unless permission is already granted. This is what
 * repairs a member whose `push_subscriptions` row went missing (old ownership bug,
 * or a 404/410 prune by send-push) without them having to reinstall the PWA.
 */
import { createFileRoute, Outlet } from '@tanstack/solid-router';
import { onCleanup, onMount } from 'solid-js';
import { BottomNav, CreateSheet, LocationSheet, PullToRefresh } from '~/components/shell';
import { requireAuth } from '~/lib/auth';

/** Don't re-check more than once every 5 minutes on foreground returns. */
const RESYNC_INTERVAL_MS = 5 * 60 * 1000;

// The dev floating menu is mounted at the root route (so it's reachable on the
// /login and /install screens too — outside this guarded layout).

export const Route = createFileRoute('/_app')({
  // Auth only. The install gate is enforced on the ROOT route (see __root.tsx), so
  // by the time this runs we are already standalone — checking again here would
  // duplicate a rule that must have exactly one home.
  beforeLoad: async ({ location }) => {
    await requireAuth(location.href);
  },
  component: AppLayout,
});

function AppLayout() {
  // Push re-sync. The module is `import()`-ed so lib/push (+ its zod schema) stays
  // out of the shell chunk, and the whole thing is fire-and-forget: a failure here
  // must never affect rendering.
  onMount(() => {
    let last = 0;

    const run = (): void => {
      const now = Date.now();
      if (now - last < RESYNC_INTERVAL_MS) return;
      last = now;
      void import('~/lib/push').then(({ syncPushSubscription }) => syncPushSubscription());
    };

    run();

    // A standalone PWA resumed from the background never re-mounts, so listen for
    // the app coming back to the foreground too (throttled by RESYNC_INTERVAL_MS).
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    onCleanup(() => document.removeEventListener('visibilitychange', onVisible));
  });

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
