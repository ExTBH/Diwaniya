/**
 * Spending (المصروفات) — design-system FEATURES §3.
 *
 * A صرف / مخطط segmented toggle switches the body between:
 *   • صرف (actual) — this month's total, per-category tiles, and the transactions
 *     log (newest first). A "سجّل مصروف" CTA opens the LogSpendingSheet.
 *   • مخطط (planned) — the planned-purchase list; each 'planned' item gets an
 *     "اشتريته" button that opens the MarkPurchasedSheet (planned → purchased),
 *     while 'purchased' items show a "تم الشراء" badge.
 *
 * Each resource-reading section owns its own <Suspense> skeleton + <ErrorBoundary>
 * retry. Mutations (log / mark-purchased) refetch the affected resources on
 * success. The صرف tab opens on the current calendar month and can be stepped
 * backwards (spending is filtered on
 * `spent_on`); amounts/dates always route through lib/format.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { ChevronLeft, ChevronRight, Inbox, Plus, Receipt } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
} from 'solid-js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconTile,
  ListRow,
  SaduBand,
  Segmented,
  Skeleton,
  SkeletonCard,
} from '~/components/ui';
import { LogSpendingSheet } from '~/features/spending/components/LogSpendingSheet';
import { MarkPurchasedSheet } from '~/features/spending/components/MarkPurchasedSheet';
import { categoryIcon } from '~/features/spending/components/categoryIcon';
import {
  fetchPlannedSpending,
  fetchSpending,
  fetchSpendingByCategory,
} from '~/features/spending/queries';
import { SPENDING_CATEGORY_LABELS, type PlannedSpending } from '~/features/spending/schema';
import { logSpendingSheet } from '~/features/spending/logSheet.store';
import { useAuth } from '~/lib/auth';
import { formatBHD, formatDate, formatMonthYear } from '~/lib/format';

export const Route = createFileRoute('/_app/spending')({
  component: SpendingScreen,
});

type Tab = 'actual' | 'planned';

/** Arabic label for a category, falling back to the raw value if unknown. */
function categoryLabel(category: string): string {
  return SPENDING_CATEGORY_LABELS[category as keyof typeof SPENDING_CATEGORY_LABELS] ?? category;
}

/** The current calendar month as a `YYYY-MM` key. */
function currentMonth(): string {
  const now = new Date();
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  return `${y}-${m}`;
}

/** `YYYY-MM` shifted by `delta` months, normalising the year rollover. */
function shiftMonth(month: string, delta: number): string {
  const [yStr, mStr] = month.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  const y = d.getFullYear().toString().padStart(4, '0');
  const m = (d.getMonth() + 1).toString().padStart(2, '0');
  return `${y}-${m}`;
}

/** A `YYYY-MM` key as a local Date on the first of that month. */
function monthDate(month: string): Date {
  const [yStr, mStr] = month.split('-');
  return new Date(Number(yStr), Number(mStr) - 1, 1);
}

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

