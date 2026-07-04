/**
 * Skeleton — the single loading-skeleton primitive used as every `<Suspense>` fallback.
 *
 * APPROACH (token-driven, not boneyard-js):
 *   boneyard-js ships no Solid adapter, and its runtime is DOM-snapshot based — it reads
 *   `getBoundingClientRect()` off a *rendered* element (`snapshotBones` / `fromElement`) or
 *   renders pre-baked bone JSON to an HTML string (`renderBones`). That model fits a wrapper
 *   that mirrors already-painted content, not a generic, declarative fallback we author by
 *   hand for screens that haven't rendered yet. Wiring its imperative HTML-string runtime into
 *   Solid reactivity would be a leaky, side-effectful adapter — against our "side-effect-free,
 *   composable" rules. So per the CLAUDE.md / PLAN fallback we ship a small token-driven Solid
 *   skeleton: bones styled from design tokens (`surface` base + `line2` shimmer sweep, defined
 *   as the `.dwn-bone` utility in app.css) with a `prefers-reduced-motion` opt-out.
 *
 * This is the ONE skeleton primitive — features must compose these, never hand-roll bone divs.
 */
import type { Component, JSX } from 'solid-js';
import { For, mergeProps, splitProps } from 'solid-js';

type SkeletonVariant = 'rect' | 'line' | 'circle';

export interface SkeletonProps {
  /** Bone shape. `line` is a thin text bone; `circle` forces a 1:1 pill. */
  variant?: SkeletonVariant;
  /** CSS length (e.g. `'100%'`, `'120px'`, `38`). Numbers are treated as px. */
  width?: string | number;
  /** CSS length. Numbers are treated as px. */
  height?: string | number;
  /** Corner radius CSS length. Numbers are treated as px. Ignored for `circle`. */
  radius?: string | number;
  class?: string;
  /** Accessible label for the busy region; defaults to a neutral Arabic string. */
  label?: string;
}

const toLen = (v: string | number | undefined): string | undefined =>
  v === undefined ? undefined : typeof v === 'number' ? `${String(v)}px` : v;

const VARIANT_DEFAULTS: Record<SkeletonVariant, { width: string; height: string; radius: string }> =
  {
    rect: { width: '100%', height: '16px', radius: 'var(--radius-card)' },
    line: { width: '100%', height: '11px', radius: 'var(--radius-pill)' },
    circle: { width: '38px', height: '38px', radius: '50%' },
  };

/** Single skeleton bone. */
export const Skeleton: Component<SkeletonProps> = (props) => {
  const merged = mergeProps({ variant: 'rect' as const }, props);
  const [local] = splitProps(merged, ['variant', 'width', 'height', 'radius', 'class', 'label']);

  const defaults = (): { width: string; height: string; radius: string } =>
    VARIANT_DEFAULTS[local.variant];

  const radius = (): string =>
    local.variant === 'circle' ? '50%' : (toLen(local.radius) ?? defaults().radius);

  const style = (): JSX.CSSProperties => ({
    width: toLen(local.width) ?? defaults().width,
    height: toLen(local.height) ?? defaults().height,
    'border-radius': radius(),
  });

  return (
    <span
      role="status"
      aria-busy="true"
      aria-label={local.label ?? 'يحمّل…'}
      class={`dwn-bone block ${local.class ?? ''}`}
      style={style()}
    />
  );
};

export interface SkeletonTextProps {
  /** Number of line bones. */
  lines?: number;
  /** Width of the final (short) line. */
  lastLineWidth?: string | number;
  class?: string;
}

/** A stack of text-line bones; the last line is shortened for realism. */
export const SkeletonText: Component<SkeletonTextProps> = (props) => {
  const merged = mergeProps({ lines: 3, lastLineWidth: '60%' }, props);
  const count = (): number[] => Array.from({ length: Math.max(1, merged.lines) }, (_, i) => i);

  return (
    <div class={`flex flex-col gap-2 ${merged.class ?? ''}`}>
      <For each={count()}>
        {(i) => (
          <Skeleton variant="line" width={i === merged.lines - 1 ? merged.lastLineWidth : '100%'} />
        )}
      </For>
    </div>
  );
};

export interface SkeletonCircleProps {
  /** Diameter. Numbers are treated as px. */
  size?: string | number;
  class?: string;
}

/** A circular bone — avatars, icon tiles. */
export const SkeletonCircle: Component<SkeletonCircleProps> = (props) => {
  const merged = mergeProps({ size: 38 }, props);
  return (
    <Skeleton variant="circle" width={merged.size} height={merged.size} class={merged.class} />
  );
};

export interface SkeletonCardProps {
  /** Number of text lines under the header row. */
  lines?: number;
  class?: string;
}

/** A card-shaped skeleton: leading circle + heading line, then a text block. */
export const SkeletonCard: Component<SkeletonCardProps> = (props) => {
  const merged = mergeProps({ lines: 2 }, props);
  return (
    <div
      class={`rounded-card border-line bg-surface flex flex-col gap-3.5 border p-[18px_20px] ${merged.class ?? ''}`}
    >
      <div class="flex items-center gap-3">
        <SkeletonCircle size={38} />
        <Skeleton variant="line" width="45%" height={13} />
      </div>
      <SkeletonText lines={merged.lines} />
    </div>
  );
};
