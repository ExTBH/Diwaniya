/**
 * PastPaymentSection — «قسط قديم»: القايد records a member's قسط for a month
 * that is already behind us (e.g. May, before the app, or a closed month someone
 * was left out of).
 *
 * The composition sheet only ever writes the open month, so this is the one door
 * to the past. It goes through `add_past_payment`, which creates a never-opened
 * month as already CLOSED, never marks the row كبير, and fires no notification.
 *
 *   • عليه (owed)  → an unpaid row on a closed month: it lands in متأخرات and is
 *                    collected through the normal claim/confirm flow.
 *   • دافع (paid)  → confirmed now: it counts toward the fund balance from today.
 *
 * The picker offers every past calendar month; the RPC is what refuses the open
 * month (or later) and a never-opened newest month, with a mapped message.
 * Guests are left out of the picker (a ضيف has no قسط; the RPC refuses too).
 * The submit confirms — it writes money history that only SQL can take back.
 */
import { History } from 'lucide-solid';
import { For, Show, createMemo, createResource, createSignal, type Component } from 'solid-js';
import { Button, Card, ConfirmSheet, Segmented } from '~/components/ui';
import { addPastPayment, monthErrorMessage } from '~/features/fund/queries';
import { pastPaymentInputSchema, type PastPaymentInput } from '~/features/fund/schema';
import { fetchMembers } from '~/features/members/queries';
import {
  formatBHD,
  formatMonthYear,
  parseDateOnly,
  toLatinDigits,
  todayInBahrain,
} from '~/lib/format';
import { toast } from '~/lib/toast';

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

// shortcut: only the last 24 months are offered; widen if the group back-fills further.
const MONTHS_BACK = 24;

/** The `YYYY-MM-01` keys of the months before this Bahrain month, newest first. */
function pastMonths(): string[] {
  const [y = 1970, m = 1] = todayInBahrain().split('-').map(Number);
  return Array.from({ length: MONTHS_BACK }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 2 - i, 1));
    return `${String(d.getUTCFullYear())}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  });
}

const monthLabel = (month: string): string => formatMonthYear(parseDateOnly(month));

export interface PastPaymentSectionProps {
  /** What the amount pre-fills with — the group's usual قسط. */
  prefill: number;
}

export const PastPaymentSection: Component<PastPaymentSectionProps> = (props) => {
  const [members] = createResource(fetchMembers);
  const months = pastMonths();
  const roster = createMemo(() => (members.latest ?? []).filter((m) => !m.is_guest));

  const [month, setMonth] = createSignal(months[0] ?? '');
  const [memberId, setMemberId] = createSignal('');
  // The prefill is a starting value, not a binding.
  const [amount, setAmount] = createSignal(String(props.prefill));
  const [paid, setPaid] = createSignal(false);
  const [confirmOpen, setConfirmOpen] = createSignal(false);
  const [errorText, setErrorText] = createSignal<string>();
  /**
   * What the confirm sheet is about, snapshotted when it opens: a save clears the
   * form while the sheet is still animating out. Non-null doubles as the mount latch.
   */
  const [pending, setPending] = createSignal<{ input: PastPaymentInput; name: string } | null>(
    null,
  );

  const parsed = createMemo(() => {
    const raw = toLatinDigits(amount()).trim();
    return pastPaymentInputSchema.safeParse({
      month: month(),
      member_id: memberId(),
      amount: raw === '' ? Number.NaN : Number(raw),
      paid: paid(),
    });
  });

  const memberName = (): string =>
    roster().find((m) => m.id === memberId())?.display_name || 'بدون اسم';

  function onSubmit(e: Event): void {
    e.preventDefault();
    const result = parsed();
    if (!result.success) return;
    setErrorText(undefined);
    setPending({ input: result.data, name: memberName() });
    setConfirmOpen(true);
  }

  /** Throws on failure so the ConfirmSheet stays open with the mapped message. */
  async function save(): Promise<void> {
    const p = pending();
    if (!p) return;
    try {
      await addPastPayment(p.input);
    } catch (err) {
      setErrorText(monthErrorMessage(err));
      throw err;
    }
    toast.success('سجّلنا القسط', p.input.paid ? 'انحسب بالصندوق' : 'صار بالمتأخرات لين يدفعه');
    setMemberId('');
  }

  return (
    <Card>
      <form class="flex flex-col gap-4" onSubmit={onSubmit}>
        <h2 class="text-ink font-heading text-[18px] font-bold">قسط قديم</h2>
        <p class="text-ink-soft text-[12px] leading-relaxed">
          عضو عليه قسط من شهر طاف، أو دفعه قبل التطبيق؟ سجّله هني — ما يوصل أحد تنبيه.
        </p>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink text-[13px] font-bold">أي شهر؟</span>
          <select
            value={month()}
            onChange={(e) => setMonth(e.currentTarget.value)}
            aria-label="شهر القسط"
            class={FIELD_CLASS}
          >
            <For each={months}>{(key) => <option value={key}>{monthLabel(key)}</option>}</For>
          </select>
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink text-[13px] font-bold">منو؟</span>
          <select
            value={memberId()}
            onChange={(e) => setMemberId(e.currentTarget.value)}
            aria-label="العضو"
            class={FIELD_CLASS}
          >
            <option value="" disabled>
              {members.loading ? 'نجيب الأعضاء…' : 'اختار العضو'}
            </option>
            <For each={roster()}>
              {(m) => <option value={m.id}>{m.display_name || 'بدون اسم'}</option>}
            </For>
          </select>
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink text-[13px] font-bold">المبلغ</span>
          <input
            type="number"
            inputmode="decimal"
            min="0"
            step="0.001"
            value={amount()}
            onInput={(e) => setAmount(e.currentTarget.value)}
            dir="ltr"
            class={`${FIELD_CLASS} num text-start`}
            required
          />
        </label>

        <div class="flex flex-col gap-2">
          <span class="text-ink text-[13px] font-bold">دفعه؟</span>
          <Segmented
            ariaLabel="حالة القسط"
            value={paid() ? 'paid' : 'owed'}
            onChange={(v) => setPaid(v === 'paid')}
            options={[
              { value: 'owed', label: 'لا، عليه' },
              { value: 'paid', label: 'إي، دافع' },
            ]}
          />
        </div>

        <Button
          type="submit"
          variant="primary"
          fullWidth
          leadingIcon={History}
          disabled={!parsed().success}
        >
          سجّل القسط
        </Button>
      </form>

      <Show when={pending()}>
        {(p) => (
          <ConfirmSheet
            open={confirmOpen()}
            onOpenChange={setConfirmOpen}
            title="نسجّله؟"
            body={
              <>
                <span class="text-ink font-bold">{p().name}</span> —{' '}
                <span class="num font-bold">{formatBHD(p().input.amount)}</span> عن{' '}
                <span class="num font-bold">{monthLabel(p().input.month)}</span>
                {p().input.paid ? '، ودافعه.' : '، وللحين عليه.'}
              </>
            }
            consequence={
              p().input.paid ? 'ينحسب بالصندوق من اليوم.' : 'يطلع له بالمتأخرات لين يدفعه وتأكده.'
            }
            confirmLabel="سجّله"
            pendingLabel="نسجّل…"
            confirmIcon={History}
            tone="primary"
            errorMessage={errorText()}
            onConfirm={save}
          />
        )}
      </Show>
    </Card>
  );
};
