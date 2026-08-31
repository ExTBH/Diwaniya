/**
 * PullToRefresh — a branded, two-stage pull-to-refresh for the app shell.
 *
 * Installed PWAs (iOS standalone especially, but also Android) have no browser
 * chrome, so the native pull-to-refresh is gone. This re-adds it with the
 * "الديوانية" wordmark as the indicator: as you drag down from the top it fills
 * with gold from 0 → 100%. While refreshing, the wordmark runs the same gold
 * shimmer as the boot loader.
 *
 * TWO STAGES
 * ----------
 *   • Pull to 100% (STAGE1) and release → the normal, cheap refresh: whatever the
 *     host passed as `onRefresh`, or a plain reload. Nothing is thrown away.
 *   • Keep pulling to STAGE2 and release → a HARD refresh: CacheStorage is wiped
 *     and refilled, the service worker is updated, then the page reloads. This is
 *     what makes a new deploy land without deleting and reinstalling the PWA.
 *     See `~/lib/pwa/hardRefresh` — it's `import()`-ed only when this stage fires,
 *     so it never sits in the shell chunk.
 *
 * The second stage is deliberately far away and only ever fires on release, so a
 * casual pull can't nuke the caches by accident. That cost one nicety: the old
 * indicator fired the moment it hit 100% without waiting for a release. It now
 * waits — a fire-on-threshold stage 1 would make stage 2 unreachable. The pill
 * caption under the wordmark teaches the second stage as you approach it, and the
 * haptic pattern marks each threshold crossing distinctly (Android; iOS has no web
 * haptic).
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
import { Dynamic } from 'solid-js/web';
import { CloudDownload, RefreshCw } from 'lucide-solid';
import { can, vibrate } from '~/lib/capabilities';

export interface PullToRefreshProps {
  children: JSX.Element;
  /** What the FIRST stage does. Defaults to a full page reload. */
  onRefresh?: () => void | Promise<void>;
}

const STAGE1 = 80; // px of pull (after resistance) = 100% → armed for a normal refresh
const STAGE2 = 150; // px of pull → armed for the hard refresh (purge + SW update)
const MAX = 168; // px the indicator can travel
const RESISTANCE = 0.5; // drag feels "heavy"
const HAPTIC_STEPS = 10; // discrete buzz steps across each stage (Android only)
const TEACH_AT = 0.35; // fraction into stage 2 where the caption starts teaching it

type Stage = 'idle' | 'ready' | 'hard';
type Mode = 'soft' | 'hard';

const stageOf = (d: number): Stage => (d >= STAGE2 ? 'hard' : d >= STAGE1 ? 'ready' : 'idle');

