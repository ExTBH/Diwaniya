/**
 * Spending (المصروفات) — design-system FEATURES §3.
 *
 * A صرف / مخطط segmented toggle switches the body between:
 *   • صرف (actual) — this month's total, per-category tiles, and the transactions
 *     log (newest first). A "سجّل مصروف" CTA opens the LogSpendingSheet; القايد
 *     taps a row to edit it in the same sheet (an electricity bill goes to
 *     /electricity instead — the meter owns its amount). An out-of-pocket row says whose
 *     pocket and carries its reimbursement badge (على الصندوق / ترجّعت / هدية).
 *   • مخطط (planned) — the plan, grouped مستحق / المخطط / تم شراؤه. Each open item
 *     gets an "اشتريته" button that opens the MarkPurchasedSheet (planned →
 *     purchased). القايد can add an item directly (PlannedItemSheet) or define a
 *     bill that comes back every month (RecurringSheet) — before those, an item
 *     could ONLY appear as a side effect of a طلب being approved.
 *
 * A planned item's urgency is DERIVED from `due_date` against today, never stored:
 * `status` is planned|purchased and nothing else, because an 'overdue' state would
 * need a cron to maintain it and would be wrong between midnight and whenever that
 * cron ran.
 *
 * Each list is a createListResource with its own `<Section>` skeleton + retry.
 * Mutations (log / mark-purchased / add a plan) refresh the affected lists IN
 * PLACE — the version signal they key off used to be each resource's SOURCE, so
 * logging one expense sent the total, the category tiles and the whole log back
 * to skeletons, exactly like a page reload. A month STEP still shows skeletons
 * (via `stale()`), because holding last month's numbers under this month's
 * heading would be a lie. The صرف tab opens on the current calendar month and
 * can be stepped backwards (spending is filtered on `spent_on`); amounts/dates
 * always route through lib/format.
 */
import { createFileRoute, useNavigate } from '@tanstack/solid-router';
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Plus,
  Receipt,
  RefreshCw,
} from 'lucide-solid';
import { For, Show, createEffect, createMemo, createSignal, on } from 'solid-js';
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
import { PlannedItemSheet } from '~/features/spending/components/PlannedItemSheet';
import { RecurringSheet } from '~/features/spending/components/RecurringSheet';
import { categoryIcon } from '~/features/spending/components/categoryIcon';
import {
  fetchPlannedSpending,
  fetchSpending,
  fetchSpendingByCategory,
} from '~/features/spending/queries';
import {
  SPENDING_CATEGORY_LABELS,
  plannedUrgency,
  type PlannedSpending,
  type SpendingReimbursement,
  type SpendingRow,
} from '~/features/spending/schema';
import { logSpendingSheet } from '~/features/spending/logSheet.store';
import { useAuth } from '~/lib/auth';
import { toast } from '~/lib/toast';
import { createListResource } from '~/lib/data';
import {
  formatBHD,
  formatDate,
  formatDayMonth,
  formatMonthYear,
  parseDateOnly,
  todayDateOnly,
} from '~/lib/format';

export const Route = createFileRoute('/_app/spending')({
  component: SpendingScreen,
});

type Tab = 'actual' | 'planned';

/** What became of an out-of-pocket صرف, as a Badge (existing variants only). */
const REIMBURSEMENT_BADGE: Record<
  SpendingReimbursement,
  { label: string; variant: 'warning' | 'success' | 'neutral' }
> = {
  owed: { label: 'على الصندوق', variant: 'warning' },
  repaid: { label: 'ترجّعت له', variant: 'success' },
  gift: { label: 'هدية منه', variant: 'neutral' },
};

/** A row an electricity reading owns (the reverse embed came back non-empty). */
function isMeterBill(row: SpendingRow): boolean {
  return (row.meter?.length ?? 0) > 0;
}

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

/** The صرف / مخطط row skeleton — also the placeholder while another month loads. */
function RowsSkeleton(props: { count: number }) {
  return (
    <div class="flex flex-col gap-2.5">
      <For each={Array.from({ length: props.count }, (_, i) => i)}>
        {() => <Skeleton height={62} radius="var(--radius-card)" />}
      </For>
    </div>
  );
}

