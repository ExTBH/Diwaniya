import { supabase } from '~/lib/supabase/client';
import {
  electricityPhotoSchema,
  electricityReadingInsertSchema,
  electricityReadingSchema,
  readingWithPhotosSchema,
  type ElectricityPhoto,
  type ElectricityReading,
  type ElectricityReadingInsert,
  type ReadingWithPhotos,
} from './schema';

/**
 * Electricity feature data access (كهرباء). RLS is the real boundary:
 *   - electricity_readings: SELECT all members · INSERT/UPDATE/DELETE القايد only,
 *     with usage_kwh / amount / spending_id absent from the client column grants so
 *     a bill can never be written that does not follow from the meter.
 *   - electricity_photos:   SELECT all members · INSERT/DELETE القايد only. There is
 *     no UPDATE path at all — a photo is added or removed, never edited.
 *
 * Saving a reading writes a صرف row via a server-side trigger. That is not
 * something this module does or can undo: the books and the meter are kept in step
 * by the database, not by the client remembering to do both.
 */

/** Readings newest first, each with its photos. Two round trips, joined in JS. */
export async function fetchReadings(): Promise<ReadingWithPhotos[]> {
  const { data, error } = await supabase
    .from('electricity_readings')
    .select('*')
    .order('month', { ascending: false });

  if (error) throw error;
  const readings = electricityReadingSchema.array().parse(data);
  if (readings.length === 0) return [];

  const { data: photoRows, error: photoError } = await supabase
    .from('electricity_photos')
    .select('*')
    .in(
      'reading_id',
      readings.map((r) => r.id),
    )
    .order('created_at', { ascending: true });

  if (photoError) throw photoError;
  const photos = electricityPhotoSchema.array().parse(photoRows);

  const byReading = new Map<string, ElectricityPhoto[]>();
  for (const photo of photos) {
    const list = byReading.get(photo.reading_id);
    if (list) list.push(photo);
    else byReading.set(photo.reading_id, [photo]);
  }

  return readings.map((reading) =>
    readingWithPhotosSchema.parse({ ...reading, photos: byReading.get(reading.id) ?? [] }),
  );
}

/**
 * Record a reading. The bill, the usage and the صرف row are all produced by
 * triggers; this sends the two inputs and reads back what the database made of
 * them.
 *
 * A reading below the previous month's raises a Postgres exception with an Arabic
 * message («الرقم أقل من الشهر اللي طاف — تأكد من القراءة»), which the caller
 * surfaces as-is rather than replacing: it is either a typo or a meter rollover,
 * and the database is the only place that knows which months exist.
 */
export async function recordReading(input: ElectricityReadingInsert): Promise<ElectricityReading> {
  const values = electricityReadingInsertSchema.parse(input);

  const { data, error } = await supabase
    .from('electricity_readings')
    .insert(values)
    .select()
    .single();

  if (error) throw error;
  return electricityReadingSchema.parse(data);
}

/** Edit a reading (القايد). The next month's usage recomputes server-side. */
export async function updateReading(
  id: string,
  patch: Partial<ElectricityReadingInsert>,
): Promise<ElectricityReading> {
  const values = electricityReadingInsertSchema.partial().parse(patch);

  const { data, error } = await supabase
    .from('electricity_readings')
    .update(values)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return electricityReadingSchema.parse(data);
}

/**
 * Delete a reading (القايد). Its صرف row goes with it and the following month's
 * usage widens to span the gap — both server-side, in the same statement.
 */
export async function deleteReading(id: string): Promise<void> {
  const { error } = await supabase.from('electricity_readings').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Attach an uploaded photo to a reading. `url` is the mint-once signed url from
 * `uploadMeterPhoto`; storing it is what keeps every later render a CDN hit.
 */
export async function addReadingPhoto(
  readingId: string,
  photo: { url: string; object_path: string },
): Promise<ElectricityPhoto> {
  const { data, error } = await supabase
    .from('electricity_photos')
    .insert({ reading_id: readingId, url: photo.url, object_path: photo.object_path })
    .select()
    .single();

  if (error) throw error;
  return electricityPhotoSchema.parse(data);
}
