/**
 * Budget (الميزانية) — design-system FEATURES §3.
 *
 * Three resource-backed sections, each with its own `<Section>` skeleton and
 * retry:
 *   1. This month's summary (RaisedCard hero) — spent vs budget, remaining
 *      (shown in a danger tone when overspent), and a spent/budget ProgressBar.
 *   2. A hand-rolled, dependency-free 6-month bar chart of total spend.
 *   3. The current month's category breakdown as ListRows with share bars.
 *
 * The month key is the current calendar month normalized to a 'YYYY-MM-01' key
 * (the convention the budget queries use) — computed directly rather than via an
 * open fund month, so the screen renders even when no fund month is open. All
 * amounts route through lib/format (Arabic-Indic, BHD 3-dp).
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Inbox, PieChart } from 'lucide-solid';
import { Show, createEffect, on } from 'solid-js';
import {
  Button,
  Card,
  EmptyState,
  ProgressBar,
  RaisedCard,
  SaduBand,
  Skeleton,
  SkeletonCard,
} from '~/components/ui';
import {
  fetchBudgetSummary,
  fetchCategoryBreakdown,
  fetchMonthlyTotals,
} from '~/features/budget/queries';
import { CategoryBreakdown } from '~/features/budget/components/CategoryBreakdown';
import { MonthlyBarChart } from '~/features/budget/components/MonthlyBarChart';
import { logSpendingSheet } from '~/features/spending/logSheet.store';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD } from '~/lib/format';

export const Route = createFileRoute('/_app/budget')({
  component: BudgetScreen,
});

// design-system: colors.danger.text — overspent / negative-remaining tone.
const DANGER_TEXT = '#a8331f';

/** The current calendar month as a normalized 'YYYY-MM-01' key. */
function currentMonthKey(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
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

function BudgetScreen() {
  const month = currentMonthKey();

  const summary = createRecordResource(() => fetchBudgetSummary(month), { key: 'month' });
  const monthly = createListResource(() => fetchMonthlyTotals(6), { key: 'month' });
  const categories = createListResource(() => fetchCategoryBreakdown(month), {
    key: 'category',
  });

  /**
   * An expense logged elsewhere (the global FAB, the electricity reading) bumps
   * the shared version; these analytics REFRESH off it. The version used to be
   * part of each resource's source, which meant a log while this screen was open
   * re-suspended all three sections — the hero, the chart and the breakdown all
   * flashed back to skeletons for a number that moved by a few fils.
   */
  createEffect(
    on(
      () => logSpendingSheet.version(),
      () => {
        void summary.refresh();
        void monthly.refresh();
        void categories.refresh();
      },
      { defer: true },
    ),
  );

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الميزانية</h1>

        {/* 1 — This month summary (hero) */}
        <summary.Section
          skeleton={<Skeleton height={150} radius="var(--radius-raised)" />}
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show when={summary.value()}>
            {(s) => (
              <RaisedCard>
                <div class="flex flex-col gap-3.5">
                  <div class="flex items-baseline justify-between gap-3">
                    <span class="text-on-maroon/75 text-[12px] font-bold">صرفنا هالشهر</span>
                    <span class="num text-[26px] leading-none font-bold">
                      {formatBHD(s().spent)}
                    </span>
                  </div>

                  <ProgressBar
                    value={s().spent}
                    max={s().budget}
                    onMaroon
                    label="نسبة الصرف من الميزانية"
                  />

                  <div class="flex items-center justify-between gap-3 text-[12px] font-bold">
                    <span class="text-on-maroon/75">
                      الميزانية <span class="num">{formatBHD(s().budget)}</span>
                    </span>
                    <Show
                      when={s().remaining >= 0}
                      fallback={
                        <span class="num" style={{ color: DANGER_TEXT }}>
                          تجاوزنا {formatBHD(Math.abs(s().remaining))}
                        </span>
                      }
                    >
                      <span class="text-gold-soft">
                        باقي <span class="num">{formatBHD(s().remaining)}</span>
                      </span>
                    </Show>
                  </div>
                </div>
              </RaisedCard>
            )}
          </Show>
        </summary.Section>

        {/* 2 — 6-month bar chart */}
        <section class="flex flex-col gap-2.5" aria-label="مصروفات آخر ٦ أشهر">
          <h2 class="text-ink-soft text-[12px] font-bold">آخر ٦ أشهر</h2>
          <monthly.Section
            skeleton={<Skeleton height={172} radius="var(--radius-card)" />}
            error={(retry) => <SectionError retry={retry} />}
          >
            <Show when={monthly.rows().length > 0}>
              <Card>
                <MonthlyBarChart data={monthly.rows()} />
              </Card>
            </Show>
          </monthly.Section>
        </section>

        {/* 3 — Category breakdown */}
        <section class="flex flex-col gap-2.5" aria-label="المصروفات حسب الفئة">
          <h2 class="text-ink-soft text-[12px] font-bold">حسب الفئة</h2>
          <categories.Section
            skeleton={
              <Card>
                <SkeletonCard lines={3} />
              </Card>
            }
            error={(retry) => <SectionError retry={retry} />}
          >
            <Show
              when={categories.rows().length > 0}
              fallback={
                <EmptyState
                  icon={PieChart}
                  title="ما فيه مصاريف هالشهر"
                  description="أول ما تصرفون على شي، بيبيّن هني توزيع المصاريف على الفئات 📊"
                />
              }
            >
              <Card>
                <CategoryBreakdown data={categories.rows()} />
              </Card>
            </Show>
          </categories.Section>
        </section>
      </main>
    </>
  );
}