export function PullToRefresh(props: PullToRefreshProps): JSX.Element {
  const enabled = can.standalone() || import.meta.env.DEV;
  const [distance, setDistance] = createSignal(0);
  const [refreshing, setRefreshing] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  const [mode, setMode] = createSignal<Mode>('soft');

  let startY = 0;
  let tracking = false;
  let lastHapticStep = 0;

  const fire = (which: Mode): void => {
    tracking = false;
    setDragging(false);
    setMode(which);
    setRefreshing(true);
    setDistance(which === 'hard' ? STAGE2 : STAGE1);

    const run =
      which === 'hard'
        ? // Lazily loaded; if the chunk can't be fetched, degrade to the cheap refresh.
          import('~/lib/pwa/hardRefresh').then(
            ({ hardRefresh }) => hardRefresh(),
            () => window.location.reload(),
          )
        : Promise.resolve(props.onRefresh ? props.onRefresh() : window.location.reload());

    void run.finally(() => {
      setRefreshing(false);
      setDistance(0);
      setMode('soft');
    });
  };

  onMount(() => {
    if (!enabled) return;

    const atTop = (): boolean => (window.scrollY || document.documentElement.scrollTop || 0) <= 0;

    const reset = (): void => {
      tracking = false;
      setDragging(false);
      setDistance(0);
      lastHapticStep = 0;
    };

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
        reset();
        return;
      }
      // Pulling down at the top: suppress the native bounce, show the indicator.
      e.preventDefault();
      setDragging(true);

      const previous = distance();
      const d = Math.min(delta * RESISTANCE, MAX);
      setDistance(d);

      const from = stageOf(previous);
      const to = stageOf(d);

      if (to !== from && (to === 'ready' || to === 'hard')) {
        // The "click" of arming a stage — firmer than the ramp pulses, and stage 2
        // gets its own double beat so the two are never confused.
        vibrate(to === 'hard' ? [18, 12, 18, 12, 38] : [14, 10, 34]);
        lastHapticStep = 0;
        return;
      }

      // Ramp within the current stage: one buzz per step crossed, each a touch
      // longer than the last, so the pull feels like it's tightening.
      if (to === 'hard') return; // fully armed — nothing left to ramp toward
      const low = to === 'idle' ? 0 : STAGE1;
      const high = to === 'idle' ? STAGE1 : STAGE2;
      const ratio = (d - low) / (high - low); // 0 → 1 within this stage
      const step = Math.floor(ratio * HAPTIC_STEPS);
      if (step > lastHapticStep) {
        lastHapticStep = step;
        vibrate(2 + Math.round(ratio * 10)); // ~2 → 12ms
      }
    };

    const onEnd = (): void => {
      if (!tracking) return;
      const stage = stageOf(distance());
      if (stage === 'idle') {
        // Released before arming anything → spring back.
        reset();
        return;
      }
      fire(stage === 'hard' ? 'hard' : 'soft');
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

  /** Stage-1 fill of the wordmark, 0 → 1. */
  const progress = (): number => Math.min(distance() / STAGE1, 1);
  /** Stage-2 fill of the caption pill, 0 → 1. */
  const hardProgress = (): number =>
    Math.min(Math.max((distance() - STAGE1) / (STAGE2 - STAGE1), 0), 1);
  const stage = (): Stage => stageOf(distance());
  const armedHard = (): boolean => (refreshing() ? mode() === 'hard' : stage() === 'hard');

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

  const caption = (): string | null => {
    if (refreshing()) return mode() === 'hard' ? 'نمسح القديم ونجيب الجديد…' : null;
    if (stage() === 'hard') return 'فكّ إيدك — تحديث كامل';
    if (stage() === 'ready') {
      // "Release to refresh" holds for a comfortable band past the threshold (an
      // overshoot on a casual pull must not read as the destructive option); only a
      // pull that keeps going starts teaching the second stage.
      return hardProgress() > TEACH_AT ? 'شدّ زود لتحديث كامل' : 'فكّ إيدك وينعش';
    }
    return null;
  };

  // The pill doubles as the stage-2 meter: gold creeps in from the trailing (right)
  // edge over the chip fill until it's full, at which point the pill goes maroon.
  const pillStyle = (): JSX.CSSProperties | undefined => {
    if (armedHard()) return undefined;
    const pct = `${String(Math.round(hardProgress() * 100))}%`;
    return {
      'background-image': `linear-gradient(to left, var(--gold-soft) 0 ${pct}, var(--chip) ${pct} 100%)`,
    };
  };

  return (
    <>
      <Show when={enabled}>
        <div
          aria-hidden="true"
          class="pointer-events-none fixed inset-x-0 z-[55] flex flex-col items-center gap-[9px]"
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

          <Show when={caption()}>
            {(text) => (
              <span
                class={
                  'rounded-pill font-body inline-flex items-center gap-1.5 px-[11px] py-[5px] text-[11px] leading-none font-bold ' +
                  (armedHard() ? 'bg-maroon text-on-maroon' : 'bg-chip text-maroon')
                }
                style={pillStyle()}
              >
                <Dynamic component={armedHard() ? CloudDownload : RefreshCw} size="1em" />
                {text()}
              </span>
            )}
          </Show>
        </div>
      </Show>
      {props.children}
    </>
  );
}
