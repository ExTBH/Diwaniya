/**
 * EditProfileSheet — the "عدّل ملفك" bottom sheet. A small form (display name,
 * phone, photo) validated before it crosses the boundary, then `updateOwnProfile`
 * → `refreshProfile` so the auth store (and the profile hero that reads it)
 * updates in place → close.
 *
 * Seeds from the current profile on the rising edge of `open` (programmatic opens
 * don't fire Kobalte's onOpenChange, so we can't rely on that). Name AND phone
 * are required. In `onboarding` mode (first run, incomplete profile) the copy is a
 * welcome and the parent keeps it non-dismissable until it's filled.
 *
 * ## The photo
 *
 * The photo used to be a url the member typed in; it is now a real upload into
 * the private `avatars` bucket. The whole storage lifecycle lives in
 * `~/lib/storage/avatars` and is `import()`-ed on demand, so nothing about
 * storage lands in the initial chunk — the sheet only pulls it when a member
 * actually picks a file or saves a change.
 *
 * Submit order is deliberate and is the thing that keeps a member from ever
 * ending up with no photo:
 *
 *   1. upload the new file (if any) → get `{ avatar_url, avatar_path }`;
 *   2. persist them onto the profile row (self or admin path);
 *   3. ONLY THEN delete the previously-referenced object.
 *
 * If step 2 fails we instead delete the object we just uploaded in step 1 —
 * nothing references it. Both deletes are best-effort: a leaked object is a
 * nuisance, a broken profile is not.
 */
import { Camera, Trash2, UserPen } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { z } from 'zod';
import { Avatar, Button, Sheet } from '~/components/ui';
import { updateOwnProfile } from '~/features/members/queries';
import type { Profile } from '~/features/members/schema';
import { refreshProfile } from '~/lib/auth';
import { toast } from '~/lib/toast';

/** The photo columns a save has to carry, alongside name and phone. */
export interface ProfileEditData {
  display_name: string;
  phone: string;
  /** Legacy external url, or the long-lived signed download url. */
  avatar_url: string | null;
  /** Storage object key, or null when there is no uploaded object. */
  avatar_path: string | null;
}

export interface EditProfileSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The member being edited — used to seed the form and target the update. */
  profile: Profile | null;
  /** First-run mode: welcome copy + the host keeps it open until name+phone are set. */
  onboarding?: boolean;
  /**
   * How to persist the edit. Omit for self-edit (the default: `updateOwnProfile`
   * on the target + `refreshProfile` so the auth store updates in place). Pass it
   * to take over persistence — e.g. القايد editing another member, which calls
   * `adminUpdateMember` and must NOT touch the auth store (it's not the current
   * user). When provided, `refreshProfile` is skipped and `save` runs instead.
   */
  save?: (target: Profile, data: ProfileEditData) => Promise<void>;
  /** Called after a successful save (in self-mode the auth store is already refreshed). */
  onSaved?: () => void;
}

// Form rules: name + phone are both required. The photo isn't part of this — it
// is file state, not text, and is validated by the storage module instead.
const editFormSchema = z.object({
  display_name: z.string().trim().min(1).max(60),
  phone: z.string().trim().min(8).max(20),
});

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

// Mirrors the bucket's allowed_mime_types. Duplicated as a literal rather than
// imported so the storage module stays out of the initial chunk; the storage
// module re-checks it (and the bucket enforces it for real).
const ACCEPT = 'image/jpeg,image/png,image/webp';

function initialOf(name: string): string {
  return name.trim().charAt(0) || '؟';
}

