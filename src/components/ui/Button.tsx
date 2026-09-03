/**
 * Button — design-system buttonPrimary / buttonGold / buttonSecondary / buttonDanger.
 * Built on Kobalte's unstyled Button for correct semantics + disabled handling.
 */
import { Button as KButton } from '@kobalte/core/button';
import type { LucideIcon } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show, mergeProps, splitProps } from 'solid-js';

export type ButtonVariant = 'primary' | 'gold' | 'secondary' | 'danger';

export interface ButtonProps {
  variant?: ButtonVariant;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  fullWidth?: boolean;
  onClick?: JSX.EventHandlerUnion<HTMLButtonElement, MouseEvent>;
  /** Optional Lucide icon rendered at the inline-start (leading) edge. */
  leadingIcon?: LucideIcon;
  class?: string;
  children: JSX.Element;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  // bg maroon / text on-maroon / weight 700
  primary: 'bg-maroon text-on-maroon font-bold',
  // bg goldBright / ink text / weight 800 — highest-emphasis CTA
  gold: 'bg-gold-bright text-ink font-extrabold',
  // transparent / line2 border / maroon text / weight 700
  secondary: 'border-line2 text-maroon border bg-transparent font-bold',
  // transparent / danger border / danger text / weight 700 — the confirming half
  // of a destructive flow. Every screen used to hand-override a secondary with
  // `!border-danger/30 !text-danger`; the variant is that treatment, spelled once.
  danger: 'border-danger-border text-danger border bg-transparent font-bold',
};

export const Button: Component<ButtonProps> = (props) => {
  const merged = mergeProps({ variant: 'primary' as const, type: 'button' as const }, props);
  const [local] = splitProps(merged, [
    'variant',
    'type',
    'disabled',
    'fullWidth',
    'onClick',
    'leadingIcon',
    'class',
    'children',
  ]);

  return (
    <KButton
      type={local.type}
      disabled={local.disabled}
      onClick={local.onClick}
      class={[
        // radius button (14), padding 13px 26px, size 13.5, min hit target 44px
        'rounded-button inline-flex min-h-[44px] items-center justify-center gap-2',
        'font-body px-[26px] py-[13px] text-[13.5px] leading-none',
        'transition-[opacity,transform] active:scale-[0.985]',
        'disabled:pointer-events-none disabled:opacity-50',
        local.fullWidth ? 'w-full' : '',
        VARIANT_CLASS[local.variant],
        local.class ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Show when={local.leadingIcon}>
        {(Icon) => {
          const I = Icon();
          return (
            <span class="inline-flex text-[1.15em]" aria-hidden="true">
              <I size="1em" />
            </span>
          );
        }}
      </Show>
      {local.children}
    </KButton>
  );
};
