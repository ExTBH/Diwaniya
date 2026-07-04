import { z } from 'zod';

/**
 * Spending categories (مصروف). The DB column is free `text` (default 'other'),
 * but the app drives logging from a fixed, known set with Arabic labels and a
 * Lucide icon per category (icons match design-system iconography.map). Incoming
 * rows are parsed leniently as `z.string()` — only the *input* is enum-checked,
 * so a row with an unknown category never fails to load.
 */
export const SPENDING_CATEGORIES = ['food', 'coffee', 'games', 'movies', 'other'] as const;

export type SpendingCategory = (typeof SPENDING_CATEGORIES)[number];

/** Arabic labels (Bahraini) for each known category. */
export const SPENDING_CATEGORY_LABELS: Record<SpendingCategory, string> = {
  food: 'أكل',
  coffee: 'كافيهات',
  games: 'ألعاب',
  movies: 'أفلام',
  other: 'غير ذلك',
};

/** Lucide icon name per category (line/outline, currentColor — design-system iconography.map). */
export const SPENDING_CATEGORY_ICONS: Record<SpendingCategory, string> = {
  food: 'utensils',
  coffee: 'coffee',
  games: 'gamepad-2',
  movies: 'film',
  other: 'wallet',
};

/** Enum of the known categories — used only for *input* validation. */
export const spendingCategorySchema = z.enum(SPENDING_CATEGORIES);

/**
 * Runtime mirror of public.spending — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). `category` is `z.string()` (DB allows any
 * text) so unknown categories still parse. Parse Supabase rows through this
 * before they enter app state; the client is untrusted of its own network/cache.
 */
export const spendingSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  amount: z.number(),
  category: z.string(),
  payer_id: z.uuid().nullable(),
  spent_on: z.string(),
  note: z.string().nullable(),
  created_by: z.uuid(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Spending = z.infer<typeof spendingSchema>;

/**
 * Client input for logging an expense. Omits server-managed columns:
 * `id`/`created_at`/`updated_at` and `created_by` (the RLS-bound default is
 * `auth.uid()`, never trusted from the client). `category` is enum-checked here
 * even though the column is free text — the UI only ever logs known categories.
 */
export const spendingInsertSchema = z.object({
  title: z.string().trim().min(1).max(120),
  amount: z.number().nonnegative(),
  category: spendingCategorySchema,
  spent_on: z.string(),
  payer_id: z.uuid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export type SpendingInsert = z.infer<typeof spendingInsertSchema>;

/**
 * The payer sub-shape embedded via the spending_payer_id_fkey relationship
 * (spending.payer_id → profiles.id), aliased as `payer`. `payer_id` is nullable,
 * so the embedded profile may be null.
 */
const spendingPayerSchema = z
  .object({
    display_name: z.string(),
    avatar_url: z.string().nullable(),
  })
  .nullable();

/**
 * Joined view for the spending log: a spending row plus its (optional) payer's
 * display fields. The Supabase embed nests the profile under the `payer` alias —
 * see the `.select(...)` string in queries.ts.
 */
export const spendingRowSchema = spendingSchema.extend({
  payer: spendingPayerSchema,
});

export type SpendingRow = z.infer<typeof spendingRowSchema>;

/** Per-category spend total for a month (computed client-side, then parsed). */
export const spendingCategoryTotalSchema = z.object({
  category: z.string(),
  total: z.number(),
});

export type SpendingCategoryTotal = z.infer<typeof spendingCategoryTotalSchema>;

/** Planned-spending lifecycle: a planned item is either still planned or purchased. */
export const plannedStatusSchema = z.enum(['planned', 'purchased']);

export type PlannedStatus = z.infer<typeof plannedStatusSchema>;

/**
 * Runtime mirror of public.planned_spending — kept 1:1 with the migration and
 * the generated DB types. `status` is constrained to the known lifecycle values
 * (DB stores text but the trigger only ever allows planned → purchased).
 */
export const plannedSpendingSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  est_cost: z.number(),
  source_request_id: z.uuid().nullable(),
  status: plannedStatusSchema,
  purchased_spending_id: z.uuid().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type PlannedSpending = z.infer<typeof plannedSpendingSchema>;
