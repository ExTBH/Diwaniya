/**
 * Money (الفلوس) — how much the diwaniya actually holds, and why. Plan:
 * docs/fund-balance-plan.md §4.
 *
 * Three resource-backed sections, each with its own `<Section>` skeleton + retry:
 *   1. The hero — the total in the fund (danger tone when negative), what came in
 *      and went out, and what the fund owes members. Derived server-side by
 *      `fund_balance()`; القايد's «عدّل الصندوق» sits under it.
 *   2. «الصندوق عليه» — out-of-pocket صرف still owed to whoever paid it. القايد:
 *      رجّعنا له / خلّها هدية; the payer: خلّها عليّ; everyone else reads.
 *   3. «وين راحت الفلوس» — every movement behind the number, grouped by month.
 *      Capped at the latest HISTORY_LIMIT movements (a 10-member group adds a
 *      handful a month, so that is years); the footer says so when it bites.
 *
 * Mutations do the small thing (CLAUDE.md → UI loading): a settle `remove`s the row
 * from the owed list and `refresh`es the balance (server-derived), plus the
 * history when money actually left the fund (repaid). A deleted adjustment is
 * `remove`d from the history; a new one refreshes both (the server orders it).
 * Settling and deleting pass through a ConfirmSheet — both are final.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Coins, Gift, HandCoins, Inbox, SlidersHorizontal, Trash2 } from 'lucide-solid';
import { For, Show, Suspense, createEffect, createMemo, createSignal, lazy, on } from 'solid-js';
import {
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  SaduBand,
  Skeleton,
  SkeletonCard,
} from '~/components/ui';
import { FundBalanceHero } from '~/features/fund-balance/components/FundBalanceHero';
import { MovementHistory } from '~/features/fund-balance/components/MovementHistory';
import { OwedRow, payerNameOf } from '~/features/fund-balance/components/OwedRow';
import {
  deleteAdjustment,
  fetchFundBalance,
  fetchFundMovements,
  fetchOwedToMembers,
  settleOutOfPocket,
} from '~/features/fund-balance/queries';
import type { FundMovement, SettleOutcome } from '~/features/fund-balance/schema';
import { memberNameOf } from '~/features/members/components/MemberRow';
import { fetchMembers } from '~/features/members/queries';
import type { SpendingRow } from '~/features/spending/schema';
import { logSpendingSheet } from '~/features/spending/logSheet.store';
import { useAuth } from '~/lib/auth';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';

/** Only القايد opens it — so only القايد downloads it. */
const AdjustSheet = lazy(() => import('~/features/fund-balance/components/AdjustSheet'));

/** How many movements the history shows, newest first. */
const HISTORY_LIMIT = 100;

export const Route = createFileRoute('/_app/money')({
  component: MoneyScreen,
});

/** settle_out_of_pocket refused because the row is no longer `owed`. */
function isAlreadySettled(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === 'object' &&
    'message' in err &&
    String(err.message).includes('already settled')
  );
}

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

interface SettleTarget {
  row: SpendingRow;
  outcome: SettleOutcome;
}

