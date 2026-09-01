/**
 * PhotoViewer — design-system `photoViewer`: a member's photo at full size.
 *
 * The ONE full-screen exception to the bottom sheet: the picture IS the screen, so a
 * sheet would crop it. Scrim rgba(20,8,6,0.92), the image `object-fit: contain` with
 * no radius, a 44px close button at the top inline-END inside the safe area, and a
 * 0.2s fade with the image scaling 0.98 → 1 (`.dwn-photo-*` utilities in app.css,
 * which also honour prefers-reduced-motion).
 *
 * Built on Kobalte Dialog, like Sheet — Esc, scrim tap, focus trap and the aria
 * wiring all come from the primitive; nothing here re-implements them.
 *
 * Deliberately NOT a gallery: one image, no zoom/pan/swipe. It is presentational and
 * side-effect free — it renders the `src` it is handed (the persisted long-lived
 * signed url off `profiles.avatar_url`) and never mints a signed url itself.
 */
import { Dialog } from '@kobalte/core/dialog';
import { X } from 'lucide-solid';
import type { Component } from 'solid-js';
import { splitProps } from 'solid-js';

export interface PhotoViewerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The already-signed image url to show, exactly as given. */
  src: string;
  /** Describes the photo — also names the dialog for screen readers. */
  alt: string;
}

export const PhotoViewer: Component<PhotoViewerProps> = (props) => {
  const [local] = splitProps(props, ['open', 'onOpenChange', 'src', 'alt']);

  return (
    <Dialog open={local.open} onOpenChange={local.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          class="dwn-photo-scrim fixed inset-0 z-60"
          style={{ 'background-color': 'rgba(20,8,6,0.92)' }}
        />
        {/* Full-screen centering layer; a tap here lands outside the content and
            closes the viewer through Kobalte's interact-outside handling. */}
        <div class="fixed inset-0 z-60 flex items-center justify-center">
          <Dialog.Content class="dwn-photo-panel flex focus:outline-none">
            {/* Nothing visible titles this screen, so name it for screen readers. */}
            <Dialog.Title class="sr-only">{local.alt}</Dialog.Title>

            <img
              src={local.src}
              alt={local.alt}
              class="dwn-photo-img block object-contain"
              style={{ 'max-width': '100vw', 'max-height': '100dvh', 'border-radius': '0' }}
            />

            {/* Fixed to the viewport (not the image) so it sits at the screen's top
                inline-end; `fixed` ignores the body's safe-area padding, so the inset
                is applied here once — never twice. */}
            <Dialog.CloseButton
              aria-label="سكّر"
              class="text-on-maroon fixed inline-flex h-11 w-11 items-center justify-center rounded-full text-[22px] focus:outline-none"
              style={{ top: 'calc(env(safe-area-inset-top) + 8px)', 'inset-inline-end': '8px' }}
            >
              <X size="1em" aria-hidden="true" />
            </Dialog.CloseButton>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  );
};
