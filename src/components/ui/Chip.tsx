/**
 * Chip — design-system `chip`: chip bg, maroon text, pill radius, padding 9px 18px,
 * size 12.5, weight 700. Renders as a button when `onClick` is supplied (44px hit target).
 *
 * `pressed` turns a clickable chip into a TOGGLE: it sets `aria-pressed` and swaps
 * to the design system's established selected pair — `segmented.activeBg` (maroon)
 * over `segmented.activeText` (onMaroon) — rather than inventing a second visual
 * language for "chosen". Leave it undefined for a plain chip; a chip with
 * `pressed` but no `onClick` would be a lie, so it only applies to the button form.
 */
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';

export interface ChipProps {
  onClick?: (e: MouseEvent) => void;
  /** Toggle state. Sets aria-pressed and the maroon selected fill. */
  pressed?: boolean;
  class?: string;
  children: JSX.Element;
}

export const Chip: Component<ChipProps> = (props) => {
  const [local] = splitProps(props, ['onClick', 'pressed', 'class', 'children']);
  const base =
    'rounded-pill bg-chip text-maroon font-body inline-flex items-center justify-center px-[18px] py-[9px] text-[12.5px] leading-none font-bold';
  const selected = 'bg-maroon text-on-maroon';

  return (
    <Show
      when={local.onClick}
      fallback={<span class={`${base} ${local.class ?? ''}`}>{local.children}</span>}
    >
      <button
        type="button"
        aria-pressed={local.pressed}
        onClick={(e) => local.onClick?.(e)}
        class={[
          base,
          'min-h-[44px] transition-colors transition-transform active:scale-[0.97]',
          local.pressed ? selected : '',
          local.class ?? '',
        ].join(' ')}
      >
        {local.children}
      </button>
    </Show>
  );
};
