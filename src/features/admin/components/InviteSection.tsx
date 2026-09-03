/**
 * InviteSection — القايد invites a new member (الدعوات): email + display name,
 * BOTH required. The name is required so the invitee never appears nameless in
 * the roster before their first login (they can still rename themselves later);
 * phone/employment come later via the profile + Members screen toggle. Calls
 * the inviteMember helper (the service-role invite-member Edge Function).
 * The member is created with a CONFIRMED email and is mailed a live login code,
 * so "invite" is complete in one step. Re-inviting an existing member resends
 * that code — and repairs anyone left unconfirmed by the earlier invite bug.
 * Disabled while pending; inline warm Arabic success/error; clears on success.
 *
 * It also lists the invites that have not been taken up yet — members with
 * `has_entered = false` — each with «ألغِ الدعوة». Revoking lives HERE, next to
 * inviting, because that is where القايد is when they realise they mistyped an
 * address or invited the wrong person. The members list has the same power under
 * «شيله», but nobody thinks of an unopened invite as a member to remove.
 *
 * Under the hood a revoke IS `removeMember`: an invite provisions a real profile
 * immediately, so there is no separate invite object to cancel — deleting the
 * account is the cancellation, and it marks the ledger row 'revoked'. That is
 * safe precisely because these members have never entered, so they cannot have
 * authored anything that a delete would orphan.
 */
