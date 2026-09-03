/**
 * DeleteVoteSheet — the delete confirm for a تصويت (creator or admin only,
 * enforced by RLS). The sheet body, pending state and toasts are the shared
 * `ConfirmSheet`; what stays here is the one thing that is specific to a vote —
 * that the ballots go with it.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { ConfirmSheet } from '~/components/ui';
import { deleteVote } from '../queries';

export interface DeleteVoteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  voteId: string;
  voteTitle: string;
  /** Called after a successful delete (host navigates back). */
  onDeleted: () => void | Promise<void>;
}

export const DeleteVoteSheet: Component<DeleteVoteSheetProps> = (props) => {
  async function confirm(): Promise<void> {
    await deleteVote(props.voteId);
    await props.onDeleted();
  }

  return (
    <ConfirmSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="نحذف التصويت؟"
      body={
        <>
          بتحذف <span class="text-ink font-bold">{props.voteTitle}</span> وكل الأصوات اللي انجمعت.
          ما فيه رجعة.
        </>
      }
      confirmLabel="احذف التصويت"
      pendingLabel="نحذف…"
      cancelLabel="خلّه"
      confirmIcon={Trash2}
      successMessage="حذفنا التصويت"
      errorMessage="ما قدرنا نحذفه، حاول مرة ثانية."
      onConfirm={confirm}
    />
  );
};
