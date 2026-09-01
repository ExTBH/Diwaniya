/**
 * Meter-photo storage lifecycle (`meters` bucket) — the evidence attached to a
 * monthly electricity reading.
 *
 * The generic pipeline lives in `~/lib/storage/uploadImage`; this module is the
 * meters-specific half: the bucket's limits and the split between who may WRITE an
 * object and who may attach one.
 *
 * ## The gate is the table, not the bucket
 *
 * Storage policies here are folder-scoped exactly like `avatars` — any member could
 * technically write into their own `<uid>/` folder. What they cannot do is INSERT
 * into `public.electricity_photos`, which is القايد-only. An object nobody attached
 * references nothing and is invisible to the app. Keeping the storage policy simple
 * and the admin gate on the table is deliberate: one place to reason about, and it
 * matches how `avatars` already works.
 *
 * Photos are kept at a larger edge than avatars: the whole point is that somebody
 * can later read the digits on the meter off the photo and check the arithmetic,
 * so the number has to survive the resize.
 */
import { z } from 'zod';
import { removeImageObject, uploadImage, validateImageFile } from './uploadImage';

/** The private bucket created in migration 20260902092000_electricity. */
const BUCKET = 'meters';

/** Mirrors the bucket's server-side `file_size_limit` (2 MiB). */
export const METER_MAX_BYTES = 2 * 1024 * 1024;

/** The ceiling on what may be PICKED, before compression — see avatars.ts. */
export const METER_MAX_INPUT_BYTES = 25 * 1024 * 1024;

/**
 * Longest edge kept after compression. Higher than an avatar's 1024 because the
 * photo has to stay legible enough to read the meter's digits — that verifiability
 * is the entire reason the reading is stored rather than the usage.
 */
const METER_MAX_EDGE = 1600;

/** WebP quality. A touch higher than avatars, for the same legibility reason. */
const METER_WEBP_QUALITY = 0.85;

/** Mirrors the bucket's server-side `allowed_mime_types`. */
export const METER_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Ready-made value for an `<input type="file" accept="…">`. */
export const METER_ACCEPT = METER_MIME_TYPES.join(',');

/** What a successful upload gives the caller to persist onto electricity_photos. */
export const uploadedMeterPhotoSchema = z.object({
  /** The long-lived signed download url. Goes into `electricity_photos.url`. */
  url: z.string().url(),
  /** The storage object key. Goes into `electricity_photos.object_path`. */
  object_path: z.string().min(1),
});

export type UploadedMeterPhoto = z.infer<typeof uploadedMeterPhotoSchema>;

/** Client-side pre-check — politeness, not security. Returns a message or null. */
export function validateMeterFile(file: File): string | null {
  return validateImageFile(file, {
    mimeTypes: METER_MIME_TYPES,
    maxInputBytes: METER_MAX_INPUT_BYTES,
  });
}

/**
 * Validate → compress → upload → mint the single long-lived url. The caller
 * inserts the `electricity_photos` row; this module never writes to the database.
 */
export async function uploadMeterPhoto(file: File): Promise<UploadedMeterPhoto> {
  const invalid = validateMeterFile(file);
  if (invalid) throw new Error(invalid);

  const { url, path } = await uploadImage(file, {
    bucket: BUCKET,
    mimeTypes: METER_MIME_TYPES,
    maxBytes: METER_MAX_BYTES,
    maxEdge: METER_MAX_EDGE,
    quality: METER_WEBP_QUALITY,
    label: 'meters',
    tooLargeMessage: 'الصورة كبيرة شوي وما قدرنا نصغّرها — اختر وحدة ثانية.',
  });

  return uploadedMeterPhotoSchema.parse({ url, object_path: path });
}

/** Best-effort removal of a meter object. NEVER throws. */
export async function removeMeterObject(path: string): Promise<void> {
  return removeImageObject(BUCKET, path, 'meters');
}