/** The category-tile strip skeleton. */
function CategoryTilesSkeleton() {
  return (
    <div class="flex gap-2.5">
      <For each={[0, 1, 2]}>
        {() => <Skeleton height={64} radius="var(--radius-card)" class="flex-1" />}
      </For>
    </div>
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

  // --- صرف lists --- keyed on the month ONLY; see the refresh effect below.
  const spending = createListResource(month, (m: string) => fetchSpending({ month: m }));
  const byCategory = createListResource(month, (m: string) => fetchSpendingByCategory(m), {
    key: 'category',
  });

  // --- مخطط list ---
  const planned = createListResource(fetchPlannedSpending);

  /**
   * A logged expense — from this screen's sheet OR the global FAB in the shell —
   * bumps the shared version, and every spending list refreshes in place. This
   * is the whole reason the version is no longer part of the resource SOURCE: a
   * source change leaves the resource unresolved, which re-suspends every
   * section that reads it. Same data, without the page-reload impression.
   */
  createEffect(
    on(
      () => logSpendingSheet.version(),
      () => {
        void spending.refresh();
        void byCategory.refresh();
        void planned.refresh();
      },
      { defer: true },
    ),
  );

  // Month total = sum of the month's rows (computed from the already-fetched list).
  const monthTotal = createMemo(() => spending.rows().reduce((sum, row) => sum + row.amount, 0));

  // --- sheets ---
  const [logOpen, setLogOpen] = createSignal(false);
  const [editTarget, setEditTarget] = createSignal<SpendingRow | null>(null);
  const navigate = useNavigate();

  // An electricity bill is the meter's: its amount is recomputed from the reading
  // and it is always paid from the fund, so it is not edited here — القايد goes
  // to the meter screen instead, told why in one line.
  const openRow = (row: SpendingRow): void => {
    if (isMeterBill(row)) {
      toast.show('فاتورة الكهرباء تتعدّل من قراءة الميتر');
      void navigate({ to: '/electricity' });
      return;
    }
    setEditTarget(row);
  };
  const [purchaseTarget, setPurchaseTarget] = createSignal<PlannedSpending | null>(null);
  const [addPlannedOpen, setAddPlannedOpen] = createSignal(false);
  const [recurringOpen, setRecurringOpen] = createSignal(false);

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

      {/* The same sheet, editing a logged row — القايد only (row tap). */}
      <LogSpendingSheet
        open={editTarget() !== null}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
        editing={editTarget()}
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

      {/* Add a planned item / define a recurring bill — القايد only. */}
      <PlannedItemSheet
        open={addPlannedOpen()}
        onOpenChange={setAddPlannedOpen}
        onCreated={() => void handlePurchased()}
      />

      {/* Manage the recurring definitions — القايد only. */}
      <RecurringSheet
        open={recurringOpen()}
        onOpenChange={setRecurringOpen}
        onChanged={() => void handlePurchased()}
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
        <spending.Section
          skeleton={<SkeletonCard lines={1} />}
          error={(retry) => <SectionError retry={retry} />}
        >
          {/* A month step re-shows the skeleton — the held rows are the OTHER
              month's, and a total under the wrong heading is worse than a wait. */}
          <Show when={!spending.stale()} fallback={<SkeletonCard lines={1} />}>
            <Card class="flex items-center justify-between">
              <span class="text-ink-soft text-[12px] font-bold">
                {atCurrentMonth() ? 'صرفنا هالشهر' : 'صرفنا بالشهر هذا'}
              </span>
              <span class="num text-maroon text-[22px] font-bold">{formatBHD(monthTotal())}</span>
            </Card>
          </Show>
        </spending.Section>

        {/* Category tiles */}
        <byCategory.Section
          skeleton={<CategoryTilesSkeleton />}
          error={(retry) => <SectionError retry={retry} />}
        >
          {/* Stepping to another month shows the skeleton again; a refresh of
              the SAME month leaves the tiles in place. */}
          <Show when={!byCategory.stale()} fallback={<CategoryTilesSkeleton />}>
            <Show when={byCategory.rows().length > 0}>
              <div class="-mx-[18px] flex gap-2.5 overflow-x-auto px-[18px] pb-1">
                <For each={byCategory.rows()}>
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
          </Show>
        </byCategory.Section>

        {/* Log CTA — القايد only (logging a spending row is admin-only at the DB) */}
        <Show when={auth.isAdmin()}>
          <Button variant="primary" fullWidth leadingIcon={Plus} onClick={() => setLogOpen(true)}>
            سجّل مصروف
          </Button>
        </Show>

        {/* Transactions log */}
        <section class="flex flex-col gap-2.5" aria-label="سجل المصاريف">
          <h2 class="text-ink-soft text-[12px] font-bold">المصاريف</h2>
          <spending.Section
            skeleton={<RowsSkeleton count={4} />}
            error={(retry) => <SectionError retry={retry} />}
          >
            <Show when={!spending.stale()} fallback={<RowsSkeleton count={4} />}>
              <Show
                when={spending.rows().length > 0}
                fallback={
                  <EmptyState
                    icon={Receipt}
                    title="ما فيه مصاريف هالشهر"
                    description="أول ما تصرفون على شي، قيّدوه هني عشان الكل يدري 🤝"
                  />
                }
              >
                <div class="flex flex-col gap-2.5">
                  <For each={spending.rows()}>
                    {(row) => (
                      <ListRow
                        leading={<IconTile icon={categoryIcon(row.category)} />}
                        title={row.title}
                        onClick={auth.isAdmin() ? () => openRow(row) : undefined}
                        ariaLabel={
                          auth.isAdmin()
                            ? isMeterBill(row)
                              ? `افتح الكهرباء — ${row.title}`
                              : `عدّل ${row.title}`
                            : undefined
                        }
                        subtitle={
                          <>
                            <Show when={row.payer}>
                              {(p) => (
                                <>
                                  {row.paid_from === 'pocket'
                                    ? `من جيب ${p().display_name}`
                                    : p().display_name}
                                  {' · '}
                                </>
                              )}
                            </Show>
                            {formatDate(new Date(row.spent_on))}
                          </>
                        }
                        trailing={
                          <span class="flex flex-col items-end gap-1">
                            <span class="num text-maroon text-[14px] font-bold">
                              {formatBHD(row.amount)}
                            </span>
                            <Show when={row.reimbursement}>
                              {(r) => (
                                <Badge variant={REIMBURSEMENT_BADGE[r()].variant}>
                                  {REIMBURSEMENT_BADGE[r()].label}
                                </Badge>
                              )}
                            </Show>
                          </span>
                        }
                      />
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </spending.Section>
        </section>
      </div>
    );
  }

  // --- مخطط tab body ---
  function PlannedTab() {
    const today = todayDateOnly();

    /**
     * Three groups, because a flat newest-first list is what made this screen
     * useless for anything with a date. Urgency is DERIVED from due_date (there is
     * no overdue status server-side), and the query already returns dated items
     * soonest-first, so each group keeps its order for free.
     */
    const groups = createMemo(() => {
      const items = planned.rows();
      const open = items.filter((item) => item.status === 'planned');
      const due = open.filter((item) => {
        const urgency = plannedUrgency(item, today);
        return urgency === 'overdue' || urgency === 'due';
      });
      const rest = open.filter((item) => !due.includes(item));
      return { due, rest, purchased: items.filter((item) => item.status === 'purchased') };
    });

    const isEmpty = createMemo(() => planned.rows().length === 0);

    return (
      <section class="flex flex-col gap-[18px]" aria-label="المخطط له">
        {/* القايد's controls: add a plan, and manage what recurs. */}
        <Show when={auth.isAdmin()}>
          <div class="flex gap-2">
            <Button
              variant="primary"
              class="flex-1"
              leadingIcon={CalendarPlus}
              onClick={() => setAddPlannedOpen(true)}
            >
              ضيف مخطط
            </Button>
            <Button
              variant="secondary"
              leadingIcon={RefreshCw}
              onClick={() => setRecurringOpen(true)}
            >
              المتكررة
            </Button>
          </div>
        </Show>

        <planned.Section
          skeleton={<RowsSkeleton count={3} />}
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show
            when={!isEmpty()}
            fallback={
              <EmptyState
                icon={Inbox}
                title="ما فيه مخطط شراء"
                description="أول ما يتوافق على طلب بيطلع هني — وتقدر تضيف شي بنفسك بعد."
              />
            }
          >
            <div class="flex flex-col gap-[18px]">
              <PlannedGroup title="مستحق" items={groups().due} />
              <PlannedGroup title="المخطط" items={groups().rest} />
              <PlannedGroup title="تم شراؤه" items={groups().purchased} />
            </div>
          </Show>
        </planned.Section>
      </section>
    );
  }

  /** One titled group of planned rows; renders nothing when it has no items. */
  function PlannedGroup(props: { title: string; items: readonly PlannedSpending[] }) {
    return (
      <Show when={props.items.length > 0}>
        <div class="flex flex-col gap-2.5">
          <h2 class="text-ink-soft text-[12px] font-bold">{props.title}</h2>
          <For each={props.items}>{(item) => <PlannedRow item={item} />}</For>
        </div>
      </Show>
    );
  }

  /**
   * One planned item. The subtitle carries the money AND the date, because a due
   * date the screen does not show is a due date that does not exist — the reminder
   * would be the only place it ever appeared.
   */
  function PlannedRow(props: { item: PlannedSpending }) {
    const today = todayDateOnly();
    const urgency = (): ReturnType<typeof plannedUrgency> => plannedUrgency(props.item, today);
    const overdue = (): boolean => urgency() === 'overdue';

    return (
      <ListRow
        leading={<IconTile icon={Receipt} />}
        title={props.item.title}
        subtitle={
          <span class={overdue() ? 'text-danger' : undefined}>
            <span class="num">{formatBHD(props.item.est_cost)}</span>
            <Show when={props.item.due_date}>
              {(due) => (
                <>
                  {overdue() ? ' · متأخرة من ' : ' · تستحق '}
                  <span class="num">{formatDayMonth(parseDateOnly(due()))}</span>
                </>
              )}
            </Show>
          </span>
        }
        trailing={
          <Show
            when={props.item.status === 'planned'}
            fallback={<Badge variant="success">تم الشراء</Badge>}
          >
            <span class="flex items-center gap-2">
              <Show when={overdue()}>
                <Badge variant="danger">متأخرة</Badge>
              </Show>
              {/* "اشتريته" logs a spending row → القايد only. */}
              <Show when={auth.isAdmin()}>
                <Button variant="primary" onClick={() => setPurchaseTarget(props.item)}>
                  اشتريته
                </Button>
              </Show>
            </span>
          </Show>
        }
      />
    );
  }
}
