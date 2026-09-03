/**
 * MonthlyBarChart — a hand-rolled, dependency-free 6-month spending bar chart
 * (design-system FEATURES §3 budget). No chart library: each month is a flex
 * column with a maroon→gold gradient bar whose height is proportional to that
 * month's total over the series max, the amount above it (Arabic-Indic, BHD),
 * and the short Arabic month label below.
 *
 * RTL: the chart lives inside a `dir="rtl"` document, so the flex row lays the
 * bars out right→left automatically. The series from `fetchMonthlyTotals` is
 * oldest→newest, which in RTL reads correctly: the oldest month sits on the
 * right and the current month on the inline-end (left). No manual reversal.
 *
 * Zero-data is handled: a max of 0 yields zero-height bars that still render as
 * a thin baseline sliver, so the axis (month labels) always shows all 6 months.
 */
import { For } from 'solid-js';
import type { MonthlySpend } from '../schema';
import { formatBHD } from '~/lib/format';

export interface MonthlyBarChartProps {
  /** Six months, oldest → newest, zero-filled (from fetchMonthlyTotals). */
  data: readonly MonthlySpend[];
}

// design-system: gradients — maroon base climbing into the gold fill, so bars
// read as part of the majlis identity on the light surface.
const BAR_GRADIENT = 'linear-gradient(180deg,#e8c79a 0%,#d99a3c 45%,#8a2733 100%)';

// Total usable bar height in px; the tallest bar fills this, the rest scale down.
const MAX_BAR_PX = 132;
// A thin sliver so a zero (or near-zero) month is still visibly a bar.
const MIN_BAR_PX = 4;

export function MonthlyBarChart(props: MonthlyBarChartProps) {
  const max = (): number => Math.max(0, ...props.data.map((m) => m.total));

  const barPx = (total: number): number => {
    const m = max();
    if (m <= 0) return MIN_BAR_PX;
    return Math.max(MIN_BAR_PX, Math.round((total / m) * MAX_BAR_PX));
  };

  return (
    <div
      class="flex items-end justify-between gap-2"
      role="img"
      aria-label="إجمالي المصروفات لآخر ٦ أشهر"
    >
      <For each={props.data}>
        {(month) => (
          <div class="flex min-w-0 flex-1 flex-col items-center gap-1.5">
            {/* amount on top — small, only when there's spend to show */}
            <span
              class="num text-ink-soft text-[9px] leading-none font-bold"
              classList={{ 'opacity-0': month.total <= 0 }}
            >
              {formatBHD(month.total)}
            </span>
            <span
              class="rounded-pill w-full max-w-[26px] transition-[height] duration-300"
              style={{ height: `${String(barPx(month.total))}px`, background: BAR_GRADIENT }}
              title={`${month.label}: ${formatBHD(month.total)}`}
            />
            <span class="text-ink-soft text-[11px] leading-none font-bold">{month.label}</span>
          </div>
        )}
      </For>
    </div>
  );
}
