/**
 * `useGoBack` — a back affordance that returns you WHERE YOU CAME FROM.
 *
 * Every detail screen used to hardcode its parent list (`/members/$id` → back to
 * `/members`), which is wrong for most of the ways you actually get there: a
 * member's page opens from the payments board, a request card, an attendee
 * stack, «الكبار هالشهر», a chore row, a vote's voters — and tapping back threw
 * you onto the members list, losing the screen you were reading. Same for a vote
 * opened from Home and a طلب opened from a notification.
 *
 * So: step back through history when there IS history in this app's session,
 * and fall back to the parent list when there isn't — a deep link (a push
 * notification, a pasted URL, a fresh install) has nothing behind it, and
 * `history.back()` there would leave the PWA, which on a standalone iOS install
 * is a dead end. `useCanGoBack()` is the router's own test for that (it reads
 * the history index), so the fallback fires exactly when it should.
 */
import { useCanGoBack, useNavigate, useRouter } from '@tanstack/solid-router';

export interface BackAffordance {
  /** For the back button's onClick. */
  back: () => void;
  /**
   * What the button should SAY. «رجوع» when we're stepping back through history
   * (we don't know what's behind us, and naming the list would be a lie), the
   * list's own name when that list is genuinely where the button goes.
   */
  label: () => string;
}

/**
 * @param fallback      Where to go when this screen was opened directly — the
 *                      list the screen belongs to (`/members`, `/votes`, …).
 * @param fallbackLabel That list's Arabic name, for the label in that case.
 */
export function useGoBack(fallback: string, fallbackLabel: string): BackAffordance {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();

  return {
    back: () => {
      if (canGoBack()) {
        router.history.back();
        return;
      }
      void navigate({ to: fallback });
    },
    label: () => (canGoBack() ? 'رجوع' : fallbackLabel),
  };
}
