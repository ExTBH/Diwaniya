/**
 * MarkPurchasedSheet — the planned → purchased flow. Opened from a planned item's
 * "اشتريته" button. Prefills a spending input from the planned row (title,
 * amount = est_cost, today) and lets the member confirm the final amount + pick a
 * category, then `markPlannedPurchased` logs the actual expense AND flips the
 * planned item to 'purchased'. The host refetches both lists via `onPurchased`.
 *
 * The mutation is two non-atomic steps server-side (see queries.markPlannedPurchased);
 * here we keep a single pending flag and a warm error so a failed second step
 * surfaces a retry rather than a silent half-success.
 */
import { Check } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { useAuth } from '~/lib/auth';
import { formatBHD } from '~/lib/format';
import { toast } from '~/lib/toast';
import { logSpending, markPlannedPurchased } from '../queries';
import {
  SPENDING_CATEGORIES,
  SPENDING_CATEGORY_LABELS,
  spendingCategorySchema,
  spendingInsertSchema,
  type PlannedSpending,
  type SpendingCategory,
  type SpendingInsert,
} from '../schema';

export interface MarkPurchasedSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The planned item being marked purchased, or null when the sheet is closed. */
  planned: PlannedSpending | null;
  /** Called after the planned item is successfully flipped to 'purchased'. */
  onPurchased?: () => void;
}

/** Today's date as a `YYYY-MM-DD` string (local). */
function today(): string {
  const now = new Date();
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * `planned_spending.category` is free `text` server-side, so an unknown value must
 * degrade rather than throw — same rule as the display schema. Anything the client
 * does not know becomes 'other', which is exactly what it means.
 */
function asSpendingCategory(value: string): SpendingCategory {
  return spendingCategorySchema.catch('other').parse(value);
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

export const MarkPurchasedSheet: Component<MarkPurchasedSheetProps> = (props) => {
  const auth = useAuth();
  // Final amount (string for the input); seeded from est_cost when the sheet opens.
  const [amount, setAmount] = createSignal('');
  const [category, setCategory] = createSignal<SpendingCategory>('other');
  const [submitting, setSubmitting] = createSignal(false);
  // Track which planned id we've seeded for, so re-opening reseeds the fields.
  const [seededId, setSeededId] = createSignal<string | null>(null);
  // If the expense was logged but the status flip failed, remember its id so a
  // retry only re-runs the flip (never a duplicate logSpending).
  const [loggedSpendingId, setLoggedSpendingId] = createSignal<string | null>(null);

  // Seed the editable fields from the planned row whenever the sheet opens onto a
  // (new) planned item; clear the seed marker on close so the next open reseeds.
  createEffect(() => {
    const p = props.planned;
    if (props.open && p && seededId() !== p.id) {
      setAmount(String(p.est_cost));
      // Seed from the planned item, not a hardcoded 'other'. Recurring bills carry
      // their category on the definition, so الإيجار arrives already filed —
      // previously every recurring purchase landed in غير ذلك unless whoever
      // tapped اشتريته remembered to change it.
      setCategory(asSpendingCategory(p.category));
      setSeededId(p.id);
      setLoggedSpendingId(null);
    }
    if (!props.open && seededId() !== null) setSeededId(null);
  });

  const parsed = createMemo(() => {
    const p = props.planned;
    if (!p) return null;
    const candidate: Partial<SpendingInsert> = {
      title: p.title,
      amount: Number(amount()),
      category: category(),
      spent_on: today(),
      payer_id: auth.profile()?.id ?? null,
    };
    return spendingInsertSchema.safeParse(candidate);
  });

  const canSubmit = createMemo(() => parsed()?.success === true && !submitting());

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const p = props.planned;
    const result = parsed();
    if (!p || !result?.success) {
      toast.error('تأكّد من المبلغ قبل لا تأكّد الشراء.');
      return;
    }
    setSubmitting(true);
    try {
      // Step 1 (log the expense) runs at most once: capture its id immediately so
      // if step 2 fails and the user retries, we reuse the id instead of logging
      // a duplicate expense.
      let spendingId = loggedSpendingId();
      if (!spendingId) {
        spendingId = (await logSpending(result.data)).id;
        setLoggedSpendingId(spendingId);
      }
      // Step 2: flip planned → purchased, linking the (already-logged) expense.
      await markPlannedPurchased(p.id, result.data, spendingId);
      props.onPurchased?.();
      props.onOpenChange(false);
      toast.success('تمام، سجّلناه كمشتريات');
    } catch {
      toast.error('ما زبطت العملية، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="أكّد الشراء">
      <Show when={props.planned}>
        {(p) => (
          <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
            <p class="text-ink-soft text-[13px] leading-relaxed">
              بتسجّل «{p().title}» كمصروف فعلي، وبيتحوّل من المخطط له لـ مشتريات. كم طلع بالضبط؟
            </p>

            {/* Estimated cost (read-only reference) */}
            <div class="rounded-card border-line bg-surface flex items-center justify-between border p-[12px_14px]">
              <span class="text-ink-soft text-[12px] font-bold">المبلغ المتوقّع</span>
              <span class="num text-ink-soft text-[14px] font-bold">{formatBHD(p().est_cost)}</span>
            </div>

            {/* Final amount */}
            <label class="flex flex-col gap-1.5">
              <span class="text-ink-soft text-[12px] font-bold">المبلغ الفعلي (د.ب)</span>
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

            {/* Category */}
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

            <Button
              variant="gold"
              type="submit"
              fullWidth
              leadingIcon={Check}
              disabled={!canSubmit()}
            >
              <Show when={!submitting()} fallback="نأكّد الشراء…">
                اشتريته
              </Show>
            </Button>
          </form>
        )}
      </Show>
    </Sheet>
  );
};
