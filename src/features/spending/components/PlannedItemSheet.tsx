/**
 * PlannedItemSheet — «ضيف مخطط» (القايد only).
 *
 * The path that did not exist: until now a planned item could ONLY appear as a side
 * effect of a طلب crossing its approval threshold, so the list's empty state was a
 * literal description of the only way in. القايد can now put something on the plan
 * directly — with a due date, which is what makes rent expressible at all.
 *
 * One sheet, two outcomes, chosen by the «يتكرر» switch:
 *   • off → one `planned_spending` row (optionally dated);
 *   • on  → a `recurring_spending` DEFINITION, then the generator runs immediately
 *     so its first occurrence appears now instead of at tomorrow's 10:05 cron.
 *
 * The switch changes what is being created, not a property of one thing, which is
 * why the fields below it change with it. That is deliberate: the alternative — a
 * `recurring` flag on the item itself — would make one row mean both «هذا الشهر»
 * and «كل شهر».
 */
import { CalendarPlus } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Button, InputGroup, Segmented, Sheet, Switch } from '~/components/ui';
import { toArabicDigits, toLatinDigits, todayDateOnly } from '~/lib/format';
import { toast } from '~/lib/toast';
import { addPlannedSpending, createRecurringSpending, generatePlannedSpending } from '../queries';
import {
  SPENDING_CATEGORIES,
  SPENDING_CATEGORY_LABELS,
  plannedSpendingInsertSchema,
  recurringSpendingInsertSchema,
  type RecurringFrequency,
  type SpendingCategory,
} from '../schema';

export interface PlannedItemSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful create so the host can refetch both lists. */
  onCreated?: () => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

const FREQUENCY_OPTIONS = [
  { value: 'monthly', label: 'كل شهر' },
  { value: 'yearly', label: 'كل سنة' },
];

/** Arabic month names, indexed 1–12 to match `month_of_year`. */
const MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

