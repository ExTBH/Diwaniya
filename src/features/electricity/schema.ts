import { z } from 'zod';

/**
 * Electricity schemas (كهرباء) — runtime mirrors of `public.electricity_readings`
 * and `public.electricity_photos`, kept 1:1 with the migration and the generated DB
 * types. Parse Supabase rows through these before they enter app state; the client
 * is untrusted of its own network/cache too.
 */

/**
 * One monthly meter reading and the bill derived from it.
 *
 * `usage_kwh`, `amount` and `spending_id` are DERIVED server-side and are absent
 * from the client column grants entirely — they are read-only here in the strongest
 * sense the database can express. They are nullable because the FIRST reading is a
 * baseline: it has no predecessor to subtract from, so there is no usage, no bill,
 * and no صرف row. A baseline is not a month where electricity was free, and the UI
 * has to say so.
 */
export const electricityReadingSchema = z.object({
  id: z.uuid(),
  /** First of the month — the natural key, pinned by a DB CHECK. */
  month: z.string(),
  meter_reading: z.number(),
  rate: z.number(),
  usage_kwh: z.number().nullable(),
  amount: z.number().nullable(),
  spending_id: z.uuid().nullable(),
  note: z.string().nullable(),
  created_by: z.uuid(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type ElectricityReading = z.infer<typeof electricityReadingSchema>;

/**
 * Client input for recording a reading (القايد only via RLS). The two INPUTS and
 * nothing else — everything the bill is made of is derived from them server-side,
 * which is the entire point of storing the meter reading rather than the usage.
 */
export const electricityReadingInsertSchema = z.object({
  month: z.string(),
  meter_reading: z.number().nonnegative(),
  rate: z.number().nonnegative(),
  note: z.string().trim().max(500).nullable().optional(),
});

export type ElectricityReadingInsert = z.infer<typeof electricityReadingInsertSchema>;

/**
 * A photo of the meter. `url` is the long-lived signed url MINTED ONCE at upload —
 * no component may mint one at render time (see lib/storage/uploadImage).
 */
export const electricityPhotoSchema = z.object({
  id: z.uuid(),
  reading_id: z.uuid(),
  object_path: z.string(),
  url: z.string(),
  created_by: z.uuid(),
  created_at: z.string(),
});

export type ElectricityPhoto = z.infer<typeof electricityPhotoSchema>;

/** A reading with its photos attached — the shape the screen renders. */
export const readingWithPhotosSchema = electricityReadingSchema.extend({
  photos: electricityPhotoSchema.array(),
});

export type ReadingWithPhotos = z.infer<typeof readingWithPhotosSchema>;

/** True when a reading is the baseline — no predecessor, so no usage and no bill. */
export function isBaseline(reading: Pick<ElectricityReading, 'amount'>): boolean {
  return reading.amount === null;
}
