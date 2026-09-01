/**
 * The upload half of the image lifecycle, shared by every private bucket in the
 * app (`avatars`, `meters`). Validate → compress → signed upload → mint ONE url.
 *
 * Everything here runs client-side with the anon key; storage RLS is the boundary,
 * and the bucket's own `file_size_limit` / `allowed_mime_types` are the real
 * enforcement of the caps repeated in the options below.
 *
 * ## Why the download URL is minted ONCE and persisted
 *
 * Supabase's CDN caches a signed object URL keyed by the FULL url — token
 * included. Minting a fresh token per render would therefore miss the cache on
 * every single render and hammer storage. So instead:
 *
 *   1. upload the object with a one-year `cacheControl`, so both the CDN and the
 *      browser hold it;
 *   2. immediately mint ONE signed URL with a one-year expiry and hand it back for
 *      the caller to persist in a DB column;
 *   3. every render thereafter reads that column — the identical url each time, so
 *      it is a CDN hit.
 *
 * NO component may mint a signed URL at render time. This is safe against staleness
 * because every upload writes a NEW random object key: a replaced photo is a
 * different url, and can never be served from the previous cache entry.
 *
 * ## Object key ownership
 *
 * Keys are `<auth-uid>/<random>.<ext>` and the uid segment is the SIGNED-IN user's,
 * always — storage RLS only permits writing inside your own folder. The uid is read
 * from the session here rather than accepted as an argument, so a caller physically
 * cannot ask for a key that RLS would reject.
 */
import { z } from 'zod';
import { compressToWebp } from '~/lib/images/compress';
import { supabase } from '~/lib/supabase/client';

/** One year, in seconds — used for BOTH the CDN cacheControl and the signed-url TTL. */
export const ONE_YEAR_SECONDS = 31_536_000;

/** Extension per allowed content-type. The key carries the PRODUCED type's extension. */
const EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface UploadImageOptions {
  /** Bucket id, e.g. 'avatars' or 'meters'. */
  bucket: string;
  /** Mirrors the bucket's server-side `allowed_mime_types`. */
  mimeTypes: readonly string[];
  /** Mirrors the bucket's server-side `file_size_limit`. */
  maxBytes: number;
  /** Longest edge kept after compression. */
  maxEdge: number;
  /** WebP quality for the re-encode. */
  quality: number;
  /** Console/label prefix, and the module name in warnings. */
  label: string;
  /** Message thrown when even the compressed file is over the bucket cap. */
  tooLargeMessage: string;
}

/** What a successful upload gives the caller to persist. */
export const uploadedImageSchema = z.object({
  /** The long-lived signed download url. */
  url: z.string().url(),
  /** The storage object key. */
  path: z.string().min(1),
});

export type UploadedImage = z.infer<typeof uploadedImageSchema>;

// Responses crossing the network boundary are parsed, not trusted — same rule as
// every Supabase read in this app.
const signedUploadSchema = z.object({
  path: z.string().min(1),
  token: z.string().min(1),
});

const signedUrlSchema = z.object({
  signedUrl: z.string().url(),
});

/**
 * A random object name. `crypto.randomUUID` is secure-context-only and the dev
 * server is often reached over plain http on a LAN/Tailscale IP, so we build the
 * name from `getRandomValues`, which has no such restriction.
 */
