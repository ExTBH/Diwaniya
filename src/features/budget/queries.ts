import { supabase } from '~/lib/supabase/client';
import {
  budgetSummarySchema,
  categorySpendSchema,
  monthlySpendSchema,
  type BudgetSummary,
  type CategorySpend,
  type MonthlySpend,
} from './schema';

/**
 * Budget analytics data access (الميزانية). These are derived views over the
 * `spending` table (and the `fund_months` target). We deliberately fetch the
 * relevant spending rows and reduce them in JS rather than lean on SQL
 * aggregates — it keeps the logic clear, testable, and easy to zero-fill.
 *
 * RLS is the security boundary: all members may read spending/fund_months, so
 * these reads succeed for any authenticated member and return nothing
 * otherwise. Every result is parsed through Zod before entering app state.
 *
 * Money stays a plain `number`; the UI formats it (Arabic-Indic, BHD) via
 * lib/format. The app is single-timezone (Bahrain), so local `new Date()` math
 * is consistent; month keys are normalized to 'YYYY-MM-01' strings.
 */

/** The only month-spend row a `spending` query needs for analytics. */
type SpendRow = { amount: number; category: string; spent_on: string };

const ARABIC_MONTH = new Intl.DateTimeFormat('ar-BH', { month: 'short' });

/** Normalize a Date to its month's first-day key, 'YYYY-MM-01'. */
function monthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

/** Parse a 'YYYY-MM-01' (or any 'YYYY-MM-DD') key into a local Date at midnight. */
function monthStart(month: string): Date {
  const parts = month.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  return new Date(y, m - 1, 1);
}

/** Short Arabic month label (e.g. يناير) for a 'YYYY-MM-01' key. */
function monthLabel(month: string): string {
  return ARABIC_MONTH.format(monthStart(month));
}

/** First day of the month that is `n` months after `from` (n may be negative). */
function addMonths(from: Date, n: number): Date {
  return new Date(from.getFullYear(), from.getMonth() + n, 1);
}

/** Fetch the bare spending fields on/after `fromKey`, optionally up to `beforeKey` (exclusive). */
async function fetchSpendRows(fromKey: string, beforeKey?: string): Promise<SpendRow[]> {
  let query = supabase
    .from('spending')
    .select('amount, category, spent_on')
    .gte('spent_on', fromKey);
  if (beforeKey) query = query.lt('spent_on', beforeKey);

  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

/**
 * Total spending per month for the last `monthsBack` months (including the
 * current month), oldest → newest.
 *
 * We build a continuous range of `monthsBack` month keys ending at the current
 * month, fetch every spending row on/after the first day of the oldest month,
 * bucket each row into its month key, then map the range to one entry per month
 * — zero-filling months with no spending — so a chart always gets a full,
 * gap-free series.
 */
export async function fetchMonthlyTotals(monthsBack = 6): Promise<MonthlySpend[]> {
  const thisMonth = monthStart(monthKey(new Date()));
  // Range of first-of-month keys, oldest → newest, length `monthsBack`.
  const months: string[] = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    months.push(monthKey(addMonths(thisMonth, -i)));
  }
  const fromKey = months[0] ?? monthKey(thisMonth);

  const rows = await fetchSpendRows(fromKey);

  // Bucket totals by month key.
  const totals = new Map<string, number>();
  for (const row of rows) {
    const key = monthKey(monthStart(row.spent_on));
    totals.set(key, (totals.get(key) ?? 0) + row.amount);
  }

  const series: MonthlySpend[] = months.map((month) => ({
    month,
    label: monthLabel(month),
    total: totals.get(month) ?? 0,
  }));

  return monthlySpendSchema.array().parse(series);
}

/** Reduce spending rows into category totals, sorted by total descending. */
function categoryTotals(rows: SpendRow[]): CategorySpend[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.amount);
  }
  return [...totals.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
}

/**
 * Derived budget summary for `month` ('YYYY-MM-01'): `spent` is the sum of
 * spending.amount in that month, `budget` is the fund target for that month
 * (0 when no fund_months row exists), `remaining` is budget − spent, and
 * `topCategories` is the top 4 categories by spend for the month.
 */
export async function fetchBudgetSummary(month: string): Promise<BudgetSummary> {
  const nextMonth = monthKey(addMonths(monthStart(month), 1));

  const [rows, targetRes] = await Promise.all([
    fetchSpendRows(month, nextMonth),
    supabase.from('fund_months').select('target').eq('month', month).maybeSingle(),
  ]);

  if (targetRes.error) throw targetRes.error;

  const spent = rows.reduce((sum, row) => sum + row.amount, 0);
  const budget = targetRes.data?.target ?? 0;
  const categories = categoryTotals(rows);

  return budgetSummarySchema.parse({
    month,
    spent,
    budget,
    remaining: budget - spent,
    topCategories: categories.slice(0, 4),
  });
}

/** All category totals for `month` ('YYYY-MM-01'), sorted by total descending. */
export async function fetchCategoryBreakdown(month: string): Promise<CategorySpend[]> {
  const nextMonth = monthKey(addMonths(monthStart(month), 1));
  const rows = await fetchSpendRows(month, nextMonth);

  return categorySpendSchema.array().parse(categoryTotals(rows));
}
