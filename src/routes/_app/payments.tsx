/**
 * Payments (الدفعات) — the month status board + the member's own dues.
 *
 * Sections (each resource-reading one wrapped in its own <Suspense> skeleton +
 * <ErrorBoundary> retry):
 *   0) Month fund total — the whole-group صندوق الشهر: collected so far vs target,
 *      progress, days left, paid count (FundPotCard).
 *   1) Dues hero — the signed-in member's own قسط for the month, marked «من
 *      الكبار» when it is; gold "ادفع الحين" CTA opens the PaySheet. Claim /
 *      unclaim are OPTIMISTIC: they patch my record and my row on the board, so
 *      only those two change.
 *   2) Member status board — every member's row with THEIR قسط; القايد gets
 *      inline أكّد / تراجع admin controls, also optimistic: confirming one member
 *      patches THAT row's status (see lib/data) — the board doesn't rebuild and
 *      nothing re-fetches unless the write fails. «تراجع» CONFIRMS first: أكّد is
 *      re-doable in one tap, but taking a confirmation BACK tells a member who
 *      already paid that he hasn't — and it was a 44px pill in a list of ten.
 *
 *   3) متأخرات — rows still unpaid/claimed on CLOSED months (a month can be
 *      closed with debt standing). Above the month gate, since it stands whether
 *      or not a month is open; renders only when non-empty. A member settles his
 *      own through the same PaySheet → claim; القايد confirms anyone's with the
 *      board's own row. Claim/unclaim patch the row, a confirm removes it.
 *
 * THE «القسط» BREAKDOWN CARD IS GONE, on purpose. It showed three numbers from
 * three different places — your snapshotted base, the CURRENT config's
 * base_split, and the whole group's الكبار total — under a heading that reads
 * personal, which is how a member could see «قسطك ٤٠» above «الأساسي ١٥» and
 * «الكبار ٥٠». A قسط is one number per member per month now (composed by القايد,
 * see fund/components/ComposeMonthSheet), so the hero states it and the fund card
 * states the group's goal. There is nothing left to break down.
 *
 * Data: month key is fetched first (fetchCurrentFundMonth → string | null); the
 * dependent resources are keyed off it, so a null month simply leaves them
 * un-fetched. Money state is admin-authoritative server-side; the optimism here
 * is UX only and is reconciled by the refetch (and rejected by RLS if invalid).
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Inbox, RotateCcw, Wallet } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Match,
  Show,
  Switch,
  createMemo,
  createResource,
  createSignal,
  lazy,
} from 'solid-js';
import {
  Button,
  ConfirmSheet,
  EmptyState,
  SaduBand,
  Skeleton,
  SkeletonCard,
} from '~/components/ui';
import { FundPotCard } from '~/features/fund/components/FundPotCard';
import { fetchDiwaniya, fetchCurrentFundMonth, fetchFundSummary } from '~/features/fund/queries';
import { DuesHero } from '~/features/payments/components/DuesHero';
import { MemberStatusRow } from '~/features/payments/components/MemberStatusRow';
import { PaySheet } from '~/features/payments/components/PaySheet';
import {
  adminConfirmPayment,
  adminSetUnpaid,
  claimPayment,
  fetchArrears,
  fetchMonthPayments,
  fetchMyPayment,
  unclaimPayment,
} from '~/features/payments/queries';
import type { MemberPayment, PaymentStatus } from '~/features/payments/schema';
import { useAuth } from '~/lib/auth';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD } from '~/lib/format';
import { toast } from '~/lib/toast';

/**
 * «متأخرات» — rows left unpaid on closed months. Lazily imported: most months
 * nobody is in arrears, and then its chunk never loads.
 */
const ArrearsCard = lazy(() =>
  import('~/features/payments/components/ArrearsCard').then((m) => ({ default: m.ArrearsCard })),
);