export const EditProfileSheet: Component<EditProfileSheetProps> = (props) => {
  const [name, setName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);

  // Photo state. `pickedFile` is a not-yet-uploaded local file; `previewUrl` is
  // its object url (revoked whenever it's replaced or the sheet is torn down).
  // `removed` is the explicit "شيل الصورة" intent, which is distinct from
  // "didn't touch the photo".
  const [pickedFile, setPickedFile] = createSignal<File | null>(null);
  const [previewUrl, setPreviewUrl] = createSignal<string | null>(null);
  const [removed, setRemoved] = createSignal(false);

  let fileInput: HTMLInputElement | undefined;

  function clearPreview(): void {
    const url = previewUrl();
    if (url) URL.revokeObjectURL(url);
    setPreviewUrl(null);
  }

  onCleanup(clearPreview);

  // Seed from the current profile whenever the sheet transitions to open. This
  // covers programmatic opens (which don't fire Kobalte's onOpenChange).
  let wasOpen = false;
  createEffect(() => {
    const open = props.open;
    if (open && !wasOpen) {
      const p = props.profile;
      setName(p?.display_name ?? '');
      setPhone(p?.phone ?? '');
      clearPreview();
      setPickedFile(null);
      setRemoved(false);
      if (fileInput) fileInput.value = '';
    }
    wasOpen = open;
  });

  const parsed = createMemo(() =>
    editFormSchema.safeParse({ display_name: name().trim(), phone: phone().trim() }),
  );

  const canSubmit = createMemo(() => parsed().success && !submitting());

  /** What the avatar shows right now: the local preview, else the saved photo. */
  const shownSrc = createMemo(() => {
    const preview = previewUrl();
    if (preview) return preview;
    if (removed()) return undefined;
    return props.profile?.avatar_url ?? undefined;
  });

  /** Is there anything to remove — a saved photo or a freshly picked file? */
  const hasPhoto = createMemo(() => Boolean(shownSrc()));

  async function handlePick(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    // Pre-check before we even touch the network. This is UX, not security —
    // the bucket's size/mime limits are the real boundary.
    const { validateAvatarFile } = await import('~/lib/storage/avatars');
    const invalid = validateAvatarFile(file);
    if (invalid) {
      toast.error('ما نقدر ناخذ هالصورة', invalid);
      input.value = '';
      return;
    }

    clearPreview();
    setPickedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setRemoved(false);
  }

  function handleRemovePhoto(): void {
    clearPreview();
    setPickedFile(null);
    setRemoved(true);
    if (fileInput) fileInput.value = '';
  }

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const target = props.profile;
    const result = parsed();
    if (!target || !result.success) {
      toast.error('عبّي اسمك ورقمك قبل لا تحفظ.');
      return;
    }
    setSubmitting(true);

    // The photo the row points at today — the delete candidate once the new one
    // is durably saved.
    const previousPath = target.avatar_path;
    let avatarUrl = target.avatar_url;
    let avatarPath = target.avatar_path;
    // Object keys to clean up after the row is written. Set only once the new
    // state is decided; never deleted before the save lands.
    let staleObject: string | null = null;
    let uploadedObject: string | null = null;

    try {
      const file = pickedFile();
      if (file) {
        // 1. Upload first. The object key is `<signed-in uid>/<random>.<ext>` —
        //    in admin mode that is القايد's own folder, not the target member's,
        //    because storage RLS only permits writes inside your own folder.
        //    Reads are open to every member, so the target's row can point at it
        //    perfectly well; see the docstring in ~/lib/storage/avatars.
        const { uploadAvatar } = await import('~/lib/storage/avatars');
        const uploaded = await uploadAvatar(file);
        avatarUrl = uploaded.avatar_url;
        avatarPath = uploaded.avatar_path;
        uploadedObject = uploaded.avatar_path;
        staleObject = previousPath;
      } else if (removed()) {
        avatarUrl = null;
        avatarPath = null;
        staleObject = previousPath;
      }

      const data: ProfileEditData = {
        display_name: result.data.display_name,
        phone: result.data.phone,
        avatar_url: avatarUrl,
        avatar_path: avatarPath,
      };

      try {
        // 2. Persist. Only after this does the new object have a durable referent.
        if (props.save) {
          // Caller owns persistence (e.g. admin editing another member). Don't
          // refresh the auth store — the target isn't the signed-in user.
          await props.save(target, data);
        } else {
          await updateOwnProfile(target.id, data);
          // Refresh the auth store so the hero (display_name/avatar) updates in place.
          await refreshProfile();
        }
      } catch (err) {
        // The row didn't move, so nothing references what we just uploaded —
        // take it back out rather than leaking it.
        if (uploadedObject) {
          const { removeAvatarObject } = await import('~/lib/storage/avatars');
          await removeAvatarObject(uploadedObject);
        }
        throw err;
      }

      // 3. The old photo is now unreferenced — best effort, never fatal.
      if (staleObject && staleObject !== avatarPath) {
        const { removeAvatarObject } = await import('~/lib/storage/avatars');
        await removeAvatarObject(staleObject);
      }

      clearPreview();
      setPickedFile(null);
      setRemoved(false);
      props.onSaved?.();
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.onboarding ? 'كمّل ملفك' : 'عدّل ملفك'}
    >
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        <Show when={props.onboarding}>
          <p class="text-ink-soft text-[13px] leading-relaxed">
            هلا فيك بالديوانية 👋 عبّي اسمك ورقمك عشان الربع يعرفونك.
          </p>
        </Show>

        {/* Photo — tap the avatar (or the button under it) to open the picker. */}
        <div class="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => fileInput?.click()}
            class="relative rounded-full"
            aria-label="بدّل صورتك"
          >
            <Avatar size="lg" src={shownSrc()} initials={initialOf(name())} ring="default" />
            <span
              aria-hidden="true"
              class="bg-maroon text-on-maroon absolute bottom-0 inline-flex items-center justify-center rounded-full p-[6px] text-[14px]"
              style={{ 'inset-inline-end': '0' }}
            >
              <Camera size="1em" />
            </span>
          </button>

          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            class="hidden"
            onChange={(e) => void handlePick(e)}
          />

          <div class="flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileInput?.click()}
              class="text-maroon min-h-[44px] text-[12px] font-bold"
            >
              <Show when={hasPhoto()} fallback="ضيف صورتك">
                بدّل الصورة
              </Show>
            </button>
            <Show when={hasPhoto()}>
              <button
                type="button"
                onClick={handleRemovePhoto}
                class="text-danger inline-flex min-h-[44px] items-center gap-1 text-[12px] font-bold"
              >
                <Trash2 size="1em" aria-hidden="true" />
                شيل الصورة
              </button>
            </Show>
          </div>
          <p class="text-ink-soft text-center text-[11px]">JPG أو PNG أو WebP، وأقل من ٢ ميجا.</p>
        </div>

        {/* Display name */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شو اسمك؟</span>
          <input
            type="text"
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            placeholder="اسمك بين الربع"
            maxLength={60}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* Phone — required */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">رقمك</span>
          <input
            type="tel"
            inputmode="tel"
            dir="ltr"
            value={phone()}
            onInput={(e) => setPhone(e.currentTarget.value)}
            placeholder="٣٣٠٠٠٠٠٠"
            maxLength={20}
            class={`${FIELD_CLASS} num text-end`}
            required
          />
        </label>

        <Button
          variant="gold"
          type="submit"
          fullWidth
          leadingIcon={UserPen}
          disabled={!canSubmit()}
        >
          <Show when={!submitting()} fallback="نحفظ…">
            {props.onboarding ? 'يلا نبدأ' : 'احفظ التعديلات'}
          </Show>
        </Button>
      </form>
    </Sheet>
  );
};
