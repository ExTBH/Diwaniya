/**
 * Chip — design-system `chip`: chip bg, maroon text, pill radius, padding 9px 18px,
 * size 12.5, weight 700. Renders as a button when `onClick` is supplied (44px hit target).
 */
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';

export interface ChipProps {
  onClick?: (e: MouseEvent) => void;
  class?: string;
  children: JSX.Element;
}

export const Chip: Component<ChipProps> = (props) => {
  const [local] = splitProps(props, ['onClick', 'class', 'children']);
  const base =
    'rounded-pill bg-chip text-maroon font-body inline-flex items-center justify-center px-[18px] py-[9px] text-[12.5px] leading-none font-bold';

  return (
    <Show
      when={local.onClick}
      fallback={<span class={`${base} ${local.class ?? ''}`}>{local.children}</span>}
    >
      <button
        type="button"
        onClick={(e) => local.onClick?.(e)}
        class={`${base} min-h-[44px] transition-transform active:scale-[0.97] ${local.class ?? ''}`}
      >
        {local.children}
      </button>
    </Show>
  );
};
