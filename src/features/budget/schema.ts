import { z } from 'zod';

/**
 * Budget analytics schemas (الميزانية). These are *derived* shapes — not 1:1
 * mirrors of a DB table — assembled in queries.ts by reducing `spending` rows
 * (and the fund target) in JS. Every analytics result still crosses the app
 * boundary, so it is parsed through these schemas before entering app state.
 * All money stays a plain `number`; formatting (Arabic-Indic, BHD) happens in
 * the UI via lib/format.
 */

/**
 * One month's total spend, for the monthly-trend chart. `month` is a normalized
 * 'YYYY-MM-01' key; `label` is a short Arabic month name (e.g. يناير) for the
 * bar axis; `total` is the summed spending.amount for that month.
 */
export const monthlySpendSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}-01$/),
  label: z.string(),
  total: z.number(),
});

export type MonthlySpend = z.infer<typeof monthlySpendSchema>;

/** Total spend within a single spending category for some month. */
export const categorySpendSchema = z.object({
  category: z.string(),
  total: z.number(),
});

export type CategorySpend = z.infer<typeof categorySpendSchema>;

/**
 * Derived budget summary for a given month: how much was spent, the month's
 * fund target as the budget, the remaining headroom (budget − spent, may be
 * negative when overspent), and the top spending categories for that month.
 */
export const budgetSummarySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}-01$/),
  spent: z.number(),
  budget: z.number(),
  remaining: z.number(),
  topCategories: z.array(categorySpendSchema),
});

export type BudgetSummary = z.infer<typeof budgetSummarySchema>;