function SpendingScreen() {
  const auth = useAuth();
  const [tab, setTab] = createSignal<Tab>('actual');

  // The صرف tab is month-scoped — its total and category breakdown only mean
  // something for one month — but it used to be HARD-PINNED to the current one,
  // which made older expenses unreachable: Home's «آخر المصاريف» lists the last
  // few rows regardless of date, so tapping through to a purchase logged last
  // month landed on a screen that did not contain it. The stepper is the fix;
  // "next" is capped at the current month so you cannot page into the future.
  const [month, setMonth] = createSignal(currentMonth());
  const atCurrentMonth = createMemo(() => month() === currentMonth());

  // Resource sources include the shared change-version so a log from the global
  // FAB (shell) refetches this screen too, not just the in-screen log sheet.
  const actualSrc = (): { month: string; v: number } => ({
    month: month(),
    v: logSpendingSheet.version(),
  });

  // --- صرف resources --- (refetch is driven by logSpendingSheet.version)
  const [spending] = createResource(actualSrc, (s) => fetchSpending({ month: s.month }));
  const [byCategory] = createResource(actualSrc, (s) => fetchSpendingByCategory(s.month));

  // --- مخطط resource ---
  const [planned] = createResource(
    () => logSpendingSheet.version(),
    () => fetchPlannedSpending(),
  );

  // Month total = sum of the month's rows (computed from the already-fetched list).
  const monthTotal = createMemo(() => (spending() ?? []).reduce((sum, row) => sum + row.amount, 0));

  // --- sheets ---
  const [logOpen, setLogOpen] = createSignal(false);
  const [purchaseTarget, setPurchaseTarget] = createSignal<PlannedSpending | null>(null);

  /**
   * After logging/purchasing: bump the shared version. Every spending resource
   * (here and on the Budget screen) keys off it, so they all refetch — no manual
   * per-resource refetch and no cross-screen staleness.
   */
  function handleLogged(): void {
    logSpendingSheet.notifyChanged();
  }

  function handlePurchased(): void {
    logSpendingSheet.notifyChanged();
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">المصروفات</h1>

        <Segmented
          ariaLabel="نوع المصروف"
          value={tab()}
          onChange={(v) => setTab(v as Tab)}
          options={[
            { value: 'actual', label: 'صرف' },
            { value: 'planned', label: 'مخطط' },
          ]}
        />

        <Show when={tab() === 'actual'} fallback={<PlannedTab />}>
          <ActualTab />
        </Show>
      </main>

      {/* Log-spending sheet — also reusable from the shell CreateSheet. */}
      <LogSpendingSheet
        open={logOpen()}
        onOpenChange={setLogOpen}
        onLogged={() => void handleLogged()}
      />

      {/* Planned → purchased confirm sheet. */}
      <MarkPurchasedSheet
        open={purchaseTarget() !== null}
        onOpenChange={(open) => {
          if (!open) setPurchaseTarget(null);
        }}
        planned={purchaseTarget()}
        onPurchased={() => void handlePurchased()}
      />
    </>
  );

  // --- صرف tab body ---
  function ActualTab() {
    return (
      <div class="flex flex-col gap-[18px]">
        {/* Month stepper. RTL: «السابق» sits on the inline-start (right) with a
            chevron pointing that way, so the arrows follow reading direction
            rather than the LTR convention. */}
        <div class="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="الشهر اللي قبل"
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            class="text-ink-soft inline-flex h-11 w-11 items-center justify-center"
          >
            <ChevronRight size="1.25em" aria-hidden="true" />
          </button>
          <span class="text-ink num text-[14px] font-bold">
            {formatMonthYear(monthDate(month()))}
          </span>
          <button
            type="button"
            aria-label="الشهر اللي بعد"
            disabled={atCurrentMonth()}
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            class="text-ink-soft inline-flex h-11 w-11 items-center justify-center disabled:opacity-30"
          >
            <ChevronLeft size="1.25em" aria-hidden="true" />
          </button>
        </div>

        {/* Month total */}
        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Suspense fallback={<SkeletonCard lines={1} />}>
            <Show when={spending()}>
              <Card class="flex items-center justify-between">
                <span class="text-ink-soft text-[12px] font-bold">
                  {atCurrentMonth() ? 'صرفنا هالشهر' : 'صرفنا بالشهر هذا'}
                </span>
                <span class="num text-maroon text-[22px] font-bold">{formatBHD(monthTotal())}</span>
              </Card>
            </Show>
          </Suspense>
        </ErrorBoundary>

        {/* Category tiles */}
        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Suspense
            fallback={
              <div class="flex gap-2.5">
                <For each={[0, 1, 2]}>
                  {() => <Skeleton height={64} radius="var(--radius-card)" class="flex-1" />}
                </For>
              </div>
            }
          >
            <Show when={(byCategory() ?? []).length > 0}>
              <div class="-mx-[18px] flex gap-2.5 overflow-x-auto px-[18px] pb-1">
                <For each={byCategory()}>
                  {(c) => (
                    <Card class="flex min-w-[120px] shrink-0 flex-col gap-2">
                      <IconTile icon={categoryIcon(c.category)} />
                      <span class="text-ink-soft text-[12px] font-bold">
                        {categoryLabel(c.category)}
                      </span>
                      <span class="num text-ink text-[15px] font-bold">{formatBHD(c.total)}</span>
                    </Card>
                  )}
                </For>
              </div>
            </Show>
          </Suspense>
        </ErrorBoundary>

        {/* Log CTA — القايد only (logging a spending row is admin-only at the DB) */}
        <Show when={auth.isAdmin()}>
          <Button variant="primary" fullWidth leadingIcon={Plus} onClick={() => setLogOpen(true)}>
            سجّل مصروف
          </Button>
        </Show>

        {/* Transactions log */}
        <section class="flex flex-col gap-2.5" aria-label="سجل المصاريف">
          <h2 class="text-ink-soft text-[12px] font-bold">المصاريف</h2>
          <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
            <Suspense
              fallback={
                <div class="flex flex-col gap-2.5">
                  <For each={[0, 1, 2, 3]}>
                    {() => <Skeleton height={62} radius="var(--radius-card)" />}
                  </For>
                </div>
              }
            >
              <Show
                when={(spending() ?? []).length > 0}
                fallback={
                  <EmptyState
                    icon={Receipt}
                    title="ما فيه مصاريف هالشهر"
                    description="أول ما تصرفون على شي، قيّدوه هني عشان الكل يدري 🤝"
                  />
                }
              >
                <div class="flex flex-col gap-2.5">
                  <For each={spending()}>
                    {(row) => (
                      <ListRow
                        leading={<IconTile icon={categoryIcon(row.category)} />}
                        title={row.title}
                        subtitle={
                          <>
                            <Show when={row.payer}>{(p) => <>{p().display_name} · </>}</Show>
                            {formatDate(new Date(row.spent_on))}
                          </>
                        }
                        trailing={
                          <span class="num text-maroon text-[14px] font-bold">
                            {formatBHD(row.amount)}
                          </span>
                        }
                      />
                    )}
                  </For>
                </div>
              </Show>
            </Suspense>
          </ErrorBoundary>
        </section>
      </div>
    );
  }

  // --- مخطط tab body ---
  function PlannedTab() {
    return (
      <section class="flex flex-col gap-2.5" aria-label="المخطط له">
        <ErrorBoundary fallback={(_err, reset) => <SectionError reset={reset} />}>
          <Suspense
            fallback={
              <div class="flex flex-col gap-2.5">
                <For each={[0, 1, 2]}>
                  {() => <Skeleton height={62} radius="var(--radius-card)" />}
                </For>
              </div>
            }
          >
            <Show
              when={(planned() ?? []).length > 0}
              fallback={
                <EmptyState
                  icon={Inbox}
                  title="ما فيه مخطط شراء"
                  description="أول ما يتوافق على طلب، بيطلع هني عشان نشتريه."
                />
              }
            >
              <div class="flex flex-col gap-2.5">
                <For each={planned()}>
                  {(item) => (
                    <ListRow
                      leading={<IconTile icon={Receipt} />}
                      title={item.title}
                      subtitle={<span class="num">{formatBHD(item.est_cost)}</span>}
                      trailing={
                        <Show
                          when={item.status === 'planned'}
                          fallback={<Badge variant="success">تم الشراء</Badge>}
                        >
                          {/* "اشتريته" logs a spending row → القايد only. */}
                          <Show when={auth.isAdmin()}>
                            <Button variant="primary" onClick={() => setPurchaseTarget(item)}>
                              اشتريته
                            </Button>
                          </Show>
                        </Show>
                      }
                    />
                  )}
                </For>
              </div>
            </Show>
          </Suspense>
        </ErrorBoundary>
      </section>
    );
  }
}
