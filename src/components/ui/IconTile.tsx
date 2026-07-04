/**
 * IconTile — design-system `iconTile`: 38px, radius 11, chip bg, maroon icon at 1.25em.
 * `coloredVariant` supports a branded bg + matching contrast icon color
 * (notifications, share sheet, category tiles).
 */
import type { LucideIcon } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { mergeProps, splitProps } from 'solid-js';
import { Dynamic } from 'solid-js/web';

export interface IconTileProps {
  /** Lucide icon component. */
  icon: LucideIcon;
  /** Branded background (any CSS color). Defaults to chip token. */
  bg?: string;
  /** Icon color. Defaults to maroon token. */
  color?: string;
  /** Tile diameter in px. */
  size?: number;
  class?: string;
}

export const IconTile: Component<IconTileProps> = (props) => {
  const merged = mergeProps({ size: 38 }, props);
  const [local] = splitProps(merged, ['icon', 'bg', 'color', 'size', 'class']);

  const style = (): JSX.CSSProperties => ({
    width: `${String(local.size)}px`,
    height: `${String(local.size)}px`,
    'background-color': local.bg ?? 'var(--chip)',
    color: local.color ?? 'var(--maroon)',
    // icon sized 1.25em relative to tile font-size
    'font-size': `${String(Math.round(local.size * 0.52))}px`,
  });

  return (
    <span
      class={`inline-flex shrink-0 items-center justify-center rounded-[11px] ${local.class ?? ''}`}
      style={style()}
      aria-hidden="true"
    >
      <Dynamic component={local.icon} size="1.25em" />
    </span>
  );
};
