import { z } from 'zod';
import { todayInBahrain } from '~/lib/format';

/**
 * كم في الصندوق — runtime mirrors of the fund-balance migration
 * (supabase/migrations/20260929123911_fund_balance.sql): the `fund_adjustments`
 * table, the `fund_movements` view, and what the `fund_balance()` /
 * `settle_out_of_pocket()` RPCs return. Kept 1:1 with the SQL and with
 * types.gen.ts; parse everything through these before it enters app state.
 *
 * The balance is DERIVED server-side on every read, never stored — so nothing
 * here computes it. The client shows what `fund_balance()` says.
 */

/** numeric(10,3) upper bound (fund_adjustments.amount). */
const MAX_AMOUNT = 9_999_999.999;

/** A calendar day as Postgres `date` serialises it. */
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ---------------------------------------------------------------------------
// fund_balance()
// ---------------------------------------------------------------------------

/**
 * What `fund_balance()` RETURNS — jsonb, typed only as `Json` by supabase-js, so
 * Zod gives it its shape. Kept 1:1 with the function's `jsonb_build_object`.
 *
 * - `balance` = `total_in − total_out`. MAY BE NEGATIVE (render in the danger tone).
 * - `owed_to_members` = pocket spending still `owed` — NOT part of the balance;
 *   it is what the fund would need to settle up.
 * - `total_in` = confirmed payments + adjustments in.
 * - `total_out` = fund-paid spending + repaid pocket spending + adjustments out.
 */
export const fundBalanceSchema = z.object({
  balance: z.number(),
  owed_to_members: z.number().nonnegative(),
  total_in: z.number().nonnegative(),
  total_out: z.number().nonnegative(),
});

export type FundBalance = z.infer<typeof fundBalanceSchema>;

// ---------------------------------------------------------------------------
// fund_adjustments
// ---------------------------------------------------------------------------

/** Which way an adjustment moved money: into the fund, or out of it. Mirrors the DB CHECK. */
export const FUND_ADJUSTMENT_DIRECTIONS = ['in', 'out'] as const;

export const fundAdjustmentDirectionSchema = z.enum(FUND_ADJUSTMENT_DIRECTIONS);

export type FundAdjustmentDirection = z.infer<typeof fundAdjustmentDirectionSchema>;

/**
 * Runtime mirror of public.fund_adjustments — money in/out that is neither a
 * قسط nor a صرف (a donation, a withdrawal, the cash from before the app).
 * `amount` is always positive; `direction` carries the sign.
 */
export const fundAdjustmentSchema = z.object({
  id: z.uuid(),
  direction: fundAdjustmentDirectionSchema,
  amount: z.number().positive(),
  note: z.string(),
  happened_on: isoDateSchema,
  created_by: z.uuid(),
  created_at: z.string(),
});

export type FundAdjustment = z.infer<typeof fundAdjustmentSchema>;

/**
 * القايد's input for an adjustment (the only writer — RLS). Omits every
 * server-managed column: `id`, `created_at`, and `created_by`, which the DB
 * forces to `auth.uid()` and does not grant to the client.
 *
 * The rules match the DB CHECKs so a mistake is an Arabic form error, not a
 * constraint name: a positive amount (snapped to the column's 3 decimals, as the
 * composition sheet does), and a note that is not blank — an adjustment nobody
 * can explain is exactly what a shared fund cannot have. `happened_on` omitted =
 * today (the column default), and never after today in Bahrain — the same day
 * fund_adjustments_guard_happened_on allows.
 */
export const fundAdjustmentInsertSchema = z.object({
  direction: fundAdjustmentDirectionSchema,
  amount: z
    .number()
    .positive('المبلغ لازم يكون أكثر من صفر')
    .max(MAX_AMOUNT)
    .transform((v) => Math.round(v * 1000) / 1000)
    .refine((v) => v > 0, 'المبلغ لازم يكون أكثر من صفر'),
  note: z.string().trim().min(1, 'اكتب ليش — شنو هالفلوس؟').max(500, 'الملاحظة طويلة'),
  happened_on: isoDateSchema
    // YYYY-MM-DD compares correctly as a string.
    .refine((v) => v <= todayInBahrain(), 'ما يصير يوم بعد اليوم')
    .optional(),
});

export type FundAdjustmentInsert = z.infer<typeof fundAdjustmentInsertSchema>;

// ---------------------------------------------------------------------------
// fund_movements (view)
// ---------------------------------------------------------------------------

/** Every kind of movement the view emits. Mirrors the view's literals. */
export const FUND_MOVEMENT_KINDS = [
  'payment',
  'spending',
  'repayment',
  'adjustment_in',
  'adjustment_out',
] as const;

export const fundMovementKindSchema = z.enum(FUND_MOVEMENT_KINDS);

export type FundMovementKind = z.infer<typeof fundMovementKindSchema>;

/**
 * One row of public.fund_movements — one movement of fund money, SIGNED
 * (+ in, − out). Σ amount over the view equals `fund_balance().balance`.
 *
 * types.gen.ts types every view column nullable (Postgres cannot prove a view
 * column NOT NULL); the SQL makes all of them non-null except `member_id`, which
 * is the payer of a fund-paid صرف and may be unset. Parsing strictly here is the
 * runtime assertion of that.
 *
 * - `occurred_at`: payment → confirmed_at; spending → spent_on; repayment →
 *   settled_at; adjustment → happened_on (date-only sources at Bahrain midnight).
 * - `label`: «قسط سبتمبر ٢٠٢٦» for a payment, the صرف's title, or the
 *   adjustment's note.
 * - `member_id`: the payer (payment / spending / repayment) or who recorded an
 *   adjustment.
 * - `ref_id`: the source row — payments.id, spending.id or fund_adjustments.id
 *   (by `kind`), e.g. what `deleteAdjustment` takes.
 */
export const fundMovementSchema = z.object({
  kind: fundMovementKindSchema,
  occurred_at: z.string(),
  amount: z.number(),
  label: z.string(),
  member_id: z.uuid().nullable(),
  ref_id: z.uuid(),
});

export type FundMovement = z.infer<typeof fundMovementSchema>;

// ---------------------------------------------------------------------------
// settle_out_of_pocket()
// ---------------------------------------------------------------------------

/**
 * How an owed out-of-pocket صرف ends. `repaid` — the fund pays the payer back
 * (القايد only; money leaves the fund now). `gift` — the payer lets it go (القايد
 * or the payer himself; never touches the fund). Mirrors the RPC's own check.
 */
export const SETTLE_OUTCOMES = ['repaid', 'gift'] as const;

export const settleOutcomeSchema = z.enum(SETTLE_OUTCOMES);

export type SettleOutcome = z.infer<typeof settleOutcomeSchema>;

/** Input for `settleOutOfPocket` — the RPC's two arguments. */
export const settleOutOfPocketInputSchema = z.object({
  spendingId: z.uuid(),
  outcome: settleOutcomeSchema,
});

export type SettleOutOfPocketInput = z.infer<typeof settleOutOfPocketInputSchema>;

/**
 * What `settle_out_of_pocket()` RETURNS — kept 1:1 with its `jsonb_build_object`:
 * exactly the columns it wrote, so the caller can `patch(id, result)` the spending
 * row in place instead of refetching it.
 */
export const settleOutOfPocketResultSchema = z.object({
  id: z.uuid(),
  reimbursement: settleOutcomeSchema,
  settled_at: z.string(),
  settled_by: z.uuid(),
});

export type SettleOutOfPocketResult = z.infer<typeof settleOutOfPocketResultSchema>;
