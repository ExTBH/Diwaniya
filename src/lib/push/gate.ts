/**
 * The notifications gate POLICY — the single place that turns the honest push
 * status (see ./index.ts's truth model) into "may this member use the app yet?".
 *
 * It lives next to the truth model on purpose: the guard, the gate screen and the
 * dev bypass all ask this one question, so there is exactly one answer to audit.
 *
 * DECISIONS
 *   'pass'    — let them through.
 *   'enable'  — gate them on the enable screen; a tap can fix it.
 *   'recover' — gate them on the recovery screen; only OS settings can fix it.
 *
 * MAPPING, and why each case falls where it does
 * ----------------------------------------------
 *   unsupported → pass    The explicit exception: this device cannot do Web Push at
 *                         all (no PushManager, or iOS-in-a-tab). Gating it would be
 *                         a permanent lockout with no possible remedy.
 *   on          → pass    Already subscribed AND recorded. Nothing to ask for.
 *   off         → enable  Capability exists, permission is not blocked → a single
 *                         `subscribeToPush()` tap genuinely resolves this.
 *   denied      → recover The dangerous one. A page can NEVER re-prompt after a
 *                         denial, so the enable button would be a dead end; the
 *                         member gets OS instructions + a re-check instead.
 *   unknown     → pass    FAIL-OPEN, deliberately. `unknown` means we could not
 *                         reach the service worker or the DB — i.e. offline, or the
 *                         SW hasn't activated yet (the normal case in `pnpm dev`,
 *                         which registers no SW at all). In every one of those
 *                         situations `subscribeToPush()` would ALSO fail
 *                         ('no-service-worker' / 'failed'), so gating on `unknown`
 *                         puts the member on a screen whose only button cannot
 *                         work: a hard lockout caused by our own ignorance. We let
 *                         them in and re-decide on the next navigation, by which
 *                         point the status is usually knowable. The gate is a
 *                         nudge-with-teeth, not a tripwire on network failure.
 *
 * CACHING — the guard runs in `_app`'s `beforeLoad`, i.e. on EVERY in-app
 * navigation, and `getPushStatus()` costs a service-worker await plus a Supabase
 * round-trip. Uncached that would tax every tab change. So decisions are memoised
 * briefly, `unknown`-derived passes for much less time (they're the ones we want to
 * re-examine soon), and any user action that could change the answer calls
 * `invalidateNotificationGate()`. Concurrent callers share one in-flight check.
 */

import { can } from '~/lib/capabilities';
import { getPushStatus, type PushState, type PushStatus } from './index';

export type GateDecision = 'pass' | 'enable' | 'recover';

/** How long a confident decision is reused across navigations. */
const TTL_MS = 60_000;
/** A pass we only granted because we couldn't tell — re-check much sooner. */
const UNKNOWN_TTL_MS = 10_000;

interface CacheEntry {
  decision: GateDecision;
  at: number;
  ttl: number;
}

let cache: CacheEntry | null = null;
let inflight: Promise<GateDecision> | null = null;

/** Pure status → decision mapping (see the table above). Exported for the screen. */
export function decideFromState(state: PushState): GateDecision {
  switch (state) {
    case 'denied':
      return 'recover';
    case 'off':
      return 'enable';
    // 'on' | 'unsupported' | 'unknown'
    default:
      return 'pass';
  }
}

function remember(status: PushStatus): GateDecision {
  const decision = decideFromState(status.state);
  cache = {
    decision,
    at: Date.now(),
    ttl: status.state === 'unknown' ? UNKNOWN_TTL_MS : TTL_MS,
  };
  return decision;
}

/**
 * Ask the gate. Never prompts, never throws — a failure to determine anything is
 * reported as 'pass' (fail-open, same reasoning as `unknown` above).
 */
export async function notificationGate(): Promise<GateDecision> {
  // No Web Push on this device at all: answerable synchronously, and it must never
  // cost a round-trip or reach the gate screen.
  if (!can.webPush()) return 'pass';

  const hit = cache;
  if (hit && Date.now() - hit.at < hit.ttl) return hit.decision;

  inflight ??= (async () => {
    try {
      return remember(await getPushStatus());
    } catch {
      return 'pass';
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

/**
 * Drop the memo so the next `notificationGate()` re-reads the real status. Call
 * after anything that can change the answer: a subscribe attempt, an unsubscribe,
 * or the member tapping "re-check" after editing OS settings.
 */
export function invalidateNotificationGate(): void {
  cache = null;
}

/** Force a fresh read now (invalidate + ask). Used by the gate screen's re-check. */
export async function recheckNotificationGate(): Promise<GateDecision> {
  invalidateNotificationGate();
  return notificationGate();
}
