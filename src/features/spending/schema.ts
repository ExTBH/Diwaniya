import { z } from 'zod';
import { parseDateOnly } from '~/lib/format';

/**
 * Spending categories (مصروف). The DB column is free `text` (default 'other'),
 * but the app drives logging from a fixed, known set with Arabic labels and a
 * Lucide icon per category (icons match design-system iconography.map). Incoming
 * rows are parsed leniently as `z.string()` — only the *input* is enum-checked,
 * so a row with an unknown category never fails to load.
 */
export const SPENDING_CATEGORIES = [
  'food',
  'coffee',
  'games',
  'movies',
  'electricity',
  'other',
] as const;

export type SpendingCategory = (typeof SPENDING_CATEGORIES)[number];

/** Arabic labels (Bahraini) for each known category. */
export const SPENDING_CATEGORY_LABELS: Record<SpendingCategory, string> = {
  food: 'أكل',
  coffee: 'كافيهات',
  games: 'ألعاب',
  movies: 'أفلام',
  electricity: 'كهرباء',
  other: 'غير ذلك',
};

/** Lucide icon name per category (line/outline, currentColor — design-system iconography.map). */
export const SPENDING_CATEGORY_ICONS: Record<SpendingCategory, string> = {
  food: 'utensils',
  coffee: 'coffee',
  games: 'gamepad-2',
  movies: 'film',
  electricity: 'zap',
  other: 'wallet',
};

/** Enum of the known categories — used only for *input* validation. */
export const spendingCategorySchema = z.enum(SPENDING_CATEGORIES);

/**
 * Where a صرف's money came from (spending.paid_from, DB CHECK). `fund` is the
 * column default — every row logged before this existed, every electricity bill
 * and every اشتريته purchase. `pocket` = the payer paid it himself, and the fund
 * may owe him for it.
 */
export const SPENDING_PAID_FROM = ['fund', 'pocket'] as const;

export const spendingPaidFromSchema = z.enum(SPENDING_PAID_FROM);

export type SpendingPaidFrom = z.infer<typeof spendingPaidFromSchema>;

/**
 * The life of an out-of-pocket صرف (spending.reimbursement, DB CHECK): it starts
 * `owed` and ends `repaid` (the fund paid him back — money leaves the fund then)
 * or `gift` (he let it go — never touches the fund). Null on every fund row.
 */
export const SPENDING_REIMBURSEMENTS = ['owed', 'repaid', 'gift'] as const;

export const spendingReimbursementSchema = z.enum(SPENDING_REIMBURSEMENTS);

export type SpendingReimbursement = z.infer<typeof spendingReimbursementSchema>;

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
  /** Where the money came from — `fund` (the default) or the payer's own `pocket`. */
  paid_from: spendingPaidFromSchema,
  /**
   * What became of a pocket expense: `owed` → `repaid` | `gift`. Always null for a
   * fund row (DB CHECK spending_paid_from_consistent). Server-set only — derived at
   * insert, then written solely by `settle_out_of_pocket()`; no client grant.
   */
  reimbursement: spendingReimbursementSchema.nullable(),
  /** When a pocket row left `owed` (for `repaid`: when the money left the fund). */
  settled_at: z.string().nullable(),
  /** Who settled it — القايد, or the payer himself for a gift. */
  settled_by: z.uuid().nullable(),
});

export type Spending = z.infer<typeof spendingSchema>;

/**
 * Client input for logging an expense. Omits server-managed columns:
 * `id`/`created_at`/`updated_at` and `created_by` (the RLS-bound default is
 * `auth.uid()`, never trusted from the client). `category` is enum-checked here
 * even though the column is free text — the UI only ever logs known categories.
 */
const spendingInsertBaseSchema = z.object({
  title: z.string().trim().min(1).max(120),
  amount: z.number().nonnegative(),
  category: spendingCategorySchema,
  spent_on: z.string(),
  payer_id: z.uuid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  /**
   * Omitted = `fund` (the column default). `reimbursement` / `settled_*` are
   * deliberately ABSENT: a pocket row always starts `owed` (the
   * spending_derive_reimbursement trigger), and the DB grants refuse the columns.
   */
  paid_from: spendingPaidFromSchema.optional(),
});

/**
 * The same rule as the DB CHECK spending_paid_from_consistent, surfaced as a form
 * error instead of a constraint name: out of pocket needs WHO paid — that is who
 * the fund owes.
 */
export const spendingInsertSchema = spendingInsertBaseSchema.superRefine((value, ctx) => {
  if (value.paid_from === 'pocket' && !value.payer_id) {
    ctx.addIssue({
      code: 'custom',
      path: ['payer_id'],
      message: 'مَن دفع من جيبه؟ اختار الشخص',
    });
  }
});

export type SpendingInsert = z.infer<typeof spendingInsertSchema>;

/**
 * القايد editing an expense: every insert field optional. Not refined — whether
 * a pocket row still has its payer depends on the stored row, and the DB (CHECK
 * + enforce_spending_update) decides that; it also refuses editing the amount,
 * payer or source of a row the fund already paid back.
 */
export const spendingUpdateSchema = spendingInsertBaseSchema.partial();

