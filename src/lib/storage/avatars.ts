/**
 * Avatar storage lifecycle — the whole of it, in one side-effect-free module.
 *
 * The bucket (`avatars`) is PRIVATE and is the real enforcement of the 2 MiB cap
 * and the jpeg/png/webp allowlist (see migration 20260831220617_avatar_storage).
 * Everything here runs client-side with the anon key; storage RLS is the boundary.
 *
 * ## What is uploaded is not what was picked
 *
 * Every photo is shrunk to a 1024px longest edge and re-encoded to WebP before it
 * leaves the device (`prepareAvatar`), so a 5 MB camera shot becomes a few
 * hundred KB. That is why the pick-time size check is against a 25 MB INPUT
 * ceiling rather than the bucket's 2 MiB — checking the raw file against the
 * bucket cap rejected exactly the photos members actually take. Compression is
 * best-effort: if it fails, or produces something bigger, or the browser silently
 * hands back a PNG instead of WebP, we upload the original and say nothing.
 * Resizing is pica's Lanczos filter, in a worker — see `prepareAvatar`.
 *
 * ## Why the download URL is minted ONCE and persisted
 *
 * Supabase's CDN caches a signed object URL keyed by the FULL url — token
 * included. Minting a fresh token per render would therefore miss the cache on
 * every single render and hammer storage. So instead:
 *
 *   1. upload the object with a one-year `cacheControl`, so both the CDN and the
 *      browser hold it;
 *   2. immediately mint ONE signed URL with a one-year expiry and persist it into
 *      `profiles.avatar_url` (alongside the object key in `profiles.avatar_path`);
 *   3. every render thereafter just reads `avatar_url` off the profile row — the
 *      identical url each time, so it is a CDN hit.
 *
 * NO component may mint a signed URL at render time. This is safe against
 * staleness because every upload writes a NEW random object key: a replaced photo
 * is a different url, and can never be served from the previous cache entry.
 *
 * ## Object key ownership
 *
 * Keys are `<auth-uid>/<random>.<ext>` and the uid segment is the SIGNED-IN
 * user's, always — storage RLS only permits writing inside your own folder. The
 * uid is read from the session here rather than accepted as an argument, so a
 * caller physically cannot ask for a key that RLS would reject. When القايد
 * uploads a photo for another member the object therefore lives in the ADMIN's
 * folder while the url/key are stored on the TARGET member's row; that is
 * correct and intentional (see `uploadAvatar`).
 */
import { z } from 'zod';
import { supabase } from '~/lib/supabase/client';

/** The private bucket created in migration 20260831220617_avatar_storage. */
const BUCKET = 'avatars';

/** Mirrors the bucket's server-side `file_size_limit` (2 MiB). */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The ceiling on what a member may PICK, before compression.
 *
 * This is deliberately far above the bucket's 2 MiB, because the file we upload
 * is no longer the file that was picked — see `prepareAvatar`. A photo straight
 * off a phone camera is routinely 3-6 MB, so checking the raw pick against 2 MiB
 * rejected exactly the pictures members actually have. The real cap is still the
 * bucket's; this only stops us trying to decode something absurd into memory.
 */
export const AVATAR_MAX_INPUT_BYTES = 25 * 1024 * 1024;

/** Longest edge kept after compression — enough for the fullscreen viewer. */
const AVATAR_MAX_EDGE = 1024;

/** WebP quality for the re-encode. 0.82 lands a 1024px photo well under 200 KB. */
const AVATAR_WEBP_QUALITY = 0.82;

/** Mirrors the bucket's server-side `allowed_mime_types`. */
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Ready-made value for an `<input type="file" accept="…">`. */
export const AVATAR_ACCEPT = AVATAR_MIME_TYPES.join(',');

/** One year, in seconds — used for BOTH the CDN cacheControl and the signed-url TTL. */
const ONE_YEAR_SECONDS = 31_536_000;

