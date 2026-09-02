import { createSignal, onCleanup } from 'solid-js';

/**
 * A signal holding "now", re-emitting on an interval, so a relative label keeps
 * telling the truth while somebody is looking at it.
 *
 * A relative time rendered once is correct once. `formatTimeUntil(deadline)` inside
 * plain JSX is computed at render and then frozen: a vote closing «خلال ١٠ دقايق»
 * still claims ten minutes nine minutes later, which is the same class of wrongness
 * as rounding it to a day — the number simply drifts instead of starting wrong.
 * Reading `now()` inside the label makes it a reactive dependency, so the label
 * re-renders on each tick.
 *
 * The interval is cleared with `onCleanup`, so it dies with the owning component
 * rather than outliving an unmounted screen. Default 30s: fine enough that a
 * minute-granular label is never more than half a minute stale, coarse enough to be
 * invisible on a phone battery. Callers showing seconds should pass something
 * tighter; callers showing days do not need this at all.
 *
 * Only for DISPLAY. Nothing security- or money-relevant may hang off a client clock
 * — deadlines are enforced server-side by the ballot trigger, and this changes what
 * a member reads, never what they may do.
 */
export function useNow(intervalMs = 30_000): () => Date {
  const [now, setNow] = createSignal(new Date());

  const timer = setInterval(() => setNow(new Date()), intervalMs);
  onCleanup(() => clearInterval(timer));

  return now;
}
