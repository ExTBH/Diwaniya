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

  /** App badging (unread count on the home-screen icon) — not on iOS 16.4. */
  pushBadge: (): boolean => typeof navigator !== 'undefined' && 'setAppBadge' in navigator,

  /** Web Share API — for "share to WhatsApp" style actions. */
  share: (): boolean => typeof navigator !== 'undefined' && 'share' in navigator,

  /** Haptics. */
  vibrate: (): boolean => typeof navigator !== 'undefined' && 'vibrate' in navigator,

  /**
   * Geolocation — «استخدم موقعي الحالي» when القايد sets the diwaniya's location.
   *
   * Presence is not permission: the API exists on every target, but the user may
   * refuse the prompt, the OS may have location off, and it is unavailable in an
   * insecure context (the LAN-IP dev server over plain http). Every caller must
   * therefore keep the manual coordinate entry working — this gate only decides
   * whether to OFFER the shortcut.
   */
  geolocation: (): boolean => typeof navigator !== 'undefined' && 'geolocation' in navigator,

  /**
   * Service-worker control — registration lookup, `update()`, and messaging.
   * Present on every target, but absent in insecure contexts and in some private
   * modes, and there is simply no worker registered in `pnpm dev` (see
   * vite.config.ts). Callers must have a no-worker path.
   */
  serviceWorker: (): boolean => typeof navigator !== 'undefined' && 'serviceWorker' in navigator,

  /**
   * CacheStorage — used only to wipe stale precached assets on a hard refresh.
   * `caches` is undefined in insecure contexts and in Firefox private windows,
   * so it is never assumed.
   */
  cacheStorage: (): boolean => typeof window !== 'undefined' && 'caches' in window,

  /**
   * Running as an installed standalone PWA (required for iOS push + the install gate).
   * iOS Safari exposes the legacy `navigator.standalone` *property* even when not
   * installed (its value is then `false`), so we must read the VALUE — `'standalone'
   * in navigator` would be true on every iOS Safari tab and silently defeat the gate.
   */
  standalone: (): boolean => {
    if (typeof window === 'undefined') return false;
    const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return window.matchMedia('(display-mode: standalone)').matches || iosStandalone;
  },
} as const;

/** Run a DOM update inside a view transition when supported, else run it directly. */
export function withViewTransition(update: () => void): void {
  if (can.viewTransition()) {
    document.startViewTransition(update);
  } else {
    update();
  }
}

/** Set the app-icon badge (e.g. unread notifications) when supported, else no-op. */
export function setBadge(count: number): void {
  if (can.pushBadge()) {
    void navigator.setAppBadge(count);
  }
}

/** Clear the app-icon badge when supported, else no-op. */
export function clearBadge(): void {
  if (can.pushBadge()) {
    void navigator.clearAppBadge();
  }
}

/**
 * Fire a vibration pulse/pattern when supported, else no-op. The Vibration API
 * is Android-only — iOS Safari/standalone has no `navigator.vibrate`, and there
 * is no programmatic web haptic on iOS — so this is a graceful enhancement, not
 * something to rely on. Amplitude can't be controlled; only on/off durations (ms).
 */
export function vibrate(pattern: number | number[]): void {
  if (can.vibrate()) {
    navigator.vibrate(pattern);
  }
}

/** A coordinate pair, as the geolocation helper hands it back. */
export interface Coords {
  lat: number;
  lng: number;
}

/**
 * Ask the device where it is. Resolves to null rather than rejecting when the API
 * is missing, the user declines, or the fix times out — refusing to share your
 * location is an ordinary answer, not an error, and the caller's manual entry is
 * always there.
 *
 * `enableHighAccuracy` is on because this pins a specific building on a specific
 * road: a 500m city-block fix would infer the wrong مجمع, which is worse than no
 * inference at all. The 15s timeout is generous for the same reason — a cold GPS
 * fix outdoors is slow, and this is a once-ever action, not a live tracker.
 */
export function getCurrentCoords(): Promise<Coords | null> {
  if (!can.geolocation()) return Promise.resolve(null);

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}
