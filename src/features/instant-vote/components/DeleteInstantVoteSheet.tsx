/**
 * DeleteInstantVoteSheet — a confirm bottom sheet for removing a تصويت سريع
 * (creator or admin only, enforced by RLS). On confirm it calls
 * `deleteInstantVote` then notifies the host (which navigates back).
 * Self-contained pending + error state. Mirrors DeleteVoteSheet /
 * DeleteEventSheet.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toast } from '~/lib/toast';
import { deleteInstantVote } from '../queries';

export interface DeleteInstantVoteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  instantVoteId: string;
  instantVoteTitle: string;
  /** Called after a successful delete (host navigates back). */
  onDeleted: () => void | Promise<void>;
}

export const DeleteInstantVoteSheet: Component<DeleteInstantVoteSheetProps> = (props) => {
  const [busy, setBusy] = createSignal(false);

  async function confirm(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await deleteInstantVote(props.instantVoteId);
      await props.onDeleted();
      toast.success('حذفنا التصويت السريع');
      props.onOpenChange(false);
    } catch {
      toast.error('ما قدرنا نحذفه، حاول مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="نحذف التصويت السريع؟">
      <div class="flex flex-col gap-4">
        <p class="text-ink-soft text-[13px] leading-relaxed">
          بتحذف <span class="text-ink font-bold">{props.instantVoteTitle}</span> وكل الأصوات اللي
          انجمعت. ما فيه رجعة.
        </p>

        <div class="flex items-center gap-2">
          <Button variant="secondary" class="flex-1" onClick={() => props.onOpenChange(false)}>
            خلّه
          </Button>
          <Button
            variant="primary"
            class="flex-1"
            leadingIcon={Trash2}
            disabled={busy()}
            onClick={() => void confirm()}
          >
            <Show when={!busy()} fallback="نحذف…">
              احذف التصويت
            </Show>
          </Button>
        </div>
      </div>
    </Sheet>
  );
};