export const PlannedItemSheet: Component<PlannedItemSheetProps> = (props) => {
  const [title, setTitle] = createSignal('');
  const [amount, setAmount] = createSignal('');
  const [category, setCategory] = createSignal<SpendingCategory>('other');
  const [dueDate, setDueDate] = createSignal('');
  const [recurring, setRecurring] = createSignal(false);
  const [frequency, setFrequency] = createSignal<RecurringFrequency>('monthly');
  const [monthday, setMonthday] = createSignal('1');
  const [monthOfYear, setMonthOfYear] = createSignal('1');
  const [leadDays, setLeadDays] = createSignal('3');
  const [submitting, setSubmitting] = createSignal(false);

  function reset(): void {
    setTitle('');
    setAmount('');
    setCategory('other');
    setDueDate('');
    setRecurring(false);
    setFrequency('monthly');
    setMonthday('1');
    setMonthOfYear('1');
    setLeadDays('3');
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  const parsedOnce = createMemo(() =>
    plannedSpendingInsertSchema.safeParse({
      title: title().trim(),
      est_cost: Number(amount()),
      category: category(),
      due_date: dueDate() === '' ? null : dueDate(),
    }),
  );

  const parsedRecurring = createMemo(() =>
    recurringSpendingInsertSchema.safeParse({
      title: title().trim(),
      amount: Number(amount()),
      category: category(),
      frequency: frequency(),
      monthday: Number(toLatinDigits(monthday())),
      month_of_year: frequency() === 'yearly' ? Number(toLatinDigits(monthOfYear())) : null,
      lead_days: Number(toLatinDigits(leadDays())),
      starts_on: todayDateOnly(),
    }),
  );

  const canSubmit = createMemo(
    () => (recurring() ? parsedRecurring().success : parsedOnce().success) && !submitting(),
  );

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (recurring()) {
        const result = parsedRecurring();
        if (!result.success) {
          toast.error('عبّي الاسم والمبلغ والموعد قبل لا تحفظ.');
          return;
        }
        await createRecurringSpending(result.data);
        // Generate now, so the first occurrence is on the list before the user
        // closes the sheet. Idempotent and admin-gated server-side; a failure here
        // only means "appears tomorrow morning", so it is not fatal to the create.
        try {
          await generatePlannedSpending();
        } catch (err) {
          console.warn('[spending] could not generate the first occurrence now', err);
        }
        toast.success('سجّلناها', 'بتطلع لك كل موعدها');
      } else {
        const result = parsedOnce();
        if (!result.success) {
          toast.error('عبّي الاسم والمبلغ قبل لا تحفظ.');
          return;
        }
        await addPlannedSpending(result.data);
        toast.success('ضفناها للمخطط');
      }
      props.onCreated?.();
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="ضيف مخطط">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شنو الشي؟</span>
          <InputGroup
            value={title()}
            onInput={setTitle}
            placeholder="مثال: إيجار الديوانية"
            aria-label="اسم المخطط"
          />
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">كم المبلغ؟ (د.ب)</span>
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

        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">التصنيف</span>
          <div class="flex flex-wrap gap-2">
            <For each={SPENDING_CATEGORIES}>
              {(cat) => {
                const active = (): boolean => category() === cat;
                return (
                  <button
                    type="button"
                    onClick={() => setCategory(cat)}
                    aria-pressed={active()}
                    class={[
                      'rounded-pill font-body inline-flex min-h-[44px] items-center justify-center px-[18px] py-[9px] text-[12.5px] leading-none font-bold transition-colors',
                      active() ? 'bg-maroon text-on-maroon' : 'bg-chip text-maroon',
                    ].join(' ')}
                  >
                    {SPENDING_CATEGORY_LABELS[cat]}
                  </button>
                );
              }}
            </For>
          </div>
        </div>

        {/* The switch decides WHAT is being created, not a property of one thing —
            see the module docstring. */}
        <div class="rounded-card border-line bg-surface flex items-start justify-between gap-3 border p-[12px_14px]">
          <span class="flex flex-col gap-0.5">
            <span class="text-ink text-[13px] font-bold">يتكرر</span>
            <span class="text-ink-soft text-[11px] font-medium">
              فواتير ترد كل شهر أو كل سنة — نطلّعها لك بروحها قبل موعدها.
            </span>
          </span>
          <Switch checked={recurring()} onChange={setRecurring} ariaLabel="يتكرر" />
        </div>

        {/* One-off → an optional date. Undated means «متى ما صار». */}
        <Show when={!recurring()}>
          <label class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">متى مستحقة؟ (اختياري)</span>
            <input
              type="date"
              value={dueDate()}
              onInput={(e) => setDueDate(e.currentTarget.value)}
              aria-label="تاريخ الاستحقاق"
              class={FIELD_CLASS}
            />
          </label>
        </Show>

        {/* Recurring → the schedule. */}
        <Show when={recurring()}>
          <div class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">كل متى؟</span>
            <Segmented
              options={FREQUENCY_OPTIONS}
              value={frequency()}
              onChange={(v) => setFrequency(v as RecurringFrequency)}
              ariaLabel="تكرار الفاتورة"
            />
          </div>

          <Show when={frequency() === 'yearly'}>
            <label class="flex flex-col gap-1.5">
              <span class="text-ink-soft text-[12px] font-bold">أي شهر؟</span>
              <select
                value={monthOfYear()}
                onChange={(e) => setMonthOfYear(e.currentTarget.value)}
                aria-label="شهر السنة"
                class={FIELD_CLASS}
              >
                <For each={MONTHS}>
                  {(name, index) => <option value={String(index() + 1)}>{name}</option>}
                </For>
              </select>
            </label>
          </Show>

          <label class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">أي يوم بالشهر؟ (١–٣١)</span>
            <InputGroup
              value={monthday()}
              onInput={setMonthday}
              sanitize={(raw) => toLatinDigits(raw).replace(/\D/g, '').slice(0, 2)}
              inputmode="numeric"
              dir="ltr"
              aria-label="يوم الشهر"
            />
            <span class="text-ink-soft text-[11px] font-medium">
              لو حطيت ٢٩ أو ٣٠ أو ٣١، الشهر القصير بيوخذ آخر يوم فيه.
            </span>
          </label>

          <label class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">نذكّرك قبلها بكم يوم؟</span>
            <InputGroup
              value={leadDays()}
              onInput={setLeadDays}
              sanitize={(raw) => toLatinDigits(raw).replace(/\D/g, '').slice(0, 2)}
              inputmode="numeric"
              dir="ltr"
              aria-label="أيام التنبيه"
            />
            <span class="text-ink-soft text-[11px] font-medium">
              بتطلع بالقايمة وينبهونك قبلها بـ {toArabicDigits(leadDays() || '٠')} أيام.
            </span>
          </label>
        </Show>

        <Button
          variant="gold"
          type="submit"
          fullWidth
          leadingIcon={CalendarPlus}
          disabled={!canSubmit()}
        >
          <Show when={!submitting()} fallback="نحفظ…">
            حفظ
          </Show>
        </Button>
      </form>
    </Sheet>
  );
};
