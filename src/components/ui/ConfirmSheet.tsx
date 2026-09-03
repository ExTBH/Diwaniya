/**
 * ConfirmSheet — the design-system `confirmSheet`: the one gate every
 * irreversible or outward-facing action passes through.
 *
 * It exists because that gate was hand-rolled five times (delete event, delete
 * vote, delete request, remove member, clear notifications) and MISSING at eight
 * others — رفض on a طلب, deleting a recurring bill, drawing a food winner,
 * reverting a confirmed payment, broadcasting a push, signing out. Each copy
 * carried the same three things: a busy signal, a two-button row, and a toast on
 * either outcome. This is those three things, spelled once.
 *
 * What it owns:
 *   • the pending state — `onConfirm` is awaited, both controls disable, the
 *     confirming label swaps to `pendingLabel` while it runs;
 *   • the outcome — success toast + close, or error toast with the sheet LEFT
 *     OPEN, because a failed destructive action that closes reads as a success;
 *   • the tone — `danger` when something is destroyed, `primary` when the action
 *     is merely one-way (closing a vote, drawing a winner, sending a push).
 *
 * What it does NOT own: the mutation. Callers pass `onConfirm` and keep their own
 * optimistic `remove`/`patch` next to the query, where the rest of the codebase
 * keeps it.
 */
import type { LucideIcon } from 'lucide-solid';
import type { Component, JSX } from 'solid-js';
import { Show, createSignal, mergeProps } from 'solid-js';
import { toast } from '~/lib/toast';
import { Button } from './Button';
import { Sheet } from './Sheet';

export interface ConfirmSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A question in the group's voice — «نمسح الطلب؟», not «تأكيد الحذف». */
  title: string;
  /** What is about to happen, and what will not come back. */
  body: JSX.Element;
  /**
   * A consequence the member would otherwise discover later — the planned
   * purchase that survives a delete, the push that reaches every device. Renders
   * on the danger tint so it reads as a heads-up, not as body copy.
   */
  consequence?: JSX.Element;
  /** The confirming button's label. */
  confirmLabel: string;
  /** Present-tense label while the mutation runs — «نمسح…». */
  pendingLabel?: string;
  /** Defaults to «خلّها» — backing out is always the calm option. */
  cancelLabel?: string;
  /** Icon on the confirming button (Lucide, per the design system). */
  confirmIcon?: LucideIcon;
  /**
   * `danger` destroys something; `primary` is one-way but destroys nothing
   * (closing a vote, drawing a winner, sending a broadcast). Defaults to danger.
   */
  tone?: 'danger' | 'primary';
  /** Toast title on success. Omit for an action whose caller toasts itself. */
  successMessage?: string;
  /** Toast title on failure. */
  errorMessage?: string;
  /** The mutation. Throwing keeps the sheet open and shows `errorMessage`. */
  onConfirm: () => void | Promise<void>;
}

export const ConfirmSheet: Component<ConfirmSheetProps> = (rawProps) => {
  const props = mergeProps(
    {
      cancelLabel: 'خلّها',
      tone: 'danger' as const,
      errorMessage: 'ما زبطت، حاول مرة ثانية.',
    },
    rawProps,
  );
  const [busy, setBusy] = createSignal(false);

  async function confirm(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await props.onConfirm();
      if (props.successMessage) toast.success(props.successMessage);
      props.onOpenChange(false);
    } catch {
      // Deliberately stay open: a retry is one tap away, and a sheet that closes
      // on failure looks exactly like one that closed on success.
      toast.error(props.errorMessage);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title={props.title}>
      <div class="flex flex-col gap-4">
        <p class="text-ink-soft text-[13px] leading-relaxed">{props.body}</p>

        <Show when={props.consequence}>
          <p class="bg-danger-fill border-danger-border text-ink rounded-card border px-3 py-2.5 text-[12px] leading-relaxed">
            {props.consequence}
          </p>
        </Show>

        <div class="flex items-center gap-2">
          <Button
            variant="secondary"
            class="flex-1"
            disabled={busy()}
            onClick={() => props.onOpenChange(false)}
          >
            {props.cancelLabel}
          </Button>
          <Button
            variant={props.tone}
            class="flex-1"
            leadingIcon={props.confirmIcon}
            disabled={busy()}
            onClick={() => void confirm()}
          >
            <Show when={!busy()} fallback={props.pendingLabel ?? 'لحظة…'}>
              {props.confirmLabel}
            </Show>
          </Button>
        </div>
      </div>
    </Sheet>
  );
};
