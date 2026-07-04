/**
 * LogSpendingSheet — the "سجّل مصروف" bottom sheet. A small form (title, amount,
 * category, date, optional note) validated against `spendingInsertSchema` before
 * it crosses the boundary, then `logSpending` → close + notify the caller to
 * refetch. Exported so the shell's CreateSheet can reuse the exact same flow.
 *
 * Presentational + self-contained: it owns its form state and the submit call,
 * and reports the logged row up via `onLogged` so the host screen can reconcile
 * its resources. The host owns Suspense / ErrorBoundary for the *list*; logging
 * is a one-shot mutation with inline pending + error state.
 */
import { CalendarDays, Check } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createResource, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { fetchMembers } from '~/features/members/queries';
import { useAuth } from '~/lib/auth';
import { formatDate } from '~/lib/format';
import { toast } from '~/lib/toast';
import { logSpending } from '../queries';
import {
  SPENDING_CATEGORIES,
  SPENDING_CATEGORY_LABELS,
  spendingInsertSchema,
  type SpendingCategory,
  type Spending,
  type SpendingInsert,
} from '../schema';

export interface LogSpendingSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-logged row after a successful insert. */
  onLogged?: (row: Spending) => void;
}

/** Today's date as a `YYYY-MM-DD` string (local), the default `spent_on`. */
function today(): string {
  const now = new Date();
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

export const LogSpendingSheet: Component<LogSpendingSheetProps> = (props) => {
  const auth = useAuth();
  const [title, setTitle] = createSignal('');
  const [amount, setAmount] = createSignal('');
  const [category, setCategory] = createSignal<SpendingCategory>('food');
  const [spentOn, setSpentOn] = createSignal(today());
  const [note, setNote] = createSignal('');
  // Who actually paid. Defaults to the current user; an admin may pick any member.
  const [payerId, setPayerId] = createSignal(auth.profile()?.id ?? '');
  const [submitting, setSubmitting] = createSignal(false);

  // Member list for the payer selector. While loading we keep the current user.
  const [members] = createResource(fetchMembers);

  // Keep the default payer in sync once the profile resolves (auth may still be
  // loading when this sheet first mounts).
  createEffect(() => {
    const me = auth.profile()?.id;
    if (me && !payerId()) setPayerId(me);
  });

  /** Reset every field to its default — called after a successful log + on open. */
  function reset(): void {
    setTitle('');
    setAmount('');
    setCategory('food');
    setSpentOn(today());
    setNote('');
    setPayerId(auth.profile()?.id ?? '');
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  const parsed = createMemo(() => {
    const candidate: Partial<SpendingInsert> = {
      title: title().trim(),
      amount: Number(amount()),
      category: category(),
      spent_on: spentOn(),
      payer_id: payerId() || null,
      note: note().trim() ? note().trim() : null,
    };
    return spendingInsertSchema.safeParse(candidate);
  });

  const canSubmit = createMemo(() => parsed().success && !submitting());

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success) {
      toast.error('عبّي العنوان والمبلغ عدل قبل لا تسجّل.');
      return;
    }
    setSubmitting(true);
    try {
      const row = await logSpending(result.data);
      props.onLogged?.(row);
      props.onOpenChange(false);
      toast.success('سجّلنا المصروف');
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="سجّل مصروف">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Title */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">على شو صرفنا؟</span>
          <input
            type="text"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="مثال: عشاء الجمعة"
            maxLength={120}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* Amount */}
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
            required
          />
        </label>

        {/* Payer — مين دفع؟ (defaults to current user; admin may pick anyone) */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">مين دفع؟</span>
          <select
            value={payerId()}
            onChange={(e) => setPayerId(e.currentTarget.value)}
            dir="rtl"
            class={`${FIELD_CLASS} min-h-[44px]`}
          >
            <For each={members() ?? []}>
              {(m) => <option value={m.id}>{m.display_name}</option>}
            </For>
          </select>
        </label>

        {/* Category — chips */}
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

        {/* Date — Arabic display row with a transparent native picker overlaid on
            top so tapping anywhere opens the OS date picker without overflow. */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">التاريخ</span>
          <div
            class={`${FIELD_CLASS} relative box-border flex min-h-[44px] min-w-0 items-center justify-between gap-2 overflow-hidden`}
          >
            <span class="num text-ink truncate text-[14px] font-medium">
              {formatDate(new Date(spentOn() + 'T00:00:00'))}
            </span>
            <CalendarDays class="text-ink-soft size-[1em] shrink-0" aria-hidden="true" />
            <input
              type="date"
              value={spentOn()}
              onInput={(e) => setSpentOn(e.currentTarget.value)}
              aria-label="التاريخ"
              class="absolute inset-0 h-full w-full opacity-0"
              required
            />
          </div>
        </label>

        {/* Note (optional) */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">ملاحظة (اختياري)</span>
          <textarea
            value={note()}
            onInput={(e) => setNote(e.currentTarget.value)}
            placeholder="تفاصيل زيادة..."
            maxLength={500}
            rows={2}
            class={`${FIELD_CLASS} resize-none`}
          />
        </label>

        <Button variant="gold" type="submit" fullWidth leadingIcon={Check} disabled={!canSubmit()}>
          <Show when={!submitting()} fallback="نسجّل المصروف…">
            سجّل
          </Show>
        </Button>

        <p class="text-ink-soft text-center text-[11px]">
          بيطلع إن اللي اخترته هو اللي دفع عنه من صندوق الشهر 🤝
        </p>
      </form>
    </Sheet>
  );
};