const EXTENSION: Record<(typeof AVATAR_MIME_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** What a successful upload gives the caller to persist onto a profiles row. */
export const uploadedAvatarSchema = z.object({
  /** The long-lived signed download url. Goes into `profiles.avatar_url`. */
  avatar_url: z.string().url(),
  /** The storage object key. Goes into `profiles.avatar_path`. */
  avatar_path: z.string().min(1),
});

export type UploadedAvatar = z.infer<typeof uploadedAvatarSchema>;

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
 * Client-side pre-check. This is UX politeness, NOT security — the bucket's
 * `file_size_limit` / `allowed_mime_types` are the actual enforcement. Returns a
 * ready-to-toast Bahraini message, or null when the file is fine.
 */
export function validateAvatarFile(file: File): string | null {
  const mime = file.type as (typeof AVATAR_MIME_TYPES)[number];
  if (!AVATAR_MIME_TYPES.includes(mime)) {
    return 'الصورة لازم تكون JPG أو PNG أو WebP.';
  }
  // Against the INPUT ceiling, not the bucket's 2 MiB: we compress before
  // uploading, so a normal phone photo is fine even though it arrives far over
  // the bucket cap. See AVATAR_MAX_INPUT_BYTES.
  if (file.size > AVATAR_MAX_INPUT_BYTES) {
    return 'الصورة كبيرة مرة — اختر وحدة أصغر.';
  }
  return null;
}

/**
 * Shrink + re-encode to WebP before upload, so what leaves the phone is a few
 * hundred KB instead of the several MB the camera produced.
 *
 * `image-blob-reduce` (pica) is imported HERE, dynamically, so it is not in any
 * chunk until a member actually picks a photo — this module is itself already
 * lazily imported by the edit sheet, so the library sits two dynamic imports
 * deep and never touches the initial load.
 *
 * pica resizes with a Lanczos filter in a web worker, which is why the 1024px
 * result stays sharp rather than looking like a browser downscale.
 *
 * ## Why this resizes to a CANVAS and encodes by hand
 *
 * The library's documented way to change the output format is to override
 * `_create_blob`. Doing that is BROKEN for our case, and silently so — measured
 * in a browser, not guessed:
 *
 *     ['encoded', 'image/webp', 2322]   ← pica really did encode WebP
 *     ['out',     'image/jpeg', 2322]   ← what toBlob() handed back
 *
 * When the input is a JPEG, `toBlob` re-attaches the ORIGINAL file's EXIF
 * segments to whatever `_create_blob` produced and relabels it `image/jpeg`. So
 * JPEG headers get spliced into WebP bytes: the result does not decode
 * (`createImageBitmap` throws `InvalidStateError`), and — worse — it arrives
 * wearing an ALLOWLISTED content-type, so the guard below would have waved it
 * through and we'd have uploaded corrupt avatars. Every phone photo is a JPEG,
 * so that is every real upload.
 *
 * `toCanvas` runs the same decode → orientation → Lanczos resize pipeline and
 * stops before that post-processing, so we take the canvas and encode it
 * ourselves. EXIF is not lost in any way that matters: orientation is already
 * baked into the pixels by the transform step, which is the only tag that
 * affects how the photo looks.
 *
 * ## Why the mime comes from the BLOB and not from what we asked for
 *
 * That encode ultimately goes through `canvas.toBlob`, which is specified to
 * fall back to `image/png` when the browser can't encode the requested type, and
 * it does so SILENTLY — you get a PNG blob back and no error. Trusting our own
 * request would then have us upload PNG bytes labelled `image/webp`: the bucket
 * accepts it (both are allowlisted), the object is stored with a lying
 * content-type, and it renders as a broken image. So the produced blob's own
 * `type` decides the content-type and the file extension. If it comes back as
 * something outside the allowlist, or compression throws at all, we upload the
 * ORIGINAL file untouched — a bigger upload is far better than a failed one.
 */
async function prepareAvatar(file: File): Promise<{ body: Blob; mime: string }> {
  const original = { body: file, mime: file.type };

  try {
    const { default: imageBlobReduce } = await import('image-blob-reduce');

    const reducer = imageBlobReduce();

    // Resize on a canvas, then encode it ourselves — see the docstring for why
    // going through toBlob() would hand back corrupt bytes for a JPEG input.
    const canvas = await reducer.toCanvas(file, { max: AVATAR_MAX_EDGE });

    let compressed: Blob;
    try {
      compressed = await reducer.pica.toBlob(canvas, 'image/webp', AVATAR_WEBP_QUALITY);
    } finally {
      // iOS caps total canvas memory hard, and toCanvas hands us ownership —
      // the library's own cleanup step only runs on the toBlob path we skipped.
      // Zeroing the dimensions is what frees the backing store.
      canvas.width = 0;
      canvas.height = 0;
    }

    // The allowlist check is what makes the silent-PNG-fallback case safe, and
    // it's also our guard against the library ever handing back something odd.
    const mime = compressed.type;
    if (!(AVATAR_MIME_TYPES as readonly string[]).includes(mime)) return original;

    // Compression that made the file BIGGER is not compression. Small PNGs and
    // already-optimised images can come out heavier; keep whichever is smaller.
    if (compressed.size >= file.size) return original;

    return { body: compressed, mime };
  } catch (err) {
    console.warn('[avatars] compression failed, uploading the original', err);
    return original;
  }
}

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
 * Validate → compress to WebP → signed upload → mint the single long-lived url.
 *
 * Returns `{ avatar_url, avatar_path }` for the CALLER to persist; this module
 * deliberately does not write to `profiles`, so the same lifecycle serves both
 * self-edit (`updateOwnProfile`) and القايد editing a member (`adminUpdateMember`).
 *
 * The key is always `<signed-in uid>/<random>.<ext>`. In admin mode that is the
 * ADMIN's uid, not the target member's — storage RLS lets you write only in your
 * own folder, so keying it under the target would be rejected outright. The
 * consequence is deliberate and harmless: reads are open to every member, and the
 * only thing tied to the folder is who may delete the object.
 */
export async function uploadAvatar(file: File): Promise<UploadedAvatar> {
  const invalid = validateAvatarFile(file);
  if (invalid) throw new Error(invalid);

  // Compress + re-encode BEFORE anything is minted: the key carries the final
  // extension, so it has to know what we're actually about to send.
  const { body, mime: producedMime } = await prepareAvatar(file);

  // The bucket enforces this too; failing here just gets a warm Arabic message
  // instead of a raw storage error. Only reachable when compression fell back to
  // the original (an over-cap file that we couldn't shrink).
  if (body.size > AVATAR_MAX_BYTES) {
    throw new Error('الصورة كبيرة شوي وما قدرنا نصغّرها — اختر وحدة ثانية.');
  }

  const uid = await currentUid();
  const mime = producedMime as (typeof AVATAR_MIME_TYPES)[number];
  const path = `${uid}/${randomName()}.${EXTENSION[mime]}`;

  // A signed upload url is minted by the storage API under the caller's own JWT,
  // and the eventual PUT is still checked against the INSERT policy — no
  // service-role key is involved anywhere on this path.
  const created = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
  if (created.error) throw created.error;
  const { token } = signedUploadSchema.parse(created.data);

  const uploaded = await supabase.storage.from(BUCKET).uploadToSignedUrl(path, token, body, {
    contentType: mime,
    // One year: the object key is random per upload, so a cached copy can never
    // be stale — a replaced photo is simply a different key and a different url.
    cacheControl: String(ONE_YEAR_SECONDS),
  });
  if (uploaded.error) throw uploaded.error;

  // Minted exactly once, here, and persisted. See the module docstring for why
  // this must never move to render time.
  const signed = await supabase.storage.from(BUCKET).createSignedUrl(path, ONE_YEAR_SECONDS);
  if (signed.error) throw signed.error;
  const { signedUrl } = signedUrlSchema.parse(signed.data);

  return uploadedAvatarSchema.parse({ avatar_url: signedUrl, avatar_path: path });
}

/**
 * Best-effort removal of a storage object. NEVER throws.
 *
 * Two callers, both after the fact:
 *   * the PREVIOUS object, once the new one is durably referenced by the profile
 *     row (order matters — deleting first could leave a member with no photo);
 *   * the JUST-UPLOADED object, when persisting the profile row failed and
 *     nothing references it.
 *
 * A failed delete is a leaked object, not a broken profile, so it is logged and
 * swallowed. One expected failure: a member re-uploading over a photo that القايد
 * uploaded for them: the old object sits in the admin's folder and the DELETE
 * policy is folder-scoped, so it stays. Acceptable — it is bounded by 2 MiB.
 *
 * Note that an RLS-denied delete is NOT an error — storage returns 200 with an
 * empty list, because the policy simply filters the row out of the DELETE. So an
 * empty result is checked explicitly; otherwise the folder-scope case above would
 * pass silently and we'd never see the leak.
 */
export async function removeAvatarObject(path: string): Promise<void> {
  try {
    const { data, error } = await supabase.storage.from(BUCKET).remove([path]);
    if (error) {
      console.warn('[avatars] could not delete stale object', path, error);
    } else if (!data || data.length === 0) {
      console.warn('[avatars] stale object not deleted (not ours to delete?)', path);
    }
  } catch (err) {
    console.warn('[avatars] could not delete stale object', path, err);
  }
}
