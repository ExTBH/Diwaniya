/**
 * Switch — design-system `switch`: 50×30 pill track (chip when off, maroon when
 * on), 26px circular thumb on the surface color, 20px of travel.
 *
 * Built on the Kobalte Switch primitive rather than a styled button, so the real
 * input, `role="switch"`, aria-checked and keyboard toggle come from the
 * primitive instead of being re-implemented (and forgotten) here.
 *
 * RTL: the thumb rests at the inline-START edge and travels to inline-END, so it
 * moves right→left in this app's Arabic direction. That's why the travel is a
 * logical `translateX` under `dir=rtl` — the browser mirrors the axis for us —
 * and there is no hardcoded left/right anywhere in this file.
 *
 * The 30px track is under the 44px minimum hit target, so the control is padded
 * to 44px of touchable height without growing the visual pill.
 */
import { Switch as KSwitch } from '@kobalte/core/switch';
import type { Component } from 'solid-js';
import { splitProps } from 'solid-js';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Accessible label — required, since the control renders no visible text. */
  ariaLabel: string;
  class?: string;
}

export const Switch: Component<SwitchProps> = (props) => {
  const [local] = splitProps(props, ['checked', 'onChange', 'disabled', 'ariaLabel', 'class']);

  return (
    <KSwitch
      checked={local.checked}
      onChange={local.onChange}
      disabled={local.disabled}
      class={
        'inline-flex shrink-0 items-center ' +
        // Hit target without inflating the pill (design system: 44px minimum).
        'min-h-[44px] ' +
        'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 ' +
        (local.class ?? '')
      }
    >
      <KSwitch.Label class="sr-only">{local.ariaLabel}</KSwitch.Label>
      <KSwitch.Input class="sr-only" />
      <KSwitch.Control
        class={
          'rounded-pill bg-chip flex h-[30px] w-[50px] items-center p-[2px] ' +
          'transition-colors duration-[180ms] ease-out ' +
          'data-[checked]:bg-maroon'
        }
      >
        <KSwitch.Thumb
          class={
            'bg-surface block h-[26px] w-[26px] rounded-full ' +
            'transition-transform duration-[180ms] ease-out ' +
            // Logical translate: mirrored by `dir`, so this reads as
            // start→end on both RTL and LTR without a second rule.
            'data-[checked]:translate-x-[20px] rtl:data-[checked]:-translate-x-[20px]'
          }
          style={{ 'box-shadow': '0 1px 3px var(--shadow)' }}
        />
      </KSwitch.Control>
    </KSwitch>
  );
};
