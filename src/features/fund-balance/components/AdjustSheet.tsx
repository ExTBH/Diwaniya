/**
 * AdjustSheet — «عدّل الصندوق» (القايد only): money into or out of the fund that is
 * neither a قسط nor a صرف — a donation, a withdrawal, the cash from before the
 * app. Which way (Segmented), how much, WHY (required — an adjustment nobody can
 * explain is exactly what a shared fund cannot have), and the day it moved.
 *
 * Validated with `fundAdjustmentInsertSchema` before it crosses the boundary, so a
 * mistake is an Arabic line under the form rather than a constraint name. RLS is
 * what actually keeps a member out; this sheet is only ever opened for القايد.
 *
 * Default-exported so /money can `lazy(() => import(...))` it: nobody but القايد
 * opens it, so nobody else downloads it.
 */
import { CircleMinus, CirclePlus } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createEffect, createMemo, createSignal, on } from 'solid-js';
import { Button, InputGroup, Segmented, Sheet } from '~/components/ui';
import { toLatinDigits, todayInBahrain } from '~/lib/format';
import { toast } from '~/lib/toast';
import { addAdjustment } from '../queries';
import {
  fundAdjustmentInsertSchema,
  type FundAdjustment,
  type FundAdjustmentDirection,
} from '../schema';

export interface AdjustSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After a successful insert — the host refreshes the balance and the history. */
  onSaved: (row: FundAdjustment) => void;
}

const DIRECTION_OPTIONS = [
  { value: 'in', label: 'دخل الصندوق' },
  { value: 'out', label: 'طلع من الصندوق' },
];

// Same field treatment as the other create sheets (LogSpendingSheet, CreateChoreSheet).
const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

const AdjustSheet: Component<AdjustSheetProps> = (props) => {
  const [direction, setDirection] = createSignal<FundAdjustmentDirection>('in');
  const [amount, setAmount] = createSignal('');
  const [note, setNote] = createSignal('');
  // Bahrain's today, not the device's: the DB refuses a day after it.
  const [happenedOn, setHappenedOn] = createSignal(todayInBahrain());
  const [touched, setTouched] = createSignal(false);
  const [submitting, setSubmitting] = createSignal(false);

  function reset(): void {
    setDirection('in');
    setAmount('');
    setNote('');
    setHappenedOn(todayInBahrain());
    setTouched(false);
  }

  // The host opens this sheet by prop, so start every opening from a clean form.
  createEffect(
    on(
      () => props.open,
      (open) => {
        if (open) reset();
      },
    ),
  );

  const parsed = createMemo(() => {
    const raw = toLatinDigits(amount()).trim();
    return fundAdjustmentInsertSchema.safeParse({
      direction: direction(),
      amount: raw === '' ? Number.NaN : Number(raw),
      note: note(),
      happened_on: happenedOn(),
    });
  });

  /** The first thing wrong, in the group's words — shown once they've tried to save. */
  const problem = (): string | undefined => {
    const result = parsed();
    if (result.success) return undefined;
    const issue = result.error.issues[0];
    if (issue?.path[0] === 'amount') return 'المبلغ لازم يكون أكثر من صفر';
    if (issue?.path[0] === 'happened_on') {
      return happenedOn() > todayInBahrain() ? 'ما يصير يوم بعد اليوم' : 'اختار اليوم';
    }
    return issue?.message;
  };

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    setTouched(true);
    const result = parsed();
    if (!result.success || submitting()) return;
    setSubmitting(true);
    try {
      const row = await addAdjustment(result.data);
      props.onSaved(row);
      toast.success(
        'سجّلناها',
        row.direction === 'in' ? 'زاد الصندوق' : 'نقص الصندوق، والسبب مكتوب للكل',
      );
      props.onOpenChange(false);
    } catch (err) {
      // The DB's own date guard (a stale form left open past midnight).
      const message =
        err !== null && typeof err === 'object' && 'message' in err ? String(err.message) : '';
      toast.error(
        message.includes('after today') ? 'ما يصير يوم بعد اليوم' : 'ما زبطت، حاول مرة ثانية.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="عدّل الصندوق">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)} novalidate>
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">الفلوس</span>
          <Segmented
            options={DIRECTION_OPTIONS}
            value={direction()}
            onChange={(v) => setDirection(v as FundAdjustmentDirection)}
            ariaLabel="دخلت ولا طلعت"
          />
        </div>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">المبلغ (د.ب)</span>
          <input
            type="number"
            inputmode="decimal"
            min="0"
            step="0.001"
            value={amount()}
            onInput={(e) => setAmount(e.currentTarget.value)}
            placeholder="٠٫٠٠٠"
            dir="ltr"
            class={`${FIELD_CLASS} num text-start`}
            aria-label="المبلغ"
          />
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">ليش؟</span>
          <InputGroup
            value={note()}
            onInput={setNote}
            placeholder="مثال: فلوس الصندوق من قبل التطبيق"
            aria-label="السبب"
          />
          <span class="text-ink-soft text-[11px] font-medium">الكل بيشوف السبب في السجل.</span>
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">متى؟</span>
          <input
            type="date"
            value={happenedOn()}
            max={todayInBahrain()}
            onInput={(e) => setHappenedOn(e.currentTarget.value)}
            aria-label="تاريخ الحركة"
            class={FIELD_CLASS}
          />
        </label>

        <Show when={touched() && problem()}>
          {(message) => <p class="text-danger text-[12px] font-bold">{message()}</p>}
        </Show>

        <Button
          variant="gold"
          type="submit"
          fullWidth
          leadingIcon={direction() === 'in' ? CirclePlus : CircleMinus}
          disabled={submitting()}
        >
          <Show when={!submitting()} fallback="نسجّل…">
            سجّلها
          </Show>
        </Button>
      </form>
    </Sheet>
  );
};

export default AdjustSheet;