import { MailX, UserPlus } from 'lucide-solid';
import { For, Show, type Component, createSignal } from 'solid-js';
import { Button, Card, Sheet } from '~/components/ui';
import { createListResource } from '~/lib/data';
import { inviteMember, removeMember } from '~/features/admin/queries';
import { fetchPendingInvites } from '~/features/members/queries';
import type { Profile } from '~/features/members/schema';
import { toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import { AdminField } from './AdminField';

/** Display name with a fallback — an invitee may not have set one yet. */
function inviteeName(p: Profile): string {
  return p.display_name.trim() || 'عضو معزوم';
}

export const InviteSection: Component = () => {
  const [email, setEmail] = createSignal('');
  const [name, setName] = createSignal('');

  const [busy, setBusy] = createSignal(false);

  // The invites nobody has taken up yet. A list resource so revoking one drops
  // THAT row and nothing else — this read used to sit outside any local
  // boundary, so its refetch re-suspended the whole admin route.
  const pending = createListResource(fetchPendingInvites);

  // Revoke flow: pick one, confirm in a bottom sheet, then removeMember.
  const [revokeTarget, setRevokeTarget] = createSignal<Profile | null>(null);
  const [revoking, setRevoking] = createSignal(false);

  async function handleRevoke(): Promise<void> {
    const target = revokeTarget();
    if (!target || revoking()) return;
    setRevoking(true);
    try {
      await removeMember({ user_id: target.id });
      toast.success(`ألغينا دعوة ${inviteeName(target)}`);
      setRevokeTarget(null);
      pending.remove(target.id);
    } catch {
      toast.error('ما قدرنا نلغي الدعوة. جرّب مرة ثانية.');
    } finally {
      setRevoking(false);
    }
  }

  async function onSubmit(e: Event) {
    e.preventDefault();
    const value = email().trim();
    const displayName = name().trim();
    if (!value) {
      toast.error('دخّل الإيميل أول.');
      return;
    }
    if (!displayName) {
      toast.error('دخّل اسم العضو بعد — عشان ما يطلع بدون اسم.');
      return;
    }
    setBusy(true);
    try {
      const { mailed } = await inviteMember({
        email: value,
        display_name: displayName,
      });
      void pending.refresh();
      if (mailed) {
        toast.show(`دعينا ${displayName} للديوانية`, 'success', 'وصله رمز دخول على إيميله.');
      } else {
        // The account exists and works; only the mail failed. Say exactly that,
        // so القايد resends instead of re-adding.
        toast.show(
          `ضفنا ${displayName}`,
          'info',
          'بس ما قدرنا نرسل له الرمز — اضغط دعوة مرة ثانية عشان نعيد الإرسال.',
        );
      }
      setEmail('');
      setName('');
    } catch {
      toast.error('ما قدرنا نرسل الدعوة. تأكد من الإيميل وحاول مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form class="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)}>
        <h2 class="text-ink font-heading text-[18px] font-bold">الدعوات</h2>
        <p class="text-ink-soft text-[12px] leading-relaxed">
          دخّل إيميل العضو واسمه — يقدر يغيّر اسمه ويكمّل رقمه أول ما يدخل. تقدر تحدّد إذا موظف من
          صفحة الأعضاء.
        </p>

        <AdminField
          label="الإيميل"
          value={email()}
          onInput={(v) => setEmail(v)}
          type="email"
          inputmode="email"
          placeholder="you@example.com"
          ltr
          disabled={busy()}
        />
        <AdminField
          label="اسم العضو"
          value={name()}
          onInput={setName}
          placeholder="مثال: علي"
          disabled={busy()}
        />

        <Button type="submit" variant="primary" fullWidth leadingIcon={UserPlus} disabled={busy()}>
          {busy() ? 'نرسل…' : 'أرسل الدعوة'}
        </Button>

        {/* Invites nobody has opened yet — the only ones worth revoking. The
            section has no skeleton and no error surface on purpose: this is a
            secondary list under a form that works without it, so it simply isn't
            there until it loads, and a failed load costs the form nothing. */}
        <pending.Section skeleton={null} error={() => null}>
          <Show when={pending.rows().length > 0}>
            <div class="border-line flex flex-col gap-2 border-t pt-4">
              <span class="text-ink text-[13px] font-bold">
                دعوات ما انفتحت ({toArabicDigits(pending.rows().length)})
              </span>
              <p class="text-ink-soft text-[11px] leading-relaxed">
                هؤلاء انرسلت لهم دعوة وما دشّوا بعد. تقدر تعيد الإرسال بنفس الإيميل، أو تلغي الدعوة.
              </p>
              <For each={pending.rows()}>
                {(invitee) => (
                  <div class="border-line bg-surface rounded-button flex items-center justify-between gap-2 border px-3 py-2">
                    <span class="text-ink min-w-0 flex-1 truncate text-[13px] font-bold">
                      {inviteeName(invitee)}
                    </span>
                    <button
                      type="button"
                      aria-label={`ألغِ دعوة ${inviteeName(invitee)}`}
                      disabled={busy() || revoking()}
                      onClick={() => setRevokeTarget(invitee)}
                      class="text-danger rounded-pill inline-flex min-h-[44px] shrink-0 items-center gap-1.5 px-3 text-[12px] font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                      style={{ 'background-color': 'var(--danger-fill)' }}
                    >
                      <MailX size="1.1em" aria-hidden="true" />
                      ألغِ الدعوة
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </pending.Section>
      </form>

      {/* Revoke confirmation. Deliberately calmer than the members-list remove
          sheet: nothing of theirs is being destroyed, because they never got in. */}
      <Sheet
        open={revokeTarget() !== null}
        onOpenChange={(open) => {
          if (!open && !revoking()) setRevokeTarget(null);
        }}
        title="تلغي الدعوة؟"
      >
        <Show when={revokeTarget()}>
          {(target) => (
            <div class="flex flex-col gap-4 pb-2">
              <p class="text-ink text-[14px] leading-relaxed">
                بنلغي دعوة <span class="font-bold">{inviteeName(target())}</span> وينحذف حسابه — ما
                دش الديوانية أصلاً، فما بيضيع شي. تقدر تدعوه مرة ثانية بأي وقت.
              </p>
              <Button
                variant="secondary"
                fullWidth
                leadingIcon={MailX}
                disabled={revoking()}
                onClick={() => void handleRevoke()}
                class="!border-danger/30 !text-danger"
              >
                {revoking() ? 'نلغي…' : 'إي، ألغِ الدعوة'}
              </Button>
              <Button
                variant="secondary"
                fullWidth
                disabled={revoking()}
                onClick={() => setRevokeTarget(null)}
              >
                لا، خلّها
              </Button>
            </div>
          )}
        </Show>
      </Sheet>
    </Card>
  );
};
