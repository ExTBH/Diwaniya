/**
 * DeleteInstantVoteSheet — the delete confirm for a تصويت سريع (creator or admin
 * only, enforced by RLS). Body + copy only; the shared `ConfirmSheet` owns the
 * pending state, the button row and both toasts. Mirrors DeleteVoteSheet.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { ConfirmSheet } from '~/components/ui';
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
  async function confirm(): Promise<void> {
    await deleteInstantVote(props.instantVoteId);
    await props.onDeleted();
  }

  return (
    <ConfirmSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="نحذف التصويت السريع؟"
      body={
        <>
          بتحذف <span class="text-ink font-bold">{props.instantVoteTitle}</span> وكل الأصوات اللي
          انجمعت. ما فيه رجعة.
        </>
      }
      confirmLabel="احذف التصويت"
      pendingLabel="نحذف…"
      cancelLabel="خلّه"
      confirmIcon={Trash2}
      successMessage="حذفنا التصويت السريع"
      errorMessage="ما قدرنا نحذفه، حاول مرة ثانية."
      onConfirm={confirm}
    />
  );
};
