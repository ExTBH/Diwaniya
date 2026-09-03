/**
 * RequestCard — a single request (طلب) in the list. Shows the proposer, reason,
 * estimated cost, approval progress ("X من Y موافقات" + a ProgressBar) and a
 * status badge. The "وافق" control casts/withdraws the current user's approval
 * OPTIMISTICALLY (bump count + toggle myApproval locally) then calls the query
 * and asks the host to refetch — the server may promote the request to
 * 'approved' on the threshold-th approval, which the refetch reflects.
 *
 * Admins (القايد) get a "رفض" control on open requests, and — on a REJECTED one
 * — "رجّعه للتصويت", because a rejection that cannot be taken back is a decision
 * القايد has to get right first time. رفض itself CONFIRMS: it parks the طلب on
 * the list for everybody and notifies the proposer, and it used to fire on the
 * first tap of a small pill sitting right beside «وافق». They also get "امسح
 * الطلب" at ANY status, behind its own sheet, because some طلبات shouldn't stay
 * on the list at all. All numbers route through lib/format; the approve control
 * keeps a >=44px hit target.
 */
import { Check, RotateCcw, ThumbsUp, Trash2, X } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, Suspense, createEffect, createSignal, lazy, on } from 'solid-js';
import { Badge, Button, Card, ConfirmSheet, ProgressBar } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { useAuth } from '~/lib/auth';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import { approveRequest, rejectRequest, reopenRequest, withdrawApproval } from '../queries';
import type { RequestWithMeta } from '../schema';

/** Destructive confirm flow — its own async chunk, mounted only once opened. */
const DeleteRequestSheet = lazy(() => import('./DeleteRequestSheet'));

export interface RequestCardProps {
  request: RequestWithMeta;
  threshold: number;
  /** Re-fetch the requests list after a mutation settles. */
  onChanged: () => void | Promise<void>;
  /**
   * Called after the طلب is deleted, instead of `onChanged`. The list leaves
   * this unset (refetching drops the row); the DETAIL route passes a navigate,
   * because refetching a deleted طلب there only yields "ما لقينا الطلب".
   */
  onDeleted?: () => void | Promise<void>;
}

/** First grapheme of a display name, for the avatar fallback. */
function initial(name: string): string {
  return [...name][0] ?? '؟';
}

