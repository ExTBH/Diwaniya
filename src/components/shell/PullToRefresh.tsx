/**
 * PullToRefresh — a branded pull-to-refresh for the app shell.
 *
 * Installed PWAs (iOS standalone especially, but also Android) have no browser
 * chrome, so the native pull-to-refresh is gone. This re-adds it with the
 * "الديوانية" wordmark as the indicator: as you drag down from the top it fills
 * with gold from 0 → 100%, and the moment it reaches 100% the refresh fires
 * (default: a full reload — instant from the service-worker precache). While
 * refreshing, the wordmark runs the same gold shimmer as the boot loader.
 *
 * Enabled only in a standalone PWA (where native PtR is missing) — plus dev so
 * it's testable. In a normal browser tab the native gesture is left alone.
 *
 * Touch events are baseline; no capability gate needed. `touchmove` is registered
 * non-passive so we can preventDefault the iOS rubber-band ONLY while actively
 * pulling at the top — normal scrolling is never blocked.
 */
import type { JSX } from 'solid-js';
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { can, vibrate } from '~/lib/capabilities';

export interface PullToRefreshProps {
  children: JSX.Element;
  /** What "refresh" does. Defaults to a full page reload. */
  onRefresh?: () => void | Promise<void>;
}

const THRESHOLD = 80; // px of pull (after resistance) = 100% → fires the refresh
const MAX = 100; // px the indicator can travel
const RESISTANCE = 0.5; // drag feels "heavy"
const HAPTIC_STEPS = 10; // discrete buzz steps from 0 → 100% (Android only)

export function PullToRefresh(props: PullToRefreshProps): JSX.Element {
  const enabled = can.standalone() || import.meta.env.DEV;
  const [distance, setDistance] = createSignal(0);
  const [refreshing, setRefreshing] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);

  let startY = 0;
  let tracking = false;
  let lastHapticStep = 0;

  const fire = (): void => {
    tracking = false;
    setDragging(false);
    setRefreshing(true);
    setDistance(THRESHOLD);
    // The "click" at 100% — firmer than the ramp pulses (Android; no-op on iOS).
    vibrate([14, 10, 34]);
    void Promise.resolve(props.onRefresh ? props.onRefresh() : window.location.reload()).finally(
      () => {
        setRefreshing(false);
        setDistance(0);
      },
    );
  };

  onMount(() => {
    if (!enabled) return;

    const atTop = (): boolean => (window.scrollY || document.documentElement.scrollTop || 0) <= 0;

    const onStart = (e: TouchEvent): void => {
      if (refreshing() || !atTop()) return;
      startY = e.touches[0]?.clientY ?? 0;
      tracking = true;
      lastHapticStep = 0;
    };

    const onMove = (e: TouchEvent): void => {
      if (!tracking || refreshing()) return;
      const delta = (e.touches[0]?.clientY ?? 0) - startY;
      if (delta <= 0 || !atTop()) {
        tracking = false;
        setDragging(false);
        setDistance(0);
        lastHapticStep = 0;
        return;
      }
      // Pulling down at the top: suppress the native bounce, show the indicator.
      e.preventDefault();
      setDragging(true);
      const d = Math.min(delta * RESISTANCE, MAX);
      setDistance(d);

      const ratio = d / THRESHOLD; // 0 → 1
      // Ramp: one buzz per step crossed, each a touch longer than the last, so the
      // pull feels like it's tightening toward 100% (Android; no-op on iOS).
      if (d < THRESHOLD) {
        const step = Math.floor(ratio * HAPTIC_STEPS);
        if (step > lastHapticStep) {
          lastHapticStep = step;
          vibrate(2 + Math.round(ratio * 10)); // ~2 → 12ms
        }
      } else {
        // Reached 100% → fire immediately (no need to release).
        fire();
      }
    };

    const onEnd = (): void => {
      if (!tracking) return;
      // Released before hitting 100% → spring back.
      tracking = false;
      setDragging(false);
      setDistance(0);
      lastHapticStep = 0;
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onEnd, { passive: true });

    onCleanup(() => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    });
  });

  const progress = (): number => Math.min(distance() / THRESHOLD, 1);

  // Gold fills the wordmark right→left (the word begins on the right) as the pull
  // goes 0 → 100%. During refresh, the shimmer class takes over instead.
  const fillStyle = (): JSX.CSSProperties => {
    const pct = `${String(Math.round(progress() * 100))}%`;
    return {
      'background-image': `linear-gradient(to left, var(--gold-bright) 0 ${pct}, var(--maroon) ${pct} 100%)`,
      '-webkit-background-clip': 'text',
      'background-clip': 'text',
      color: 'transparent',
      '-webkit-text-fill-color': 'transparent',
    };
  };

  return (
    <>
      <Show when={enabled}>
        <div
          aria-hidden="true"
          class="pointer-events-none fixed inset-x-0 z-[55] flex justify-center"
          style={{
            top: 'calc(env(safe-area-inset-top) + 10px)',
            transform: `translateY(${String(distance() - 52)}px)`,
            opacity: String(refreshing() ? 1 : progress()),
            transition: dragging() ? 'none' : 'transform 0.25s ease, opacity 0.25s ease',
          }}
        >
          <span
            class={
              'font-heading text-2xl font-bold select-none ' +
              (refreshing() ? 'dwn-wordmark-loading' : '')
            }
            style={refreshing() ? undefined : fillStyle()}
          >
            الديوانية
          </span>
        </div>
      </Show>
      {props.children}
    </>
  );
}
