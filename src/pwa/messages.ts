/**
 * The message protocol between the app shell and the service worker
 * (`src/pwa/sw.ts`). Both sides import from here so the wire format can't drift.
 *
 * Only used by the deliberate "hard refresh" gesture (see
 * `src/lib/pwa/hardRefresh.ts` and `src/components/shell/PullToRefresh.tsx`).
 */

/** Ask a `waiting` worker to take over now instead of on the next cold start. */
export const SW_SKIP_WAITING = 'dwn:skip-waiting';

/**
 * Ask the ACTIVE worker to wipe every CacheStorage bucket and then re-run its
 * precache from the network. Doing the wipe inside the worker (rather than from
 * the page) is what keeps the app offline-capable afterwards: the same worker
 * that owns the precache refills it in the same step. Reply — `{ ok }` — comes
 * back on `event.ports[0]`.
 */
export const SW_PURGE_AND_REPRECACHE = 'dwn:purge-and-reprecache';

/** Reply payload for {@link SW_PURGE_AND_REPRECACHE}. */
export interface SwPurgeResult {
  ok: boolean;
}
