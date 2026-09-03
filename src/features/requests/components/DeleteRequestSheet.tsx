/**
 * DeleteRequestSheet — the delete confirm for wiping a طلب off the board (القايد
 * only, enforced by the `requests_delete_admin` policy). رفض parks a طلب; this
 * removes it, because some طلبات just shouldn't stay on the list.
 *
 * The copy changes with the status, and that is the whole point of the sheet: an
 * APPROVED طلب already spawned a `planned_spending` row, and that row SURVIVES
 * the delete (`requests.id` is `on delete set null` on it). So القايد is told
 * plainly that the purchase stays in الخطة, instead of discovering it later —
 * which is exactly what `ConfirmSheet`'s `consequence` slot is for.
 *
 * Default-exported so callers can `lazy(() => import(...))` it and keep the
 * destructive flow out of the requests chunk's initial load.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { ConfirmSheet } from '~/components/ui';
import { deleteRequest } from '../queries';
import type { Request } from '../schema';

export interface DeleteRequestSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestId: string;
  requestTitle: string;
  /** Drives the extra warning about the planned_spending row that stays behind. */
  status: Request['status'];
  /** Called after a successful delete (list refetches / detail navigates back). */
  onDeleted: () => void | Promise<void>;
}

const DeleteRequestSheet: Component<DeleteRequestSheetProps> = (props) => {
  async function confirm(): Promise<void> {
    await deleteRequest(props.requestId);
    await props.onDeleted();
  }

  return (
    <ConfirmSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="نمسح الطلب؟"
      body={
        <>
          بتمسح <span class="text-ink font-bold">{props.requestTitle}</span> ومعاه كل الموافقات اللي
          جمعها. ما فيه رجعة.
        </>
      }
      consequence={
        props.status === 'approved'
          ? 'هذا الطلب صار مخطط شراء، والشراء يبقى بالخطة زي ما هو. لو ما تبيه، امسحه من المصاريف.'
          : undefined
      }
      confirmLabel="امسح الطلب"
      pendingLabel="نمسح…"
      cancelLabel="خلّه"
      confirmIcon={Trash2}
      successMessage="مسحنا الطلب"
      errorMessage="ما قدرنا نمسحه، حاول مرة ثانية."
      onConfirm={confirm}
    />
  );
};

export default DeleteRequestSheet;