function MoneyScreen() {
  const auth = useAuth();
  const viewerId = (): string | undefined => auth.user()?.id;

  const balance = createRecordResource(fetchFundBalance);
  const owed = createListResource(fetchOwedToMembers);
  const history = createListResource(() => fetchFundMovements({ limit: HISTORY_LIMIT }), {
    key: 'ref_id',
  });
  // Names for the history's "who" — shares the history's Section via <Sync />.
  const members = createListResource(fetchMembers);
  const nameById = createMemo(
    () => new Map(members.rows().map((member) => [member.id, memberNameOf(member)])),
  );

  // A صرف logged from the FAB moves the balance and lands in the history (and a
  // pocket one in the owed list). Refresh in place — never a source change.
  createEffect(
    on(
      () => logSpendingSheet.version(),
      () => {
        void balance.refresh();
        void owed.refresh();
        void history.refresh();
      },
      { defer: true },
    ),
  );

  // ── settle (repaid / gift) ──────────────────────────────────────────────
  // `target` outlives `settleOpen` so the sheet keeps its words while it closes.
  const [settleOpen, setSettleOpen] = createSignal(false);
  const [settleTarget, setSettleTarget] = createSignal<SettleTarget | null>(null);

  const askSettle = (row: SpendingRow, outcome: SettleOutcome): void => {
    setSettleTarget({ row, outcome });
    setSettleOpen(true);
  };

  const confirmSettle = async (): Promise<void> => {
    const target = settleTarget();
    if (!target) return;
    const copy = settleCopy();
    try {
      await settleOutOfPocket(target.row.id, target.outcome);
    } catch (err) {
      // The row may have moved under us — most often the payer let it go (or
      // القايد paid it back) from another phone while this sheet was open. The
      // list is stale either way: refresh it and the server-derived numbers, so
      // a settled row disappears instead of inviting a second tap.
      void owed.refresh();
      void balance.refresh();
      void history.refresh();
      if (isAlreadySettled(err)) {
        toast.show('سبقك أحد — هذي انحسمت خلاص', 'info');
        setSettleOpen(false);
        return;
      }
      throw err; // ConfirmSheet stays open with its retry line.
    }
    owed.remove(target.row.id);
    void balance.refresh();
    // A gift never touched the fund's money, so the history has nothing new.
    if (target.outcome === 'repaid') void history.refresh();
    if (copy) toast.success(copy.success);
  };

  /** The viewer is letting his own صرف go (not القايد deciding for him). */
  const selfGift = (): boolean => {
    const target = settleTarget();
    return target?.outcome === 'gift' && target.row.payer_id === viewerId();
  };

  const settleCopy = createMemo(() => {
    const target = settleTarget();
    if (!target) return null;
    const name = payerNameOf(target.row);
    const amount = formatBHD(target.row.amount);
    if (target.outcome === 'repaid') {
      return {
        title: `رجّعتوا لـ${name}؟`,
        body: `بنسجّل إن الصندوق رجّع ${amount} لـ${name} عن «${target.row.title}» — وبتنقص من الصندوق الحين. بيوصله تنبيه.`,
        confirm: 'إي، رجّعناها',
        success: 'تسجّلت — الصندوق ما عليه له شي',
      };
    }
    if (selfGift()) {
      return {
        title: 'خلّها عليك؟',
        body: `دفعت ${amount} عن «${target.row.title}» من جيبك. لو خليتها عليك، الصندوق ما يرجّع لك شي عنها. الله يعطيك العافية.`,
        confirm: 'إي، خلّها عليّ',
        success: 'تسلم يدك 🤝',
      };
    }
    return {
      title: 'نخليها هدية؟',
      body: `${name} دفع ${amount} عن «${target.row.title}» من جيبه. لو صارت هدية، الصندوق ما يرجّع له شي عنها ولا ينقص منه فلس.`,
      confirm: 'إي، هدية',
      success: 'تسجّلت هدية — الله يعطيه العافية',
    };
  });

  // ── delete an adjustment ────────────────────────────────────────────────
  const [deleteOpen, setDeleteOpen] = createSignal(false);
  const [deleteTarget, setDeleteTarget] = createSignal<FundMovement | null>(null);

  const askDelete = (movement: FundMovement): void => {
    setDeleteTarget(movement);
    setDeleteOpen(true);
  };

  const confirmDelete = async (): Promise<void> => {
    const target = deleteTarget();
    if (!target) return;
    await deleteAdjustment(target.ref_id);
    history.remove(target.ref_id);
    void balance.refresh();
  };

  // ── adjust ──────────────────────────────────────────────────────────────
  // Mounted on the first open only, so the lazy chunk is fetched when القايد
  // actually taps — not when he merely visits.
  const [adjustOpen, setAdjustOpen] = createSignal(false);
  const [adjustMounted, setAdjustMounted] = createSignal(false);
  const openAdjust = (): void => {
    setAdjustMounted(true);
    setAdjustOpen(true);
  };

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الفلوس</h1>

        {/* 1 — The total (hero) */}
        <balance.Section
          skeleton={<Skeleton height={150} radius="var(--radius-raised)" />}
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show when={balance.value()}>{(b) => <FundBalanceHero balance={b()} />}</Show>
        </balance.Section>

        <Show when={auth.isAdmin()}>
          <Button
            variant="secondary"
            fullWidth
            leadingIcon={SlidersHorizontal}
            onClick={openAdjust}
          >
            عدّل الصندوق
          </Button>
        </Show>

        {/* 2 — What the fund owes members */}
        <section class="flex flex-col gap-2.5" aria-label="الصندوق عليه">
          <h2 class="text-ink font-heading text-[18px] font-bold">الصندوق عليه</h2>
          <owed.Section
            skeleton={<SkeletonCard lines={2} />}
            error={(retry) => <SectionError retry={retry} />}
          >
            <Show
              when={owed.rows().length > 0}
              fallback={
                <p class="text-ink-soft ps-1.5 text-[12px] font-medium">
                  ما على الصندوق شي لأحد — كل شي خالص.
                </p>
              }
            >
              <div class="flex flex-col gap-2.5">
                <For each={owed.rows()}>
                  {(row) => (
                    <OwedRow
                      row={row}
                      isAdmin={auth.isAdmin()}
                      viewerId={viewerId()}
                      onSettle={askSettle}
                    />
                  )}
                </For>
              </div>
            </Show>
          </owed.Section>
        </section>

        {/* 3 — Every movement, by month */}
        <section class="flex flex-col gap-2.5" aria-label="وين راحت الفلوس">
          <h2 class="text-ink font-heading text-[18px] font-bold">وين راحت الفلوس</h2>
          <history.Section
            skeleton={
              <Card>
                <SkeletonCard lines={3} />
              </Card>
            }
            error={(retry) => <SectionError retry={retry} />}
          >
            <members.Sync />
            <Show
              when={history.rows().length > 0}
              fallback={
                <Card>
                  <EmptyState
                    icon={Coins}
                    title="ما فيه حركة بعد"
                    description="أول ما ينأكد قسط أو ينصرف شي من الصندوق، بيبيّن هني."
                  />
                </Card>
              }
            >
              <MovementHistory
                movements={history.rows()}
                memberName={(id) => nameById().get(id)}
                isAdmin={auth.isAdmin()}
                onDeleteAdjustment={askDelete}
              />
              <Show when={history.rows().length >= HISTORY_LIMIT}>
                <p class="text-ink-mute text-center text-[11px] font-medium">
                  هذي آخر {toArabicDigits(HISTORY_LIMIT)} حركة بس.
                </p>
              </Show>
            </Show>
          </history.Section>
        </section>
      </main>

      <ConfirmSheet
        open={settleOpen()}
        onOpenChange={setSettleOpen}
        title={settleCopy()?.title ?? ''}
        body={settleCopy()?.body ?? ''}
        consequence="ما تقدر ترجع فيها بعدين."
        confirmLabel={settleCopy()?.confirm ?? ''}
        pendingLabel="نسجّل…"
        confirmIcon={settleTarget()?.outcome === 'repaid' ? HandCoins : Gift}
        tone="primary"
        onConfirm={confirmSettle}
      />

      <ConfirmSheet
        open={deleteOpen()}
        onOpenChange={setDeleteOpen}
        title="نمسح الحركة؟"
        body={`بنمسح «${deleteTarget()?.label ?? ''}» (${formatBHD(Math.abs(deleteTarget()?.amount ?? 0))}) من السجل، والصندوق يرجع مثل ما كان قبلها.`}
        confirmLabel="امسحها"
        pendingLabel="نمسح…"
        confirmIcon={Trash2}
        successMessage="انمسحت"
        onConfirm={confirmDelete}
      />

      <Show when={adjustMounted() && auth.isAdmin()}>
        {/* Own boundary: the chunk loading must not suspend the whole screen. */}
        <Suspense fallback={null}>
          <AdjustSheet
            open={adjustOpen()}
            onOpenChange={setAdjustOpen}
            onSaved={() => {
              void balance.refresh();
              void history.refresh();
            }}
          />
        </Suspense>
      </Show>
    </>
  );
}
