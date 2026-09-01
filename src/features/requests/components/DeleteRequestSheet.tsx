/**
 * DeleteRequestSheet — a confirm bottom sheet for wiping a طلب off the board
 * (القايد only, enforced by the `requests_delete_admin` policy). رفض parks a
 * طلب; this removes it, because some طلبات just shouldn't stay on the list.
 *
 * The copy changes with the status, and that is the whole point of the sheet: an
 * APPROVED طلب already spawned a `planned_spending` row, and that row SURVIVES
 * the delete (`requests.id` is `on delete set null` on it). So القايد is told
 * plainly that the purchase stays in الخطة, instead of discovering it later.
 *
 * On confirm it calls `deleteRequest` then notifies the host (list refetches,
 * detail navigates back). Self-contained pending + error state.
 *
 * Default-exported so callers can `lazy(() => import(...))` it and keep the
 * destructive flow out of the requests chunk's initial load.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toast } from '~/lib/toast';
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
  const [busy, setBusy] = createSignal(false);

  async function confirm(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await deleteRequest(props.requestId);
      await props.onDeleted();
      toast.success('مسحنا الطلب');
      props.onOpenChange(false);
    } catch {
      toast.error('ما قدرنا نمسحه، حاول مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="نمسح الطلب؟">
      <div class="flex flex-col gap-4">
        <p class="text-ink-soft text-[13px] leading-relaxed">
          بتمسح <span class="text-ink font-bold">{props.requestTitle}</span> ومعاه كل الموافقات اللي
          جمعها. ما فيه رجعة.
        </p>

        {/* The one surprise worth spelling out: the promotion's purchase stays. */}
        <Show when={props.status === 'approved'}>
          <p class="text-ink-soft text-[12.5px] leading-relaxed">
            بس خلّ ببالك: هذا الطلب صار مخطط شراء، والشراء يبقى بالخطة زي ما هو. لو ما تبيه، امسحه
            من المصاريف.
          </p>
        </Show>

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
            <Show when={!busy()} fallback="نمسح…">
              امسح الطلب
            </Show>
          </Button>
        </div>
      </div>
    </Sheet>
  );
};

export { DeleteRequestSheet };
export default DeleteRequestSheet;