export type SpendingUpdate = z.infer<typeof spendingUpdateSchema>;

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
  /**
   * The electricity reading that owns this row, via the reverse embed of
   * electricity_readings.spending_id (0 or 1 element). Non-empty = an electricity
   * bill: its amount belongs to the meter and it is always paid from the fund
   * (enforce_spending_update), so it is edited on /electricity, never here.
   * Optional — only the spending log selects it.
   */
  meter: z.array(z.object({ id: z.uuid() })).optional(),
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
  /**
   * When this is owed. NULLABLE on purpose — a طلب-promoted item genuinely has no
   * due date, and null means «متى ما صار», not «مستحقة اليوم».
   */
  due_date: z.string().nullable(),
  /** Free text like `spending.category`; seeds the category at اشتريته. */
  category: z.string(),
  source_request_id: z.uuid().nullable(),
  /** The recurring definition that generated this occurrence, if any. */
  source_recurring_id: z.uuid().nullable(),
  status: plannedStatusSchema,
  purchased_spending_id: z.uuid().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type PlannedSpending = z.infer<typeof plannedSpendingSchema>;

/**
 * Client input for adding a planned item by hand (القايد only via RLS). Omits every
 * server-managed column, and `source_recurring_id` in particular is absent from the
 * DB grant entirely — only the security-definer generator writes lineage.
 */
export const plannedSpendingInsertSchema = z.object({
  title: z.string().trim().min(1).max(120),
  est_cost: z.number().nonnegative(),
  category: spendingCategorySchema,
  due_date: z.string().nullable().optional(),
});

export type PlannedSpendingInsert = z.infer<typeof plannedSpendingInsertSchema>;

/**
 * A planned item's urgency, DERIVED from `due_date` rather than stored. `status`
 * deliberately has no 'overdue' value: a stored third state needs a cron to
 * maintain it and is wrong between midnight and whenever that cron runs.
 */
export type PlannedUrgency = 'overdue' | 'due' | 'later' | 'undated';

/**
 * Classify a planned item against a local calendar day. `soonDays` is how far ahead
 * counts as «مستحق» — the same three days the server defaults `lead_days` to.
 */
export function plannedUrgency(
  item: Pick<PlannedSpending, 'due_date'>,
  today: string,
  soonDays = 3,
): PlannedUrgency {
  if (!item.due_date) return 'undated';
  if (item.due_date < today) return 'overdue';

  const limit = new Date(parseDateOnly(today));
  limit.setDate(limit.getDate() + soonDays);
  return parseDateOnly(item.due_date) <= limit ? 'due' : 'later';
}

/** How often a recurring bill comes back. Mirrors the DB CHECK. */
export const recurringFrequencySchema = z.enum(['monthly', 'yearly']);

export type RecurringFrequency = z.infer<typeof recurringFrequencySchema>;

/**
 * Runtime mirror of public.recurring_spending — kept 1:1 with the migration and the
 * generated DB types. This is the DEFINITION; the occurrences it produces are
 * planned_spending rows, created server-side by generate_planned_spending().
 */
export const recurringSpendingSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  amount: z.number(),
  category: z.string(),
  frequency: recurringFrequencySchema,
  monthday: z.number().int().min(1).max(31),
  month_of_year: z.number().int().min(1).max(12).nullable(),
  lead_days: z.number().int().min(0).max(31),
  starts_on: z.string(),
  ends_on: z.string().nullable(),
  active: z.boolean(),
  created_by: z.uuid(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type RecurringSpending = z.infer<typeof recurringSpendingSchema>;

const recurringInsertBaseSchema = z.object({
  title: z.string().trim().min(1).max(120),
  amount: z.number().nonnegative(),
  category: spendingCategorySchema,
  frequency: recurringFrequencySchema,
  monthday: z.number().int().min(1).max(31),
  month_of_year: z.number().int().min(1).max(12).nullable().optional(),
  lead_days: z.number().int().min(0).max(31).optional(),
  starts_on: z.string().optional(),
  ends_on: z.string().nullable().optional(),
  active: z.boolean().optional(),
});

/**
 * Insert schema carrying the same cross-field rules as the DB CHECKs: a yearly bill
 * needs its month, a monthly one must not carry one. Validating both sides means a
 * mistake surfaces as an Arabic form error rather than a Postgres constraint name.
 */
export const recurringSpendingInsertSchema = recurringInsertBaseSchema.superRefine((value, ctx) => {
  if (
    value.frequency === 'yearly' &&
    (value.month_of_year === null || value.month_of_year === undefined)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['month_of_year'],
      message: 'A yearly bill needs the month it falls in (1–12).',
    });
  }
  if (value.frequency === 'monthly' && value.month_of_year != null) {
    ctx.addIssue({
      code: 'custom',
      path: ['month_of_year'],
      message: 'A monthly bill must not carry a month_of_year.',
    });
  }
});

export type RecurringSpendingInsert = z.infer<typeof recurringSpendingInsertSchema>;

/** Same shape, all optional — for القايد editing a definition. */
export const recurringSpendingUpdateSchema = recurringInsertBaseSchema.partial();

export type RecurringSpendingUpdate = z.infer<typeof recurringSpendingUpdateSchema>;
