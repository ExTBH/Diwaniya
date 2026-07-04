/**
 * RaisedCard — design-system `raisedCard`: maroon gradient bg, on-maroon text,
 * radius 22, raised elevation, with the `ornamentCorner` Sadu motif bleeding from
 * a corner. Used for the fund/pot, dues, and event hero surfaces.
 *
 * Gradient + motif applied inline (design tokens) to avoid adding bespoke utilities.
 */
import type { Component, JSX } from 'solid-js';
import { splitProps } from 'solid-js';

export interface RaisedCardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  children: JSX.Element;
}

// design-system: gradients.maroon
const MAROON_GRADIENT = 'linear-gradient(155deg,#6e1f2a,#8a2733)';
// design-system: motifs.ornamentCorner
const ORNAMENT_CORNER =
  'repeating-linear-gradient(45deg,rgba(244,233,213,0.07) 0 8px,transparent 8px 16px)';

export const RaisedCard: Component<RaisedCardProps> = (props) => {
  const [local, rest] = splitProps(props, ['class', 'children', 'style']);
  const extraStyle = (): JSX.CSSProperties =>
    typeof local.style === 'object' && local.style !== null ? local.style : {};
  return (
    <div
      class={`rounded-raised text-on-maroon relative overflow-hidden p-[18px_20px] shadow-[0_12px_30px_var(--shadow)] ${local.class ?? ''}`}
      style={{ background: MAROON_GRADIENT, ...extraStyle() }}
      {...rest}
    >
      {/* ornamentCorner motif overlay — bleeds from the inline-end / top corner */}
      <span
        aria-hidden="true"
        class="pointer-events-none absolute end-0 top-0 h-28 w-28"
        style={{
          background: ORNAMENT_CORNER,
          'mask-image': 'radial-gradient(circle at 100% 0, #000, transparent 72%)',
          '-webkit-mask-image': 'radial-gradient(circle at 100% 0, #000, transparent 72%)',
        }}
      />
      <div class="relative">{local.children}</div>
    </div>
  );
};