function randomName(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The signed-in user's uid — the only folder they may write into. */
async function currentUid(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const uid = data.session?.user.id;
  if (!uid) throw new Error('not_authenticated');
  return uid;
}

/**
 * Client-side pre-check on a PICKED file. UX politeness, NOT security — the
 * bucket's limits are the actual enforcement. Returns a ready-to-toast Bahraini
 * message, or null when the file is fine.
 *
 * `maxInputBytes` is deliberately far above the bucket cap, because the file we
 * upload is no longer the file that was picked: a photo straight off a phone camera
 * is routinely 3–6 MB, so checking the raw pick against 2 MiB rejected exactly the
 * pictures members actually have. This only stops us decoding something absurd into
 * memory.
 */
export function validateImageFile(
  file: File,
  opts: { mimeTypes: readonly string[]; maxInputBytes: number },
): string | null {
  if (!opts.mimeTypes.includes(file.type)) {
    return 'الصورة لازم تكون JPG أو PNG أو WebP.';
  }
  if (file.size > opts.maxInputBytes) {
    return 'الصورة كبيرة مرة — اختر وحدة أصغر.';
  }
  return null;
}

/**
 * Compress, upload under the caller's own uid folder, and mint the single
 * long-lived url. The caller persists `{ url, path }` into whichever table owns the
 * reference; this module deliberately never writes to the database.
 */
export async function uploadImage(file: File, opts: UploadImageOptions): Promise<UploadedImage> {
  // Compress + re-encode BEFORE anything is minted: the key carries the final
  // extension, so it has to know what we're actually about to send.
  const { body, mime: producedMime } = await compressToWebp(file, {
    maxEdge: opts.maxEdge,
    quality: opts.quality,
    mimeTypes: opts.mimeTypes,
    label: opts.label,
  });

  // The bucket enforces this too; failing here just gets a warm Arabic message
  // instead of a raw storage error. Only reachable when compression fell back to
  // the original (an over-cap file that we couldn't shrink).
  if (body.size > opts.maxBytes) {
    throw new Error(opts.tooLargeMessage);
  }

  const uid = await currentUid();
  const path = `${uid}/${randomName()}.${EXTENSION[producedMime] ?? 'jpg'}`;

  // A signed upload url is minted by the storage API under the caller's own JWT,
  // and the eventual PUT is still checked against the INSERT policy — no
  // service-role key is involved anywhere on this path.
  const created = await supabase.storage.from(opts.bucket).createSignedUploadUrl(path);
  if (created.error) throw created.error;
  const { token } = signedUploadSchema.parse(created.data);

  const uploaded = await supabase.storage.from(opts.bucket).uploadToSignedUrl(path, token, body, {
    contentType: producedMime,
    // One year: the object key is random per upload, so a cached copy can never be
    // stale — a replaced photo is simply a different key and a different url.
    cacheControl: String(ONE_YEAR_SECONDS),
  });
  if (uploaded.error) throw uploaded.error;

  // Minted exactly once, here, and persisted by the caller. See the module
  // docstring for why this must never move to render time.
  const signed = await supabase.storage.from(opts.bucket).createSignedUrl(path, ONE_YEAR_SECONDS);
  if (signed.error) throw signed.error;
  const { signedUrl } = signedUrlSchema.parse(signed.data);

  return uploadedImageSchema.parse({ url: signedUrl, path });
}

/**
 * Best-effort removal of a storage object. NEVER throws.
 *
 * Callers use it after the fact: the PREVIOUS object once the new one is durably
 * referenced, or the JUST-UPLOADED object when persisting the row failed and
 * nothing references it. A failed delete is a leaked object, not a broken row, so
 * it is logged and swallowed.
 *
 * Note that an RLS-denied delete is NOT an error — storage returns 200 with an
 * empty list, because the policy simply filters the row out of the DELETE. So an
 * empty result is checked explicitly; otherwise a folder-scope denial would pass
 * silently and we'd never see the leak.
 */
export async function removeImageObject(
  bucket: string,
  path: string,
  label: string,
): Promise<void> {
  try {
    const { data, error } = await supabase.storage.from(bucket).remove([path]);
    if (error) {
      console.warn(`[${label}] could not delete stale object`, path, error);
    } else if (!data || data.length === 0) {
      console.warn(`[${label}] stale object not deleted (not ours to delete?)`, path);
    }
  } catch (err) {
    console.warn(`[${label}] could not delete stale object`, path, err);
  }
}
