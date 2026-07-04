/**
 * InviteSection — القايد invites a new member (الدعوات): just an email, plus an
 * optional username. The invited member completes their own profile (name + phone)
 * on first login, and employment is set later via the Members screen toggle — so
 * the invite stays minimal. Calls the inviteMember helper (the service-role
 * invite-member Edge Function). Disabled while pending; inline warm Arabic
 * success/error; clears on success.
 */
import { UserPlus } from 'lucide-solid';
import { type Component, createSignal } from 'solid-js';
import { Button, Card } from '~/components/ui';
import { inviteMember } from '~/features/admin/queries';
import { toast } from '~/lib/toast';
import { AdminField } from './AdminField';

export const InviteSection: Component = () => {
  const [email, setEmail] = createSignal('');
  const [name, setName] = createSignal('');

  const [busy, setBusy] = createSignal(false);

  async function onSubmit(e: Event) {
    e.preventDefault();
    const value = email().trim();
    if (!value) {
      toast.error('دخّل الإيميل أول.');
      return;
    }
    setBusy(true);
    try {
      await inviteMember({
        email: value,
        display_name: name().trim() || undefined,
      });
      toast.success(`دعينا ${value} للديوانية`);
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
          دخّل إيميل العضو بس — هو بيكمّل اسمه ورقمه أول ما يدخل. تقدر تحدّد إذا موظف من صفحة
          الأعضاء.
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
          label="اسم المستخدم (اختياري)"
          value={name()}
          onInput={setName}
          placeholder="مثال: علي"
          disabled={busy()}
        />

        <Button type="submit" variant="primary" fullWidth leadingIcon={UserPlus} disabled={busy()}>
          {busy() ? 'نرسل…' : 'أرسل الدعوة'}
        </Button>
      </form>
    </Card>
  );
};
