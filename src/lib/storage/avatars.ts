/**
 * Avatar storage lifecycle — the avatar-specific half of it.
 *
 * The generic pipeline (validate → compress to WebP → signed upload → mint ONE
 * long-lived url, and the reasoning behind each step) lives in
 * `~/lib/storage/uploadImage` and `~/lib/images/compress`, shared with the meter
 * photos. What stays here is what is actually about avatars: the bucket's limits,
 * the 25 MB pick ceiling, and the folder-ownership consequence below.
 *
 * The bucket (`avatars`) is PRIVATE and is the real enforcement of the 2 MiB cap
 * and the jpeg/png/webp allowlist (see migration 20260831220617_avatar_storage).
 *
 * ## Object key ownership, and the admin case
 *
 * Keys are `<signed-in uid>/<random>.<ext>` — always the CALLER's uid, because
 * storage RLS only permits writing inside your own folder. When القايد uploads a
 * photo for another member the object therefore lives in the ADMIN's folder while
 * the url/key are stored on the TARGET member's row. That is correct and
 * intentional: reads are open to every member, and the only thing tied to the
 * folder is who may delete the object. The one visible consequence is documented on
 * `removeAvatarObject`.
 */
import { z } from 'zod';
import { removeImageObject, uploadImage, validateImageFile } from './uploadImage';

/** The private bucket created in migration 20260831220617_avatar_storage. */
const BUCKET = 'avatars';

/** Mirrors the bucket's server-side `file_size_limit` (2 MiB). */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The ceiling on what a member may PICK, before compression.
 *
 * This is deliberately far above the bucket's 2 MiB, because the file we upload is
 * no longer the file that was picked. A photo straight off a phone camera is
 * routinely 3-6 MB, so checking the raw pick against 2 MiB rejected exactly the
 * pictures members actually have. The real cap is still the bucket's; this only
 * stops us trying to decode something absurd into memory.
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

/** What a successful upload gives the caller to persist onto a profiles row. */
export const uploadedAvatarSchema = z.object({
  /** The long-lived signed download url. Goes into `profiles.avatar_url`. */
  avatar_url: z.string().url(),
  /** The storage object key. Goes into `profiles.avatar_path`. */
  avatar_path: z.string().min(1),
});

export type UploadedAvatar = z.infer<typeof uploadedAvatarSchema>;

/**
 * Client-side pre-check. This is UX politeness, NOT security — the bucket's
 * `file_size_limit` / `allowed_mime_types` are the actual enforcement. Returns a
 * ready-to-toast Bahraini message, or null when the file is fine.
 */
export function validateAvatarFile(file: File): string | null {
  return validateImageFile(file, {
    mimeTypes: AVATAR_MIME_TYPES,
    maxInputBytes: AVATAR_MAX_INPUT_BYTES,
  });
}

/**
 * Validate → compress to WebP → signed upload → mint the single long-lived url.
 *
 * Returns `{ avatar_url, avatar_path }` for the CALLER to persist; this module
 * deliberately does not write to `profiles`, so the same lifecycle serves both
 * self-edit (`updateOwnProfile`) and القايد editing a member (`adminUpdateMember`).
 */
export async function uploadAvatar(file: File): Promise<UploadedAvatar> {
  const invalid = validateAvatarFile(file);
  if (invalid) throw new Error(invalid);

  const { url, path } = await uploadImage(file, {
    bucket: BUCKET,
    mimeTypes: AVATAR_MIME_TYPES,
    maxBytes: AVATAR_MAX_BYTES,
    maxEdge: AVATAR_MAX_EDGE,
    quality: AVATAR_WEBP_QUALITY,
    label: 'avatars',
    tooLargeMessage: 'الصورة كبيرة شوي وما قدرنا نصغّرها — اختر وحدة ثانية.',
  });

  return uploadedAvatarSchema.parse({ avatar_url: url, avatar_path: path });
}

/**
 * Best-effort removal of a storage object. NEVER throws.
 *
 * Two callers, both after the fact:
 *   * the PREVIOUS object, once the new one is durably referenced by the profile
 *     row (order matters — deleting first could leave a member with no photo);
 *   * the JUST-UPLOADED object, when persisting the profile row failed and nothing
 *     references it.
 *
 * One expected failure: a member re-uploading over a photo that القايد uploaded for
 * them — the old object sits in the admin's folder and the DELETE policy is
 * folder-scoped, so it stays. Acceptable; it is bounded by 2 MiB.
 */
export async function removeAvatarObject(path: string): Promise<void> {
  return removeImageObject(BUCKET, path, 'avatars');
}
