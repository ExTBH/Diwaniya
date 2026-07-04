/**
 * SaduBand — the Bahraini Sadu weaving stripe (design-system `motifs.saduBand`).
 * Primary identity marker at the top of screens. Optional secondary diagonal row.
 */
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';

export interface SaduBandProps {
  /** Render the secondary diagonal weave row beneath the main band. */
  secondary?: boolean;
  class?: string;
}

// design-system: motifs.saduBand
const SADU_BAND =
  'repeating-linear-gradient(90deg,#6e1f2a 0 9px,#a8331f 9px 18px,#b07a2a 18px 22px,#2e5e55 22px 26px)';
const SADU_SECONDARY = 'repeating-linear-gradient(45deg,#6e1f2a 0 6px,transparent 6px 12px)';

export const SaduBand: Component<SaduBandProps> = (props) => {
  const [local] = splitProps(props, ['secondary', 'class']);

  const bandStyle: JSX.CSSProperties = { height: '11px', background: SADU_BAND };

  return (
    <div class={`flex flex-col ${local.class ?? ''}`} role="presentation" aria-hidden="true">
      <div style={bandStyle} />
      <Show when={local.secondary}>
        <div style={{ height: '6px', background: SADU_SECONDARY }} />
      </Show>
    </div>
  );
};
