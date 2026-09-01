/**
 * BrandLoader — the loading indicator, using the "الديوانية" wordmark itself.
 *
 * Arabic is a connected script, so we can't stagger per-letter without breaking
 * the ligatures — instead the whole word animates as one: a gold highlight sweeps
 * across the maroon calligraphy (Aref Ruqaa), echoing the design-system gold-fill
 * motif. Reduced-motion falls back to a static maroon wordmark.
 *
 * Use `fullscreen` for route/initial loads; otherwise it centers in its section.
 * `fullscreen` sizes to body's CONTENT box (100dvh minus the safe-area insets),
 * not 100dvh — see the note on the style prop.
 */
import type { Component } from 'solid-js';

export interface BrandLoaderProps {
  /** Fill the viewport height and center — for route-level / initial loads. */
  fullscreen?: boolean;
  /** Wordmark size. */
  size?: 'md' | 'lg';
  /** Accessible busy label. */
  label?: string;
  class?: string;
}

export const BrandLoader: Component<BrandLoaderProps> = (props) => {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={props.label ?? 'يحمّل…'}
      class={
        'flex items-center justify-center ' +
        (props.fullscreen ? '' : 'py-12') +
        ' ' +
        (props.class ?? '')
      }
      // Fullscreen means "the whole USABLE screen", which is not 100dvh: body is
      // border-box with the safe-area insets as padding (styles/app.css), so its
      // content box is already 100dvh minus both insets and starts one top-inset
      // down. A plain min-h-dvh child therefore overhangs the bottom by the two
      // insets and centers itself a top-inset BELOW the screen's middle — on a
      // Dynamic Island iPhone that's ~59px of visible droop, and it scrolls.
      // Subtracting the insets makes the box exactly body's content box, so
      // "centered" lands where the eye expects it, between island and home
      // indicator. Both env() resolve to 0 where there are no insets.
      style={
        props.fullscreen
          ? {
              'min-height': 'calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom))',
            }
          : undefined
      }
    >
      <span
        class={
          'dwn-wordmark-loading font-heading font-bold select-none ' +
          (props.size === 'lg' ? 'text-5xl' : 'text-4xl')
        }
      >
        الديوانية
      </span>
    </div>
  );
};
