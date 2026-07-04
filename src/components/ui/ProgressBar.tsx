/**
 * ProgressBar — design-system `progressBar`: track + gold gradient fill, height 9,
 * pill radius. Track adapts: darker on maroon surfaces, lighter on light surfaces.
 */
import type { Component, JSX } from 'solid-js';
import { mergeProps, splitProps } from 'solid-js';

export interface ProgressBarProps {
  value: number;
  max?: number;
  /** True when placed on a maroon/dark hero surface — darkens the track. */
  onMaroon?: boolean;
  class?: string;
  /** Accessible label for the progress region. */
  label?: string;
}

// design-system: gradients.goldFill
const GOLD_FILL = 'linear-gradient(90deg,#d99a3c,#e8c79a)';

export const ProgressBar: Component<ProgressBarProps> = (props) => {
  const merged = mergeProps({ max: 100, onMaroon: false }, props);
  const [local] = splitProps(merged, ['value', 'max', 'onMaroon', 'class', 'label']);

  const pct = (): number => {
    const m = local.max <= 0 ? 1 : local.max;
    return Math.max(0, Math.min(100, (local.value / m) * 100));
  };

  const trackStyle = (): JSX.CSSProperties => ({
    height: '9px',
    'background-color': local.onMaroon ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.10)',
  });

  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(local.value)}
      aria-valuemin={0}
      aria-valuemax={local.max}
      aria-label={local.label}
      class={`rounded-pill w-full overflow-hidden ${local.class ?? ''}`}
      style={trackStyle()}
    >
      <div
        class="rounded-pill h-full transition-[width] duration-300"
        style={{ width: `${String(pct())}%`, background: GOLD_FILL }}
      />
    </div>
  );
};
