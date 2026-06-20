/**
 * Runtime Web-API gates — our `#available` layer.
 *
 * Targets are iOS Safari >= 16.4 / Android Chrome (see `browserslist`). Any optional
 * or newer Web API MUST be reached through a guard here with a graceful fallback,
 * never called raw. When you add one: `eslint-plugin-compat` will flag the raw usage —
 * gate it here, then allowlist the API in eslint.config.js `settings.polyfills`.
 */

export const can = {
  /** View Transitions API — not on iOS 16.4; enhancement only. */
  viewTransition: (): boolean =>
    typeof document !== 'undefined' && 'startViewTransition' in document,

  /** Web Push — iOS 16.4+ but only in an installed (standalone) PWA. */
  webPush: (): boolean =>
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,

  /** Web Share API — for "share to WhatsApp" style actions. */
  share: (): boolean => typeof navigator !== 'undefined' && 'share' in navigator,

  /** Haptics. */
  vibrate: (): boolean => typeof navigator !== 'undefined' && 'vibrate' in navigator,

  /** Running as an installed standalone PWA (required for iOS push). */
  standalone: (): boolean =>
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches || 'standalone' in navigator),
} as const;

/** Run a DOM update inside a view transition when supported, else run it directly. */
export function withViewTransition(update: () => void): void {
  if (can.viewTransition()) {
    document.startViewTransition(update);
  } else {
    update();
  }
}
