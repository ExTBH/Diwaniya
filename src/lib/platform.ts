/**
 * Platform detection — UA sniffing, deliberately and narrowly.
 *
 * This is NOT a capability gate (that's `~/lib/capabilities.ts`, and it stays the
 * only place a Web API is feature-detected). It exists for the one thing feature
 * detection cannot answer: **which OS-level instructions to show a human**. The
 * install gate has to explain Safari's Share sheet vs Chrome's install menu, and
 * the notifications gate has to explain where the permission toggle lives once the
 * member has blocked us — both are text about a native UI, so UA is the only signal
 * available.
 *
 * Never branch app behaviour on this — only copy.
 */

export interface IosInfo {
  isIOS: boolean;
  /** Major iOS/Safari version, when it could be parsed. */
  major: number | null;
}

/**
 * Detect iOS/iPadOS and its major version.
 *
 * iPhone/iPad report `OS 26_0` in the UA; iPadOS presents itself as "Macintosh"
 * plus touch points, so we fall back to Safari's `Version/` token. Version matters
 * because iOS 26 moved "Add to Home Screen" behind the "•••" menu.
 */
export function detectIos(): IosInfo {
  if (typeof navigator === 'undefined') return { isIOS: false, major: null };
  const ua = navigator.userAgent;
  const iPadOS = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || iPadOS;
  const m = /OS (\d+)_/.exec(ua) ?? /Version\/(\d+)/.exec(ua);
  return { isIOS, major: m ? Number(m[1]) : null };
}

/** Detect Android — used only to pick the right "re-allow notifications" wording. */
export function isAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/.test(navigator.userAgent);
}
