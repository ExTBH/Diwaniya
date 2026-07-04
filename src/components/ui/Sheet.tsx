/**
 * Sheet — iOS-style bottom sheet (design-system `bottomSheet`) over Kobalte Dialog.
 * bg, top-only sheet radius, sheet elevation, scrim rgba(20,8,6,0.5), 42x5 drag handle,
 * slide-up 0.28s. Respects safe-area-inset-bottom and prefers-reduced-motion (handled by
 * the `.dwn-sheet-panel` / `.dwn-scrim` utilities in app.css). Base for create/location/pay
 * flows. Preferred over full-screen modals per the design system.
 */
import { Dialog } from '@kobalte/core/dialog';
import type { Component, JSX } from 'solid-js';
import { Show, splitProps } from 'solid-js';

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional sheet title (renders as the Dialog title for a11y). */
  title?: string;
  children: JSX.Element;
}

export const Sheet: Component<SheetProps> = (props) => {
  const [local] = splitProps(props, ['open', 'onOpenChange', 'title', 'children']);

  return (
    <Dialog open={local.open} onOpenChange={local.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          class="dwn-scrim fixed inset-0 z-40"
          style={{ 'background-color': 'rgba(20,8,6,0.5)' }}
        />
        <div class="fixed inset-x-0 bottom-0 z-50 flex justify-center">
          <Dialog.Content
            class="dwn-sheet-panel bg-bg rounded-t-sheet flex max-h-[88dvh] w-full max-w-md flex-col shadow-[0_-10px_40px_rgba(0,0,0,0.3)] focus:outline-none"
            style={{ 'padding-bottom': 'env(safe-area-inset-bottom)' }}
          >
            {/* drag handle: 42x5 pill, line2 */}
            <div class="flex justify-center pt-3 pb-1" aria-hidden="true">
              <span
                class="rounded-pill block"
                style={{ width: '42px', height: '5px', 'background-color': 'var(--line2)' }}
              />
            </div>

            <Show when={local.title}>
              <Dialog.Title class="font-heading text-ink px-[18px] pt-2 pb-1 text-[18px] font-bold">
                {local.title}
              </Dialog.Title>
            </Show>

            <div class="overflow-y-auto px-[18px] pt-2 pb-5">{local.children}</div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  );
};
