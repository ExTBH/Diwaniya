/**
 * BrandLoader — the loading indicator, using the "الديوانية" wordmark itself.
 *
 * Arabic is a connected script, so we can't stagger per-letter without breaking
 * the ligatures — instead the whole word animates as one: a gold highlight sweeps
 * across the maroon calligraphy (Aref Ruqaa), echoing the design-system gold-fill
 * motif. Reduced-motion falls back to a static maroon wordmark.
 *
 * Use `fullscreen` for route/initial loads; otherwise it centers in its section.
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
        (props.fullscreen ? 'min-h-dvh' : 'py-12') +
        ' ' +
        (props.class ?? '')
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
