/**
 * RsvpButtons — the أنا جاي / معتذر RSVP control with two states:
 *
 *  • Chooser (no choice yet, or after "غيرت رأيي"): both buttons show. "أنا جاي"
 *    is the primary affordance — filled gold so it stands out — and "معتذر" is a
 *    quiet secondary.
 *  • Confirmed (a choice is set): the pair collapses to a status line + a "غيرت
 *    رأيي" button that reopens the chooser.
 *
 * The choice is set OPTIMISTICALLY (flip immediately), then `setRsvp` is called and
 * the host refetches so the server's authoritative counts land; on failure we roll
 * back and reopen the chooser. `tone` adapts the controls for the maroon hero
 * (`onMaroon`) vs. a light surface (`ink`). Hit targets stay >=44px via Button.
 */
import { Check, RotateCcw, X } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createEffect, createSignal, mergeProps, on, splitProps } from 'solid-js';
import { Button } from '~/components/ui';
import { useAuth } from '~/lib/auth';
import { setRsvp } from '../queries';
import type { RsvpStatus } from '../schema';

export interface RsvpButtonsProps {
  eventId: string;
  /** Server value for the current user's RSVP (going / declined / none). */
  myRsvp: RsvpStatus | null;
  /** Refetch the owning resource after the mutation settles. */
  onChanged: () => void | Promise<void>;
  tone?: 'onMaroon' | 'ink';
}

export const RsvpButtons: Component<RsvpButtonsProps> = (props) => {
  const merged = mergeProps({ tone: 'ink' as const }, props);
  const [local] = splitProps(merged, ['eventId', 'myRsvp', 'onChanged', 'tone']);

  const auth = useAuth();
  const [busy, setBusy] = createSignal(false);
  // null → use the server value from props; otherwise the optimistic choice.
  const [optimistic, setOptimistic] = createSignal<RsvpStatus | null>(null);
  // Force the chooser open (after "غيرت رأيي") even when a choice already exists.
  const [editing, setEditing] = createSignal(false);

  /**
   * Drop the optimistic choice once the server value lands. The event row is
   * reconciled IN PLACE now (see lib/data), so this component is no longer
   * rebuilt by the host's refresh — and a local override that outlives the
   * value it was standing in for would keep overriding every later change.
   */
  createEffect(
    on(
      () => local.myRsvp,
      () => setOptimistic(null),
      { defer: true },
    ),
  );

  const current = (): RsvpStatus | null => optimistic() ?? local.myRsvp;
  // Show the two-button chooser when there's no choice yet, or the user reopened it.
  const choosing = (): boolean => current() === null || editing();
  const going = (): boolean => current() === 'going';
  const onMaroon = (): boolean => local.tone === 'onMaroon';

  async function choose(status: RsvpStatus): Promise<void> {
    const userId = auth.user()?.id;
    if (busy() || !userId) return;
    const previous = current();
    setBusy(true);
    setOptimistic(status); // optimistic flip
    setEditing(false); // collapse to the confirmed view
    try {
      // Re-confirming the same choice just collapses — no needless write.
      if (previous !== status) {
        await setRsvp(local.eventId, userId, status);
        await local.onChanged();
      }
    } catch {
      setOptimistic(previous); // roll back
      setEditing(true); // reopen so they can retry
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show
      when={choosing()}
      fallback={
        <div class="flex items-center justify-between gap-3">
          <span
            class={[
              'inline-flex items-center gap-1.5 text-[14px] font-bold',
              going()
                ? onMaroon()
                  ? 'text-gold-bright'
                  : 'text-gold'
                : onMaroon()
                  ? 'text-on-maroon/80'
                  : 'text-ink-soft',
            ].join(' ')}
          >
            <Show
              when={going()}
              fallback={
                <>
                  <X size="1em" aria-hidden="true" />
                  أنت معتذر
                </>
              }
            >
              <Check size="1em" aria-hidden="true" />
              أنت جاي
            </Show>
          </span>
          <Button
            variant="secondary"
            leadingIcon={RotateCcw}
            disabled={busy()}
            onClick={() => setEditing(true)}
            class={onMaroon() ? '!border-on-maroon/40 !text-on-maroon' : ''}
          >
            غيرت رأيي
          </Button>
        </div>
      }
    >
      <div class="flex items-center gap-2">
        {/* "أنا جاي" is the primary affordance — always filled gold. */}
        <Button
          variant="gold"
          leadingIcon={Check}
          disabled={busy()}
          onClick={() => void choose('going')}
          class="flex-1"
        >
          أنا جاي
        </Button>
        <Button
          variant="secondary"
          leadingIcon={X}
          disabled={busy()}
          onClick={() => void choose('declined')}
          class={['flex-1', onMaroon() ? '!border-on-maroon/40 !text-on-maroon' : '']
            .filter(Boolean)
            .join(' ')}
        >
          معتذر
        </Button>
      </div>
    </Show>
  );
};
