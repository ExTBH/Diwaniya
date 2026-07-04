/**
 * Avatar — design-system `avatar`: circle, maroon gradient bg, on-maroon heading-font
 * initials, optional image and gold ring. Sizes: lg 84 / header 44 / split 52 / list 38.
 */
import type { Component, JSX } from 'solid-js';
import { Show, mergeProps, splitProps } from 'solid-js';

export type AvatarSize = 'lg' | 'header' | 'split' | 'list';

export interface AvatarProps {
  size?: AvatarSize;
  /** Initials / short label shown when no image. */
  initials?: string;
  /** Optional image source; falls back to initials on absence. */
  src?: string;
  /** Image alt / accessible name. */
  alt?: string;
  /** Gold ring: `'default'` 1.5px gold, `'highlight'` 2.5px goldBright, `false` none. */
  ring?: 'default' | 'highlight' | false;
  class?: string;
}

// design-system: avatar.sizes
const SIZE_PX: Record<AvatarSize, number> = { lg: 84, header: 44, split: 52, list: 38 };
// initials font-size scaled per avatar diameter
const FONT_PX: Record<AvatarSize, number> = { lg: 32, header: 18, split: 21, list: 15 };

// design-system: gradients.avatar
const AVATAR_GRADIENT = 'linear-gradient(150deg,#6e1f2a,#8a2733)';

export const Avatar: Component<AvatarProps> = (props) => {
  const merged = mergeProps({ size: 'list' as const, ring: false as const }, props);
  const [local] = splitProps(merged, ['size', 'initials', 'src', 'alt', 'ring', 'class']);

  const dim = (): number => SIZE_PX[local.size];

  const ringStyle = (): JSX.CSSProperties => {
    if (local.ring === 'highlight') return { 'box-shadow': '0 0 0 2.5px var(--gold-bright)' };
    if (local.ring === 'default') return { 'box-shadow': '0 0 0 1.5px var(--gold)' };
    return {};
  };

  return (
    <span
      class={`text-on-maroon font-heading relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ${local.class ?? ''}`}
      style={{
        width: `${String(dim())}px`,
        height: `${String(dim())}px`,
        background: AVATAR_GRADIENT,
        'font-size': `${String(FONT_PX[local.size])}px`,
        'line-height': '1',
        ...ringStyle(),
      }}
    >
      <Show
        when={local.src}
        fallback={<span aria-hidden={local.alt ? 'true' : undefined}>{local.initials}</span>}
      >
        {(src) => <img src={src()} alt={local.alt ?? ''} class="h-full w-full object-cover" />}
      </Show>
    </span>
  );
};
