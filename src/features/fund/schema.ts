import { z } from 'zod';

/**
 * Runtime mirror of public.diwaniya — the single group config row (singleton).
 * Kept 1:1 with the migration and the generated DB types (types.gen.ts). numeric
 * money columns (base_split) come back from supabase-js as `number`.
 *
 * NOTHING here derives money any more. `base_split` is what the month
 * composition sheet PRE-FILLS each member's قسط with, and `member_target` is the
 * roster size the fund is sized for — every real amount lives on the month's own
 * payment rows, and `fund_months.target` is their sum (see
 * setMonthComposition).
 * Parse Supabase rows through this before they enter app state; the client is
 * untrusted of its own network/cache too.
 */
export const diwaniyaSchema = z.object({
  id: z.uuid(),
  singleton: z.boolean(),
  name: z.string(),
  location_name: z.string().nullable(),
  location_address: z.string().nullable(),
  location_lat: z.number().nullable(),
  location_lng: z.number().nullable(),
  /**
   * The Bahraini address (مجمع / طريق / منطقة), DERIVED from the coordinates by
   * reverse geocoding at save time and cached here so «وين الديوانية؟» works
   * offline. Text, not numbers: a block is an identifier, and any of the three may
   * be null when the geocoder had nothing (a block with no road is a real case).
   */
  location_block: z.string().nullable(),
  location_road: z.string().nullable(),
  location_area: z.string().nullable(),
  base_split: z.number(),
  member_target: z.number().int(),
  vote_majority: z.number(),
  approval_threshold: z.number().int(),
  benefit_collector_name: z.string().nullable(),
  benefit_iban: z.string().nullable(),
  benefit_phone: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Diwaniya = z.infer<typeof diwaniyaSchema>;

/**
 * Client-writable config columns only — the fields القايد (admin) may edit.
 * id/singleton/timestamps are server-managed and omitted; admin is enforced by
 * RLS (public.is_admin()), not by a column. All fields optional (partial) so a
 * settings form can PATCH a subset.
 */
export const diwaniyaUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    location_name: z.string().trim().max(120).nullable(),
    location_address: z.string().trim().max(240).nullable(),
    location_lat: z.number().min(-90).max(90).nullable(),
    location_lng: z.number().min(-180).max(180).nullable(),
    location_block: z.string().trim().max(12).nullable(),
    location_road: z.string().trim().max(40).nullable(),
    location_area: z.string().trim().max(80).nullable(),
    base_split: z.number().positive(),
    member_target: z.number().int().positive(),
    vote_majority: z.number().gt(0).lte(1),
    approval_threshold: z.number().int().positive(),
    benefit_collector_name: z.string().trim().max(80).nullable(),
    benefit_iban: z.string().trim().max(34).nullable(),
    benefit_phone: z.string().trim().max(20).nullable(),
  })
  .partial();

export type DiwaniyaUpdate = z.infer<typeof diwaniyaUpdateSchema>;

/** Allowed fund-month lifecycle states (matches the CHECK constraint). */
export const fundMonthStatusSchema = z.enum(['open', 'closed']);
export type FundMonthStatus = z.infer<typeof fundMonthStatusSchema>;

/**
 * Runtime mirror of public.fund_months — one row per month (صندوق الشهر).
 * `month` is a date string (first day of the month) and is the natural key.
 */
export const fundMonthSchema = z.object({
  month: z.string(),
  target: z.number(),
  status: fundMonthStatusSchema,
  created_at: z.string(),
  /**
   * When القايد closed the month (`close_month`). Null while it is open, and for
   * months closed before the column existed — so history can tell an EARLY close
   * from one that simply ran out the calendar.
   */
  closed_at: z.string().nullable(),
});

export type FundMonth = z.infer<typeof fundMonthSchema>;

/**
 * Runtime mirror of what `close_month` RETURNS — jsonb, typed only as `Json` by
 * supabase-js, so Zod gives it its shape. Kept 1:1 with the `jsonb_build_object`
 * at the end of the function.
 *
 * `unpaid` and `claimed` are the month's payment rows still outstanding at the
 * moment it closed. Closing does not forgive them — a member can still claim and
 * القايد still confirm in a closed month — but the UI has to SAY they are there
 * rather than present the month as balanced.
 */
