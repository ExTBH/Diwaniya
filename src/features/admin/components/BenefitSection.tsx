/**
 * BenefitSection — القايد editing of the payment details (تفاصيل الدفع): the
 * collector name, IBAN, and Benefit phone that members see in the Pay sheet.
 * Bound to controlled signals seeded from the loaded config; saves only changed
 * fields via updateDiwaniya, then asks the parent to refetch. Blank fields are
 * stored as null. Success/error inline in warm Arabic.
 */
import { type Component, createSignal } from 'solid-js';
import { Button, Card } from '~/components/ui';
import { updateDiwaniya } from '~/features/fund/queries';
import type { Diwaniya, DiwaniyaUpdate } from '~/features/fund/schema';
import { toast } from '~/lib/toast';
import { AdminField } from './AdminField';

export interface BenefitSectionProps {
  config: Diwaniya;
  onSaved: () => void | Promise<unknown>;
}

/** Trimmed string or null when blank — matches the nullable DB columns. */
function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export const BenefitSection: Component<BenefitSectionProps> = (props) => {
  const [name, setName] = createSignal(props.config.benefit_collector_name ?? '');
  const [iban, setIban] = createSignal(props.config.benefit_iban ?? '');
  const [phone, setPhone] = createSignal(props.config.benefit_phone ?? '');

  const [busy, setBusy] = createSignal(false);

  async function onSubmit(e: Event) {
    e.preventDefault();

    const nextName = orNull(name());
    const nextIban = orNull(iban());
    const nextPhone = orNull(phone());

    const next: DiwaniyaUpdate = {};
    if (nextName !== props.config.benefit_collector_name) next.benefit_collector_name = nextName;
    if (nextIban !== props.config.benefit_iban) next.benefit_iban = nextIban;
    if (nextPhone !== props.config.benefit_phone) next.benefit_phone = nextPhone;

    if (Object.keys(next).length === 0) {
      toast.success('حفظنا تفاصيل الدفع');
      return;
    }

    setBusy(true);
    try {
      await updateDiwaniya(next);
      await props.onSaved();
      toast.success('حفظنا تفاصيل الدفع');
    } catch {
      toast.error('ما قدرنا نحفظ تفاصيل الدفع. جرّب مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form class="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)}>
        <header class="flex flex-col gap-1">
          <h2 class="text-ink font-heading text-[18px] font-bold">تفاصيل الدفع</h2>
          <p class="text-ink-soft text-[11px]">هاي اللي تبيّن للأعضاء وهم يدفعون.</p>
        </header>

        <AdminField
          label="اسم المستلم"
          value={name()}
          onInput={(v) => setName(v)}
          placeholder="مثال: أبو محمد"
          disabled={busy()}
        />
        <AdminField
          label="رقم الآيبان (IBAN)"
          value={iban()}
          onInput={(v) => setIban(v)}
          placeholder="BH00 0000 0000 0000 0000 00"
          ltr
          disabled={busy()}
        />
        <AdminField
          label="رقم بنفت (Benefit)"
          value={phone()}
          onInput={(v) => setPhone(v)}
          type="tel"
          inputmode="tel"
          placeholder="٣٣٣٣٣٣٣٣"
          ltr
          disabled={busy()}
        />

        <Button type="submit" variant="primary" fullWidth disabled={busy()}>
          {busy() ? 'نحفظ…' : 'احفظ التفاصيل'}
        </Button>
      </form>
    </Card>
  );
};
