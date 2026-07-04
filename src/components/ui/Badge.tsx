/**
 * Badge — design-system `badge`: pill, padding 5px 11px, size 10.5, weight 700.
 * Semantic variants use the `semantic` palette from design-system.json (inline color
 * tokens — these aren't theme @theme tokens). Neutral uses chip bg + ink-soft text.
 */
import type { Component, JSX } from 'solid-js';
import { mergeProps, splitProps } from 'solid-js';

export type BadgeVariant = 'success' | 'warning' | 'danger' | 'neutral';

export interface BadgeProps {
  variant?: BadgeVariant;
  class?: string;
  children: JSX.Element;
}

const VARIANT_STYLE: Record<BadgeVariant, JSX.CSSProperties> = {
  // semantic.success
  success: { color: '#1f7a4d', 'background-color': 'rgba(46,158,94,0.14)' },
  // semantic.warning
  warning: { color: '#b0721f', 'background-color': 'rgba(217,154,60,0.18)' },
  // semantic.danger
  danger: {
    color: '#a8331f',
    'background-color': 'rgba(168,51,31,0.10)',
    'box-shadow': 'inset 0 0 0 1px rgba(168,51,31,0.30)',
  },
  // neutral: chip + ink-soft (theme tokens)
  neutral: { color: 'var(--ink-soft)', 'background-color': 'var(--chip)' },
};

export const Badge: Component<BadgeProps> = (props) => {
  const merged = mergeProps({ variant: 'neutral' as const }, props);
  const [local] = splitProps(merged, ['variant', 'class', 'children']);
  return (
    <span
      class={`rounded-pill font-body inline-flex items-center px-[11px] py-[5px] text-[10.5px] leading-none font-bold ${local.class ?? ''}`}
      style={VARIANT_STYLE[local.variant]}
    >
      {local.children}
    </span>
  );
};
