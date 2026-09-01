/**
 * Payments (الدفعات) — the month status board + the member's own dues.
 *
 * Sections (each resource-reading one wrapped in its own <Suspense> skeleton +
 * <ErrorBoundary> retry):
 *   0) Month fund total — the whole-group صندوق الشهر: collected so far vs target,
 *      progress, days left, paid count (FundPotCard).
 *   1) Dues hero — the signed-in member's own status; gold "ادفع الحين" CTA opens
 *      the PaySheet. Claim / unclaim are OPTIMISTIC (flip the local row + my row,
 *      then refetch to reconcile).
 *   2) Split breakdown — القسط + الكبار surcharge, from the diwaniya config and
 *      this route's rotation read (SplitBreakdown itself is presentational).
 *   3) Member status board — every member's row; القايد gets inline أكّد / تراجع
 *      admin controls, also optimistic with refetch reconcile.
 *
 * Data: month key is fetched first (fetchCurrentFundMonth → string | null); the
 * dependent resources are keyed off it, so a null month simply leaves them
 * un-fetched. Money state is admin-authoritative server-side; the optimism here
 * is UX only and is reconciled by the refetch (and rejected by RLS if invalid).
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Inbox, Wallet } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Match,
  Show,
  Suspense,
  Switch,
  createMemo,
  createResource,
  createSignal,
  useTransition,
} from 'solid-js';
import { Button, EmptyState, SaduBand, Skeleton, SkeletonCard } from '~/components/ui';
import { FundPotCard } from '~/features/fund/components/FundPotCard';
import { fetchDiwaniya, fetchCurrentFundMonth, fetchFundSummary } from '~/features/fund/queries';
import { DuesHero } from '~/features/payments/components/DuesHero';
import { MemberStatusRow } from '~/features/payments/components/MemberStatusRow';
import { PaySheet } from '~/features/payments/components/PaySheet';
import { SplitBreakdown } from '~/features/payments/components/SplitBreakdown';
import {
  adminConfirmPayment,
  adminSetUnpaid,
  claimPayment,
  fetchMonthPayments,
  fetchMyPayment,
  unclaimPayment,
} from '~/features/payments/queries';
import type { PaymentStatus } from '~/features/payments/schema';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { useAuth } from '~/lib/auth';
import { toast } from '~/lib/toast';

export const Route = createFileRoute('/_app/payments')({
  component: PaymentsScreen,
});

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { reset: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب البيانات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.reset()}>
          إعادة المحاولة
        </Button>
      }
    />
  );
}

function PaymentsScreen() {
  const auth = useAuth();
  const memberId = createMemo(() => auth.profile()?.id ?? null);
  const isAdmin = createMemo(() => auth.isAdmin());

  // 1) The open month (or null) — drives every dependent resource. The accessor
  //    is state-guarded so the resource is only ever READ once it's settled: it
  //    feeds memos and resource sources at component scope, outside the section
  //    <Suspense> boundaries, where a pending read would register with the
  //    route-level Suspense (wedging the pending screen if the fetch fails) and
  //    an errored read would throw past the section boundaries. Loading/error
  //    render states are driven explicitly off `monthData.state` below.
  const [monthData, monthActions] = createResource(fetchCurrentFundMonth);
  const month = (): string | null =>
    monthData.state === 'ready' ? (monthData()?.month ?? null) : null;

  // 2) The diwaniya config (split numbers + Benefit details). No month key needed.
  const [diwaniya] = createResource(fetchDiwaniya);

  // 2b) Whole-group month fund totals — keyed off the open month; a null month
  //     leaves it un-fetched, like the other month-keyed resources here.
  const [summary, summaryActions] = createResource(month, (m) => fetchFundSummary(m));

  // 2c) The month's دوران الكبار rows, for the split breakdown. Read here rather
  //     than inside SplitBreakdown so it reuses this route's month key instead of
  //     fetching its own; it is only ever read inside the breakdown's own
  //     <Suspense>/<ErrorBoundary> section below.
  const [rotation] = createResource(month, (m) => fetchMonthRotation(m));

  // 3) My own payment row — keyed off (month, memberId). A null source key leaves
  //    the resource un-fetched, so the fetcher never runs without both values.
  const myKey = createMemo<{ month: string; memberId: string } | null>(() => {
    const m = month();
    const id = memberId();
    return m && id ? { month: m, memberId: id } : null;
  });
  const [myPayment, myPaymentActions] = createResource(myKey, (k) =>
    fetchMyPayment(k.month, k.memberId),
  );

  // 4) The whole-month status board.
  const [board, boardActions] = createResource(month, (m) => fetchMonthPayments(m));

  // --- PaySheet open state ---
  const [paySheetOpen, setPaySheetOpen] = createSignal(false);

  // Amount the current member owes = base + major extra (from their own row).
  const myExpected = createMemo<number>(() => {
    const p = myPayment();
    return p ? p.base_amount + p.major_extra : 0;
  });

  /**
   * Optimistically set a member's status on the board (mutate the resource in
   * place), then return so the caller can fire the real mutation + refetch.
   */
  function patchBoardStatus(paymentId: string, status: PaymentStatus): void {
    boardActions.mutate((rows) =>
      rows?.map((row) => (row.id === paymentId ? { ...row, status } : row)),
    );
  }

  /** Optimistically set my own row's status. */
  function patchMyStatus(status: PaymentStatus): void {
    myPaymentActions.mutate((p) => (p ? { ...p, status } : p));
  }

  /** Reconcile every payment resource against the server. */
  async function reconcile(): Promise<void> {
    await Promise.all([boardActions.refetch(), myPaymentActions.refetch()]);
  }

  // The month-total card (collected/paid-count) is server-derived from confirmed
  // payments — only admin confirm/unconfirm changes it. Refetch it inside a
  // transition so the total updates WITHOUT re-suspending the FundPotCard's
  // <Suspense> and flashing its skeleton.
  const [, startSummaryReconcile] = useTransition();
  function refetchSummary(): Promise<void> {
    return startSummaryReconcile(() => {
      void summaryActions.refetch();
    });
  }

  /**
   * Run an already-applied optimistic mutation. On success we DON'T refetch — the
   * optimistic state already equals server truth (only status is shown), and a
   * refetch would re-suspend the board/hero <Suspense>, flashing the skeletons
   * like a reload. We only reconcile on FAILURE, to snap back to server truth,
   * and surface a toast (no inline banner — that would shift the page).
   */
  async function runOptimistic(mutation: () => Promise<unknown>): Promise<void> {
    try {
      await mutation();
    } catch {
      toast.error('ما زبطت العملية، حاول مرة ثانية.');
      await reconcile();
    }
  }

  // --- member: claim / unclaim (optimistic) ---
  async function handleClaim(): Promise<void> {
    const p = myPayment();
    if (!p) return;
    setPaySheetOpen(false);
    patchMyStatus('claimed');
    patchBoardStatus(p.id, 'claimed');
    await runOptimistic(() => claimPayment(p.id));
  }

  async function handleUnclaim(): Promise<void> {
    const p = myPayment();
    if (!p) return;
    patchMyStatus('unpaid');
    patchBoardStatus(p.id, 'unpaid');
    await runOptimistic(() => unclaimPayment(p.id));
  }

  // --- admin: confirm / set-unpaid (optimistic) ---
  async function handleConfirm(paymentId: string): Promise<void> {
    patchBoardStatus(paymentId, 'paid');
    if (myPayment()?.id === paymentId) patchMyStatus('paid');
    await runOptimistic(() => adminConfirmPayment(paymentId));
    // Confirming adds this member's cut to the collected total — refresh it.
    void refetchSummary();
  }

  async function handleSetUnpaid(paymentId: string): Promise<void> {
    patchBoardStatus(paymentId, 'unpaid');
    if (myPayment()?.id === paymentId) patchMyStatus('unpaid');
    await runOptimistic(() => adminSetUnpaid(paymentId));
    // Un-confirming removes their cut from the collected total — refresh it.
    void refetchSummary();
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الدفعات</h1>

        {/* The month gate is driven entirely off monthData.state (reading .state
            never suspends or throws): errored → retry surface, still loading →
            skeleton, resolved-null → the designed "no month yet" empty state,
            open month → the sections (each with its own boundary + skeleton). */}
        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Switch
            fallback={
              <EmptyState
                icon={Wallet}
                title="ما فتح صندوق هالشهر بعد"
                description="أول ما القايد يفتح صندوق الشهر بتطلع أقساطكم هني 🤝"
              />
            }
          >
            <Match when={monthData.state === 'errored'}>
              <SectionError reset={() => void monthActions.refetch()} />
            </Match>
            <Match when={monthData.state !== 'ready'}>
              <SkeletonCard lines={3} />
            </Match>
            <Match when={month()}>
              {/* 0) Month fund total — collected so far vs target (whole-group view). */}
              <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
                <Suspense fallback={<SkeletonCard lines={3} />}>
                  <Show when={summary()}>{(s) => <FundPotCard summary={s()} />}</Show>
                </Suspense>
              </ErrorBoundary>

              {/* 1) Dues hero — my own status. */}
              <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
                <Suspense fallback={<SkeletonCard lines={2} />}>
                  <Show
                    when={myPayment()}
                    fallback={
                      <EmptyState
                        icon={Wallet}
                        title="ما عندك قسط هالشهر"
                        description="ما عندك قسط مفتوح لهالشهر بعد."
                      />
                    }
                  >
                    {(p) => (
                      <DuesHero
                        status={p().status}
                        expected={myExpected()}
                        onPay={() => setPaySheetOpen(true)}
                        onUnclaim={handleUnclaim}
                      />
                    )}
                  </Show>
                </Suspense>
              </ErrorBoundary>

              {/* 2) Split breakdown — from the diwaniya config. */}
              <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
                <Suspense fallback={<SkeletonCard lines={3} />}>
                  <Show when={diwaniya()}>
                    {(d) => <SplitBreakdown diwaniya={d()} rotation={rotation() ?? []} />}
                  </Show>
                </Suspense>
              </ErrorBoundary>

              {/* 3) Member status board. */}
              <section class="flex flex-col gap-2.5" aria-label="حالة الأعضاء">
                <h2 class="text-ink-soft text-[12px] font-bold">الأعضاء</h2>
                <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
                  <Suspense
                    fallback={
                      <div class="flex flex-col gap-2.5">
                        <For each={[0, 1, 2, 3, 4]}>
                          {() => <Skeleton height={62} radius="var(--radius-card)" />}
                        </For>
                      </div>
                    }
                  >
                    <Show
                      when={board()}
                      fallback={
                        <EmptyState
                          icon={Inbox}
                          title="ما فيه أقساط بعد"
                          description="أول ما القايد يفتح قسط الشهر بتبيّن الأسماء هني."
                        />
                      }
                    >
                      {(rows) => (
                        <div class="flex flex-col gap-2.5">
                          <For each={rows()}>
                            {(payment) => (
                              <MemberStatusRow
                                payment={payment}
                                isMe={payment.member_id === memberId()}
                                isAdmin={isAdmin()}
                                onConfirm={() => handleConfirm(payment.id)}
                                onSetUnpaid={() => handleSetUnpaid(payment.id)}
                              />
                            )}
                          </For>
                        </div>
                      )}
                    </Show>
                  </Suspense>
                </ErrorBoundary>
              </section>
            </Match>
          </Switch>
        </ErrorBoundary>
      </main>

      {/* Pay sheet — needs the diwaniya Benefit details. Rendered once diwaniya is
          in. This read sits OUTSIDE the section boundaries above, so it gets its
          own silent ErrorBoundary: if the config fetch fails, the visible error
          already surfaces in the split-breakdown section — the sheet just stays
          unmounted instead of crashing the whole route. */}
      <ErrorBoundary fallback={() => null}>
        <Show when={diwaniya()}>
          {(d) => (
            <PaySheet
              open={paySheetOpen()}
              onOpenChange={setPaySheetOpen}
              diwaniya={d()}
              expected={myExpected()}
              paymentId={myPayment()?.id ?? null}
              onClaim={handleClaim}
            />
          )}
        </Show>
      </ErrorBoundary>
    </>
  );
}
