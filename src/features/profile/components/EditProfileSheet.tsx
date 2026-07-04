/**
 * EditProfileSheet — the "عدّل ملفك" bottom sheet. A small form (display name,
 * phone, optional avatar url) validated before it crosses the boundary, then
 * `updateOwnProfile` → `refreshProfile` so the auth store (and the profile hero
 * that reads it) updates in place → close.
 *
 * Seeds from the current profile on the rising edge of `open` (programmatic opens
 * don't fire Kobalte's onOpenChange, so we can't rely on that). Name AND phone
 * are required. In `onboarding` mode (first run, incomplete profile) the copy is a
 * welcome and the parent keeps it non-dismissable until it's filled.
 */
import { UserPen } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createEffect, createMemo, createSignal } from 'solid-js';
import { z } from 'zod';
import { Button, Sheet } from '~/components/ui';
import { updateOwnProfile } from '~/features/members/queries';
import type { Profile } from '~/features/members/schema';
import { refreshProfile } from '~/lib/auth';
import { toast } from '~/lib/toast';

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
  save?: (
    target: Profile,
    data: { display_name: string; phone: string; avatar_url: string | null },
  ) => Promise<void>;
  /** Called after a successful save (in self-mode the auth store is already refreshed). */
  onSaved?: () => void;
}

// Form rules: name + phone are both required; avatar url optional.
const editFormSchema = z.object({
  display_name: z.string().trim().min(1).max(60),
  phone: z.string().trim().min(8).max(20),
  avatar_url: z.string().trim().url().nullable(),
});

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

export const EditProfileSheet: Component<EditProfileSheetProps> = (props) => {
  const [name, setName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [avatarUrl, setAvatarUrl] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);

  // Seed from the current profile whenever the sheet transitions to open. This
  // covers programmatic opens (which don't fire Kobalte's onOpenChange).
  let wasOpen = false;
  createEffect(() => {
    const open = props.open;
    if (open && !wasOpen) {
      const p = props.profile;
      setName(p?.display_name ?? '');
      setPhone(p?.phone ?? '');
      setAvatarUrl(p?.avatar_url ?? '');
    }
    wasOpen = open;
  });

  const parsed = createMemo(() =>
    editFormSchema.safeParse({
      display_name: name().trim(),
      phone: phone().trim(),
      avatar_url: avatarUrl().trim() ? avatarUrl().trim() : null,
    }),
  );

  const canSubmit = createMemo(() => parsed().success && !submitting());

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const target = props.profile;
    const result = parsed();
    if (!target || !result.success) {
      toast.error('عبّي اسمك ورقمك قبل لا تحفظ.');
      return;
    }
    setSubmitting(true);
    try {
      if (props.save) {
        // Caller owns persistence (e.g. admin editing another member). Don't
        // refresh the auth store — the target isn't the signed-in user.
        await props.save(target, result.data);
      } else {
        await updateOwnProfile(target.id, result.data);
        // Refresh the auth store so the hero (display_name/avatar) updates in place.
        await refreshProfile();
      }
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

        {/* Avatar url (optional) */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">رابط صورتك (اختياري)</span>
          <input
            type="url"
            inputmode="url"
            dir="ltr"
            value={avatarUrl()}
            onInput={(e) => setAvatarUrl(e.currentTarget.value)}
            placeholder="https://…"
            class={`${FIELD_CLASS} text-end`}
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
