/**
 * Toaster — the Kobalte toast region, mounted ONCE at the app root (see __root).
 * Renders a fixed overlay stack at the TOP of the screen (safe-area aware) via a
 * Portal, so toasts never shift page layout. Fire toasts from anywhere with the
 * `toast` API in `~/lib/toast` (which calls `toaster.show` with `DiwaniyaToast`).
 *
 * `DiwaniyaToast` is the styled card: a striped accent bar on the leading edge,
 * a dotted surface texture, a variant icon tile that pops in, a two-line
 * title + detail, a close button, and a progress bar that counts down the
 * remaining duration. Tap, swipe-up, or wait to dismiss.
 */
import { Toast } from '@kobalte/core/toast';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show } from 'solid-js';
import { Dynamic, Portal } from 'solid-js/web';

export type ToastVariant = 'success' | 'error' | 'info';

interface VariantStyle {
  icon: typeof Info;
  accent: string;
  tint: string;
}

// Accent + tint come from the design-system semantic palette: success / danger
// for those variants, and the GOLD brand color (with the chip tint) for info —
// all token-backed, no ad-hoc colors.
const VARIANT: Record<ToastVariant, VariantStyle> = {
  success: { icon: CircleCheck, accent: 'var(--success)', tint: 'var(--success-fill)' },
  error: { icon: CircleAlert, accent: 'var(--danger)', tint: 'var(--danger-fill)' },
  info: { icon: Info, accent: 'var(--gold)', tint: 'var(--chip)' },
};

export const DiwaniyaToast: Component<{
  toastId: number;
  title: string;
  message?: string;
  variant: ToastVariant;
  duration: number;
}> = (props) => {
  const v = (): VariantStyle => VARIANT[props.variant];
  return (
    <Toast
      toastId={props.toastId}
      duration={props.duration}
      class="dwn-toast dwn-toast-tex border-line relative w-full max-w-[360px] overflow-hidden rounded-[16px] border"
      style={{ 'box-shadow': '0 14px 34px var(--toast-shadow)' }}
    >
      <div
        class="absolute inset-y-0 start-0 w-[9px]"
        aria-hidden="true"
        style={{
          background: `repeating-linear-gradient(0deg, ${v().accent} 0 6px, transparent 6px 11px), ${v().tint}`,
        }}
      />
      <div class="flex items-start gap-3 py-[14px] ps-[22px] pe-[13px]">
        <span
          class="dwn-toast-pop grid size-9 shrink-0 place-items-center rounded-[11px]"
          style={{ color: v().accent, background: v().tint, 'font-size': '19px' }}
          aria-hidden="true"
        >
          <Dynamic component={v().icon} size="1em" />
        </span>
        <div class="min-w-0 flex-1">
          <Toast.Title class="text-ink text-[14px] leading-snug font-bold">
            {props.title}
          </Toast.Title>
          <Show when={props.message}>
            <Toast.Description class="text-ink-soft mt-0.5 text-[12.5px] leading-relaxed">
              {props.message}
            </Toast.Description>
          </Show>
        </div>
        <Toast.CloseButton
          class="text-ink-mute grid size-[26px] shrink-0 place-items-center rounded-[8px]"
          aria-label="إغلاق"
        >
          <X size="15px" />
        </Toast.CloseButton>
      </div>
      <Toast.ProgressTrack class="h-[3px] w-full" style={{ background: v().tint }}>
        <Toast.ProgressFill class="dwn-toast-fill h-full" style={{ background: v().accent }} />
      </Toast.ProgressTrack>
    </Toast>
  );
};

export const Toaster: Component = (): JSX.Element => {
  return (
    <Portal>
      <Toast.Region swipeDirection="up" pauseOnInteraction limit={3}>
        <Toast.List class="dwn-toast-list" />
      </Toast.Region>
    </Portal>
  );
};