export const RequestCard: Component<RequestCardProps> = (props) => {
  const auth = useAuth();
  const [busy, setBusy] = createSignal(false);

  // The delete sheet stays mounted once opened, so closing it doesn't unmount
  // (and re-fetch) its lazy chunk on every toggle.
  const [deleteOpen, setDeleteOpen] = createSignal(false);
  const [deleteMounted, setDeleteMounted] = createSignal(false);

  function openDelete(): void {
    setDeleteMounted(true);
    setDeleteOpen(true);
  }

  /**
   * After a delete: hand off to the host's own handler when it has one (the
   * detail route navigates away), otherwise just refetch — a list drops the row
   * on its own. Explicitly one OR the other, never both.
   */
  function handleDeleted(): void | Promise<void> {
    const onDeleted = props.onDeleted;
    return onDeleted ? onDeleted() : props.onChanged();
  }

  // Optimistic overrides: null/0 mean "use the server value from props".
  const [optimisticMine, setOptimisticMine] = createSignal<boolean | null>(null);
  const [optimisticDelta, setOptimisticDelta] = createSignal(0);

  /**
   * Clear the overlay the moment the server value it was standing in for lands.
   *
   * The row is reconciled IN PLACE now (see lib/data/listResource) — this card
   * is no longer thrown away and rebuilt by the host's refetch, which is what
   * used to reset these signals. Without this, an approval would be counted
   * twice: once by the server in `approvalCount`, once again by the stale delta.
   */
  createEffect(
    on(
      () => [props.request.approvalCount, props.request.myApproval] as const,
      () => {
        setOptimisticMine(null);
        setOptimisticDelta(0);
      },
      { defer: true },
    ),
  );

  const status = (): RequestWithMeta['status'] => props.request.status;
  const isOpen = (): boolean => status() === 'open';

  const mine = (): boolean => optimisticMine() ?? props.request.myApproval;
  const count = (): number => Math.max(0, props.request.approvalCount + optimisticDelta());

  /** Toggle this user's approval, optimistically, then call the query + refetch. */
  async function toggleApproval(): Promise<void> {
    if (busy() || !isOpen()) return;
    const currentlyMine = mine();
    setBusy(true);
    // Optimistic flip: bump/drop the count and toggle myApproval locally.
    setOptimisticMine(!currentlyMine);
    setOptimisticDelta((d) => d + (currentlyMine ? -1 : 1));
    try {
      if (currentlyMine) {
        const memberId = auth.user()?.id;
        if (memberId) await withdrawApproval(props.request.id, memberId);
      } else {
        await approveRequest(props.request.id);
      }
      // Refetch reflects the server's authoritative count + any promotion.
      await props.onChanged();
    } catch {
      // Roll back the optimistic flip on failure.
      setOptimisticMine(currentlyMine);
      setOptimisticDelta((d) => d + (currentlyMine ? 1 : -1));
    } finally {
      setBusy(false);
    }
  }

  // Admin: رفض, behind a confirm. It is not a delete, but it IS one-way for
  // everyone else — the طلب stops collecting approvals and the proposer is told.
  const [rejectOpen, setRejectOpen] = createSignal(false);

  /** Admin-only: reject the request, then refetch. Throws so the sheet reports it. */
  async function reject(): Promise<void> {
    setBusy(true);
    try {
      await rejectRequest(props.request.id);
      await props.onChanged();
    } finally {
      setBusy(false);
    }
  }

  /**
   * Admin-only: take the rejection back. The approvals the طلب already had were
   * never deleted, so it resumes at the count it was rejected on rather than
   * starting from zero.
   */
  async function reopen(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await reopenRequest(props.request.id);
      await props.onChanged();
    } catch {
      toast.error('ما قدرنا نرجّع الطلب. جرّب مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card class="flex flex-col gap-3">
      {/* Header: proposer + status badge */}
      <div class="flex items-center gap-3">
        <MemberAvatar
          memberId={props.request.proposer_id}
          name={props.request.proposer.display_name}
          size="list"
          initials={initial(props.request.proposer.display_name)}
          src={props.request.proposer.avatar_url ?? undefined}
          alt={props.request.proposer.display_name}
        />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-ink truncate text-[14px] font-bold">{props.request.title}</span>
          <span class="text-ink-soft truncate text-[11px] font-medium">
            {props.request.proposer.display_name}
          </span>
        </div>
        <Show when={status() === 'approved'}>
          <Badge variant="success">موافَق ✓</Badge>
        </Show>
        <Show when={status() === 'rejected'}>
          <Badge variant="danger">مرفوض</Badge>
        </Show>
        <Show when={isOpen()}>
          <Badge variant="warning">مفتوح</Badge>
        </Show>
      </div>

      {/* Reason */}
      <Show when={props.request.reason}>
        {(reason) => <p class="text-ink-soft text-[12.5px] leading-relaxed">{reason()}</p>}
      </Show>

      {/* Cost */}
      <div class="flex items-center justify-between">
        <span class="text-ink-soft text-[11px] font-bold">التكلفة التقريبية</span>
        <span class="num text-maroon text-[15px] font-bold">
          {formatBHD(props.request.est_cost)}
        </span>
      </div>

      {/* Approval progress */}
      <div class="flex flex-col gap-1.5">
        <span class="text-ink-soft text-[11px] font-bold">
          {toArabicDigits(count())} من {toArabicDigits(props.threshold)} موافقات
        </span>
        <ProgressBar value={count()} max={props.threshold} label="عدد الموافقات" />
      </div>

      {/* Promoted hint */}
      <Show when={status() === 'approved'}>
        <p class="text-[12px] font-bold" style={{ color: '#1f7a4d' }}>
          صار مخطط شراء ✓
        </p>
      </Show>

      {/* Controls */}
      <Show when={isOpen()}>
        <div class="flex items-center gap-2">
          {/* Approve / withdraw (▲) */}
          <Button
            variant={mine() ? 'secondary' : 'primary'}
            leadingIcon={mine() ? Check : ThumbsUp}
            disabled={busy()}
            onClick={() => void toggleApproval()}
            class="flex-1"
          >
            <Show when={mine()} fallback="وافق">
              وافقت
            </Show>
          </Button>

          {/* Admin reject */}
          <Show when={auth.isAdmin()}>
            <Button
              variant="secondary"
              leadingIcon={X}
              disabled={busy()}
              onClick={() => setRejectOpen(true)}
            >
              رفض
            </Button>
          </Show>
        </div>
      </Show>

      {/* Admin: take a rejection back. «رفض» used to be one-way in the UI even
          though the database always allowed reversing it — every control lived
          inside the isOpen() branch above, so a rejected card had nothing on it
          at all. Only rejected is reversible: reopening an APPROVED request
          would strand the planned_spending row its promotion created. */}
      <Show when={status() === 'rejected' && auth.isAdmin()}>
        <div class="flex flex-col gap-1.5">
          <Button
            variant="secondary"
            fullWidth
            leadingIcon={RotateCcw}
            disabled={busy()}
            onClick={() => void reopen()}
          >
            {busy() ? 'نرجّعه…' : 'رجّعه للتصويت'}
          </Button>
          <p class="text-ink-soft text-[11px] leading-relaxed">
            يرجع مفتوح بنفس الموافقات اللي جمعها، ونخبر الربع.
          </p>
        </div>
      </Show>

      {/* Admin: wipe the طلب off the board — open, rejected or approved alike.
          رفض only parks it; this removes it. Destructive, so it goes behind the
          confirm sheet and wears the danger treatment the events detail uses. */}
      <Show when={auth.isAdmin()}>
        <Button
          variant="danger"
          fullWidth
          leadingIcon={Trash2}
          disabled={busy()}
          onClick={openDelete}
        >
          امسح الطلب
        </Button>
      </Show>

      {/* رفض confirm — the approvals it already collected are kept, which is
          exactly why رفض is reversible and worth saying out loud here. */}
      <ConfirmSheet
        open={rejectOpen()}
        onOpenChange={setRejectOpen}
        title="نرفض الطلب؟"
        body={
          <>
            <span class="text-ink font-bold">{props.request.title}</span> بيوقف عن جمع الموافقات
            ويصير مرفوض للربع كلهم، ونخبر صاحب الطلب.
          </>
        }
        consequence="الموافقات اللي جمعها تبقى مكانها — تقدر ترجّعه للتصويت بعدين وما يبدي من الصفر."
        confirmLabel="ارفضه"
        pendingLabel="نرفض…"
        confirmIcon={X}
        errorMessage="ما قدرنا نرفض الطلب. جرّب مرة ثانية."
        successMessage="رفضنا الطلب"
        onConfirm={reject}
      />

      <Show when={deleteMounted()}>
        <Suspense fallback={null}>
          <DeleteRequestSheet
            open={deleteOpen()}
            onOpenChange={setDeleteOpen}
            requestId={props.request.id}
            requestTitle={props.request.title}
            status={status()}
            onDeleted={handleDeleted}
          />
        </Suspense>
      </Show>
    </Card>
  );
};