export const closeMonthResultSchema = z.object({
  month: z.string(),
  unpaid: z.number().int().nonnegative(),
  claimed: z.number().int().nonnegative(),
});

export type CloseMonthResult = z.infer<typeof closeMonthResultSchema>;

/** numeric(10,3) upper bound on payments.amount. */
const MAX_AMOUNT = 9_999_999.999;

/**
 * One member's line in a month's composition: what they pay, and whether they
 * are marked a كبير this month.
 *
 * `amount` is snapped to 3 decimals — the exact precision of the numeric(10,3)
 * column — so what القايد sees is what Postgres stores, and a stray 4th decimal
 * from a keypad cannot round underneath him server-side.
 *
 * An amount of 0 means «this member owes nothing this month»: the RPC writes no
 * payment row for them, and removes their existing one if it is still unpaid.
 * That is how a member is left out of a month.
 */
export const monthCompositionEntrySchema = z.object({
  member_id: z.uuid(),
  amount: z
    .number()
    .nonnegative('المبلغ ما يصير سالب')
    .max(MAX_AMOUNT)
    .transform((v) => Math.round(v * 1000) / 1000),
  is_major: z.boolean(),
});

export type MonthCompositionEntry = z.infer<typeof monthCompositionEntrySchema>;

/**
 * A whole month's composition — the payload of the `set_month_composition` RPC,
 * which is BOTH the open and the edit path (see fund/queries).
 *
 * A member may appear only once; the DB's (month, member_id) unique constraint
 * and the function's own duplicate check enforce it too — this catches it before
 * the round trip so القايد gets an Arabic message instead of a constraint error.
 */
export const monthCompositionInputSchema = z.object({
  month: z.string(),
  entries: monthCompositionEntrySchema
    .array()
    .refine((entries) => new Set(entries.map((e) => e.member_id)).size === entries.length, {
      message: 'العضو ما يتكرر مرتين بنفس الشهر',
    }),
});

export type MonthCompositionInput = z.infer<typeof monthCompositionInputSchema>;

/**
 * Runtime mirror of what `set_month_composition` RETURNS — it hands back jsonb,
 * which supabase-js types as `Json`, so parsing it is the only way the app learns
 * its shape. Kept 1:1 with the `jsonb_build_object` at the end of the function.
 *
 * `written` is how many payment rows the month now has, `dropped` how many unpaid
 * rows were removed, and `kept_paid` how many members القايد left out of the
 * composition whose row was KEPT because it is already claimed or confirmed —
 * the one case the UI has to surface rather than pretend it applied cleanly.
 */
export const monthCompositionResultSchema = z.object({
  month: z.string(),
  target: z.number(),
  written: z.number().int().nonnegative(),
  dropped: z.number().int().nonnegative(),
  kept_paid: z.number().int().nonnegative(),
});

export type MonthCompositionResult = z.infer<typeof monthCompositionResultSchema>;

/**
 * Payload of `add_past_payment` — one member's قسط for a month already behind us
 * (القايد back-fills it). `paid` false = owed (shows in متأخرات), true = already
 * paid (confirmed now, counts toward the fund balance from now).
 */
export const pastPaymentInputSchema = z.object({
  month: z.iso.date(),
  member_id: z.uuid(),
  amount: z
    .number()
    .positive('المبلغ لازم يكون أكثر من صفر')
    .max(MAX_AMOUNT)
    .transform((v) => Math.round(v * 1000) / 1000),
  paid: z.boolean(),
});

export type PastPaymentInput = z.infer<typeof pastPaymentInputSchema>;

/** Runtime mirror of the `jsonb_build_object` that `add_past_payment` returns. */
export const pastPaymentResultSchema = z.object({
  id: z.uuid(),
  month: z.string(),
  target: z.number(),
  paid: z.boolean(),
});

export type PastPaymentResult = z.infer<typeof pastPaymentResultSchema>;

/**
 * Derived (not a table) — the home-screen fund summary for a given month.
 * Assembled client-side from fund_months + payments + profiles, then parsed
 * through this schema before entering app state.
 */
export const fundSummarySchema = z.object({
  month: z.string(),
  target: z.number(),
  collected: z.number(),
  paidCount: z.number().int().nonnegative(),
  memberCount: z.number().int().nonnegative(),
  daysLeft: z.number().int(),
});

export type FundSummary = z.infer<typeof fundSummarySchema>;
