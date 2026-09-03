import { z } from 'zod';

/**
 * Runtime mirror of public.diwaniya — the single group config row (singleton).
 * Kept 1:1 with the migration and the generated DB types (types.gen.ts). numeric
 * money columns (base_split) come back from supabase-js as `number`. دوران الكبار
 * is NOT configured here — it is composed per month, with each member's own
 * amount, in public.major_rotation.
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
});

export type FundMonth = z.infer<typeof fundMonthSchema>;

/**
 * Insert payload for a new fund month — admin-managed. created_at is
 * server-defaulted; status defaults to 'open' server-side so it is optional.
 */
export const fundMonthInsertSchema = z.object({
  month: z.string(),
  target: z.number().nonnegative(),
  status: fundMonthStatusSchema.optional(),
});

export type FundMonthInsert = z.infer<typeof fundMonthInsertSchema>;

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
