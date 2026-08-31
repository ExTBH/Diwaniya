/**
 * Avatar storage lifecycle — the whole of it, in one side-effect-free module.
 *
 * The bucket (`avatars`) is PRIVATE and is the real enforcement of the 2 MiB cap
 * and the jpeg/png/webp allowlist (see migration 20260831220617_avatar_storage).
 * Everything here runs client-side with the anon key; storage RLS is the boundary.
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
  if (file.size > AVATAR_MAX_BYTES) {
    return 'الصورة كبيرة شوي — لازم تكون أقل من ٢ ميجا.';
  }
  return null;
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
 * Validate → signed upload → mint the single long-lived download url.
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

  const uid = await currentUid();
  const mime = file.type as (typeof AVATAR_MIME_TYPES)[number];
  const path = `${uid}/${randomName()}.${EXTENSION[mime]}`;

  // A signed upload url is minted by the storage API under the caller's own JWT,
  // and the eventual PUT is still checked against the INSERT policy — no
  // service-role key is involved anywhere on this path.
  const created = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
  if (created.error) throw created.error;
  const { token } = signedUploadSchema.parse(created.data);

  const uploaded = await supabase.storage.from(BUCKET).uploadToSignedUrl(path, token, file, {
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
