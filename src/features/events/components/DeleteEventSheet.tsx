/**
 * DeleteEventSheet — a confirm bottom sheet for removing a مناسبة (creator or
 * admin only, enforced by RLS). On confirm it calls `deleteEvent` then notifies
 * the host (which navigates back). Self-contained pending + error state.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toast } from '~/lib/toast';
import { deleteEvent } from '../queries';

export interface DeleteEventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventId: string;
  eventTitle: string;
  /** Called after a successful delete (host navigates back). */
  onDeleted: () => void | Promise<void>;
}

export const DeleteEventSheet: Component<DeleteEventSheetProps> = (props) => {
  const [busy, setBusy] = createSignal(false);

  async function confirm(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await deleteEvent(props.eventId);
      await props.onDeleted();
      toast.success('حذفنا المناسبة');
      props.onOpenChange(false);
    } catch {
      toast.error('ما قدرنا نلغيها، حاول مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="نلغي المناسبة؟">
      <div class="flex flex-col gap-4">
        <p class="text-ink-soft text-[13px] leading-relaxed">
          بتلغي <span class="text-ink font-bold">{props.eventTitle}</span> وكل تأكيدات الجماعة. ما
          فيه رجعة.
        </p>

        <div class="flex items-center gap-2">
          <Button variant="secondary" class="flex-1" onClick={() => props.onOpenChange(false)}>
            خلّها
          </Button>
          <Button
            variant="primary"
            class="flex-1"
            leadingIcon={Trash2}
            disabled={busy()}
            onClick={() => void confirm()}
          >
            <Show when={!busy()} fallback="نلغي…">
              ألغِ المناسبة
            </Show>
          </Button>
        </div>
      </div>
    </Sheet>
  );
};
