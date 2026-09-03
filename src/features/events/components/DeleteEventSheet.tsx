/**
 * DeleteEventSheet — the delete confirm for a مناسبة (creator or admin only,
 * enforced by RLS). Body + copy only; the shared `ConfirmSheet` owns the pending
 * state, the button row and both toasts.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { ConfirmSheet } from '~/components/ui';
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
  async function confirm(): Promise<void> {
    await deleteEvent(props.eventId);
    await props.onDeleted();
  }

  return (
    <ConfirmSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="نلغي المناسبة؟"
      body={
        <>
          بتلغي <span class="text-ink font-bold">{props.eventTitle}</span> وكل تأكيدات الجماعة. ما
          فيه رجعة.
        </>
      }
      confirmLabel="ألغِ المناسبة"
      pendingLabel="نلغي…"
      confirmIcon={Trash2}
      successMessage="حذفنا المناسبة"
      errorMessage="ما قدرنا نلغيها، حاول مرة ثانية."
      onConfirm={confirm}
    />
  );
};
