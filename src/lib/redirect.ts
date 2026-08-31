/**
 * Post-gate destination sanitising, shared by every screen that takes a `?redirect=`
 * search param (/login and /enable-notifications).
 *
 * A gate stores where the member was heading and sends them on once they pass. That
 * value arrives from the URL, so it is untrusted: it must never become an
 * off-origin navigation, and it must never point back at a gate screen — that is
 * exactly how a redirect loop is built.
 */

/** Screens that must never be a post-gate destination (they are gates themselves). */
const GATE_PATHS = ['/login', '/install', '/enable-notifications'];

/**
 * Reduce an arbitrary `redirect` value to a safe internal path, or '/' .
 *
 * Accepts either a full same-origin URL (that's what `location.href` gives the
 * guards) or a bare path. Rejects other origins, protocol-relative "//host", and
 * any gate path.
 */
export function safeRedirect(target: string | undefined): string {
  if (!target) return '/';
  let path = target;
  try {
    // `location.href` yields a full URL — reduce it to path + search + hash.
    if (/^https?:\/\//i.test(target)) {
      const u = new URL(target);
      path = u.pathname + u.search + u.hash;
    }
  } catch {
    return '/';
  }
  // Reject anything that isn't an internal path; "//host" is protocol-relative.
  if (!path.startsWith('/') || path.startsWith('//')) return '/';
  // Never loop back into a gate.
  if (GATE_PATHS.some((gate) => path === gate || path.startsWith(`${gate}?`))) return '/';
  return path;
}