export const Route = createFileRoute('/_app/payments')({
  component: PaymentsScreen,
});

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={Inbox}
      title="ما قدرنا نجيب البيانات"
      description="صار خطأ بسيط — جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={() => props.retry()}>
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
  const fundSummary = createRecordResource(month, (m: string) => fetchFundSummary(m));

  // 3) My own payment row — keyed off (month, memberId). A null source key leaves
  //    the resource un-fetched, so the fetcher never runs without both values.
  const myKey = createMemo<{ month: string; memberId: string } | null>(() => {
    const m = month();
    const id = memberId();
    return m && id ? { month: m, memberId: id } : null;
  });
  const myPayment = createRecordResource(
    () => myKey(),
    (k) => fetchMyPayment(k.month, k.memberId),
  );

  // 4) The whole-month status board.
  const board = createListResource(month, (m: string) => fetchMonthPayments(m));

  // 5) متأخرات — unpaid/claimed rows on CLOSED months. Not month-keyed: arrears
  //    outlive the month they came from, and show even while no month is open.
  const arrears = createListResource(fetchArrears);
  // A member works his own debt; القايد works everyone's. UX only — RLS decides
  // what came back.
  const visibleArrears = createMemo(() =>
    isAdmin() ? arrears.rows() : arrears.rows().filter((r) => r.member_id === memberId()),
  );

  // --- PaySheet open state ---
  const [paySheetOpen, setPaySheetOpen] = createSignal(false);
  // The arrears row the sheet is paying, or null for this month's own قسط.
  const [payArrear, setPayArrear] = createSignal<MemberPayment | null>(null);

  // What the current member owes this month — one number, off their own row.
  const myExpected = createMemo<number>(() => myPayment.value()?.amount ?? 0);

  /** The sheet's amount / row: the arrears row it was opened for, else my month's. */
  const payExpected = (): number => payArrear()?.amount ?? myExpected();
  const payPaymentId = (): string | null => payArrear()?.id ?? myPayment.value()?.id ?? null;

  function openPaySheet(row: MemberPayment | null): void {
    setPayArrear(row);
    setPaySheetOpen(true);
  }

  /**
   * Optimistically set a member's status on the board. One field on one row, so
   * only that row's badge (and its أكّد / تراجع control) re-renders.
   */
  function patchBoardStatus(paymentId: string, status: PaymentStatus): void {
    board.patch(paymentId, { status });
  }

  /** Optimistically set my own row's status. */
  function patchMyStatus(status: PaymentStatus): void {
    myPayment.patch({ status });
  }

  /** Reconcile every payment resource against the server. */
  async function reconcile(): Promise<void> {
    await Promise.all([board.refresh(), myPayment.refresh()]);
  }

  // The month-total card (collected/paid-count) is server-derived from confirmed
  // payments — only admin confirm/unconfirm changes it. The refresh reconciles
  // into the card on screen, so the total ticks up without the FundPotCard
  // flashing back to its skeleton.
  function refreshSummary(): Promise<void> {
    return fundSummary.refresh();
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
    const p = myPayment.value();
    if (!p) return;
    setPaySheetOpen(false);
    patchMyStatus('claimed');
    patchBoardStatus(p.id, 'claimed');
    await runOptimistic(() => claimPayment(p.id));
  }

  async function handleUnclaim(): Promise<void> {
    const p = myPayment.value();
    if (!p) return;
    patchMyStatus('unpaid');
    patchBoardStatus(p.id, 'unpaid');
    await runOptimistic(() => unclaimPayment(p.id));
  }

  // --- arrears: the same claim / unclaim / confirm, on a closed month's row ---
  // A claim or unclaim changes one field → patch. A confirm takes the row out of
  // arrears → remove. A failure re-reads the list to snap back.
  async function runArrear(mutation: () => Promise<unknown>): Promise<void> {
    try {
      await mutation();
    } catch {
      toast.error('ما زبطت العملية، حاول مرة ثانية.');
      await arrears.refresh();
    }
  }

  async function handleArrearClaim(row: MemberPayment): Promise<void> {
    setPaySheetOpen(false);
    arrears.patch(row.id, { status: 'claimed' });
    await runArrear(() => claimPayment(row.id));
  }

  async function handleArrearUnclaim(row: MemberPayment): Promise<void> {
    arrears.patch(row.id, { status: 'unpaid' });
    await runArrear(() => unclaimPayment(row.id));
  }

  async function handleArrearConfirm(row: MemberPayment): Promise<void> {
    arrears.remove(row.id);
    await runArrear(() => adminConfirmPayment(row.id));
  }

  // --- admin: confirm / set-unpaid (optimistic) ---
  async function handleConfirm(paymentId: string): Promise<void> {
    patchBoardStatus(paymentId, 'paid');
    if (myPayment.value()?.id === paymentId) patchMyStatus('paid');
    await runOptimistic(() => adminConfirmPayment(paymentId));
    // Confirming adds this member's cut to the collected total — refresh it.
    void refreshSummary();
  }

  // «تراجع» confirms — the row it targets is one a member already paid.
  const [unpaidTarget, setUnpaidTarget] = createSignal<MemberPayment | null>(null);

  /** The targeted row's قسط, formatted — '' while no row is targeted. */
  const unpaidAmount = (): string => {
    const target = unpaidTarget();
    return target ? formatBHD(target.amount) : '';
  };

  async function handleSetUnpaid(): Promise<void> {
    const target = unpaidTarget();
    if (!target) return;
    const paymentId = target.id;
    patchBoardStatus(paymentId, 'unpaid');
    if (myPayment.value()?.id === paymentId) patchMyStatus('unpaid');
    await runOptimistic(() => adminSetUnpaid(paymentId));
    // Un-confirming removes their cut from the collected total — refresh it.
    void refreshSummary();
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الدفعات</h1>

        {/* متأخرات — older debt first, and outside the month gate: it stands
            whether or not a month is open. Renders nothing (no skeleton, either)
            unless there is something to settle. */}
        <arrears.Section skeleton={null} error={(retry) => <SectionError retry={retry} />}>
          <Show when={visibleArrears().length > 0}>
            <ArrearsCard
              rows={visibleArrears()}
              isAdmin={isAdmin()}
              memberId={memberId()}
              onPay={(row) => openPaySheet(row)}
              onUnclaim={handleArrearUnclaim}
              onConfirm={handleArrearConfirm}
            />
          </Show>
        </arrears.Section>

        {/* The month gate is driven entirely off monthData.state (reading .state
            never suspends or throws): errored → retry surface, still loading →
            skeleton, resolved-null → the designed "no month yet" empty state,
            open month → the sections (each with its own boundary + skeleton). */}
        <ErrorBoundary fallback={(_err, reset) => <SectionError retry={reset} />}>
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
              <SectionError retry={() => void monthActions.refetch()} />
            </Match>
            <Match when={monthData.state !== 'ready'}>
              <SkeletonCard lines={3} />
            </Match>
            <Match when={month()}>
              {/* 0) Month fund total — collected so far vs target (whole-group view). */}
              <fundSummary.Section
                skeleton={<SkeletonCard lines={3} />}
                error={(retry) => <SectionError retry={retry} />}
              >
                <Show when={fundSummary.value()}>{(s) => <FundPotCard summary={s()} />}</Show>
              </fundSummary.Section>

              {/* 1) Dues hero — my own status. */}
              <myPayment.Section
                skeleton={<SkeletonCard lines={2} />}
                error={(retry) => <SectionError retry={retry} />}
              >
                <Show
                  when={myPayment.value()}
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
                      isMajor={p().is_major}
                      onPay={() => openPaySheet(null)}
                      onUnclaim={handleUnclaim}
                    />
                  )}
                </Show>
              </myPayment.Section>

              {/* 2) Member status board. */}
              <section class="flex flex-col gap-2.5" aria-label="حالة الأعضاء">
                <h2 class="text-ink-soft text-[12px] font-bold">الأعضاء</h2>
                <board.Section
                  skeleton={
                    <div class="flex flex-col gap-2.5">
                      <For each={[0, 1, 2, 3, 4]}>
                        {() => <Skeleton height={62} radius="var(--radius-card)" />}
                      </For>
                    </div>
                  }
                  error={(retry) => <SectionError retry={retry} />}
                >
                  <Show
                    when={board.rows().length > 0}
                    fallback={
                      <EmptyState
                        icon={Inbox}
                        title="ما فيه أقساط بعد"
                        description="أول ما القايد يفتح قسط الشهر بتبيّن الأسماء هني."
                      />
                    }
                  >
                    <div class="flex flex-col gap-2.5">
                      <For each={board.rows()}>
                        {(payment) => (
                          <MemberStatusRow
                            payment={payment}
                            isMe={payment.member_id === memberId()}
                            isAdmin={isAdmin()}
                            onConfirm={() => handleConfirm(payment.id)}
                            onSetUnpaid={() => setUnpaidTarget(payment)}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </board.Section>
              </section>
            </Match>
          </Switch>
        </ErrorBoundary>
      </main>

      {/* «تراجع» confirm — money state, so it says whose and how much. The
          mutation is optimistic and `runOptimistic` swallows the failure into a
          toast + reconcile, so this never throws; the sheet just closes. */}
      <ConfirmSheet
        open={unpaidTarget() !== null}
        onOpenChange={(open) => {
          if (!open) setUnpaidTarget(null);
        }}
        title="نتراجع عن التأكيد؟"
        body={
          <>
            <span class="text-ink font-bold">{unpaidTarget()?.member.display_name}</span> بيرجع
            «باقي» بقسطه <span class="num text-ink font-bold">{unpaidAmount()}</span>، وينزل من
            محصّل الصندوق.
          </>
        }
        consequence="سوّها بس إذا التأكيد كان بالغلط — يوصله تنبيه إن قسطه صار باقي."
        confirmLabel="تراجع"
        pendingLabel="نتراجع…"
        confirmIcon={RotateCcw}
        onConfirm={handleSetUnpaid}
      />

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
              expected={payExpected()}
              paymentId={payPaymentId()}
              month={payArrear()?.month}
              onClaim={() => {
                const row = payArrear();
                return row ? handleArrearClaim(row) : handleClaim();
              }}
            />
          )}
        </Show>
      </ErrorBoundary>
    </>
  );
}
