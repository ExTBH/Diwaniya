/**
 * LogSpendingSheet — the "سجّل مصروف" bottom sheet. A small form (title, amount,
 * paid-from, payer, category, date, optional note) validated against
 * `spendingInsertSchema` before it crosses the boundary, then `logSpending` →
 * close + notify the caller to refetch. Exported so the shell's CreateSheet can
 * reuse the exact same flow.
 *
 * «من وين انصرف؟» — the fund (the default, as every row before it) or the payer's
 * own pocket. From the fund, the payer is who went and bought it; out of pocket,
 * the payer is who the fund now owes, so he is required.
 *
 * Pass `editing` to reuse the same form as القايد's edit sheet (`updateSpending`).
 * A settled row — paid back, or let go as a gift — is history: the DB freezes its
 * amount, payer and source, so those fields are disabled here with a note, and
 * never sent. An electricity bill never opens here (the spending screen sends it
 * to /electricity): its amount belongs to the meter.
 *
 * Presentational + self-contained: it owns its form state and the submit call,
 * and reports the logged row up via `onLogged` so the host screen can reconcile
 * its resources. The host owns Suspense / ErrorBoundary for the *list*; logging
 * is a one-shot mutation with inline pending + error state.
 */
import { CalendarDays, Check } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createResource, createSignal, on } from 'solid-js';
import { Button, Segmented, Sheet } from '~/components/ui';
import { fetchMembers } from '~/features/members/queries';
import { useAuth } from '~/lib/auth';
import { formatDate } from '~/lib/format';
import { toast } from '~/lib/toast';
import { logSpendingSheet } from '../logSheet.store';
import { logSpending, updateSpending } from '../queries';
import {
  SPENDING_CATEGORIES,
  SPENDING_CATEGORY_LABELS,
  spendingInsertSchema,
  type SpendingCategory,
  type Spending,
  type SpendingInsert,
  type SpendingPaidFrom,
  type SpendingUpdate,
} from '../schema';

export interface LogSpendingSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-logged (or edited) row after a successful write. */
  onLogged?: (row: Spending) => void;
  /** Edit this row instead of logging a new one (القايد only, via RLS). */
  editing?: Spending | null;
}

const PAID_FROM_OPTIONS: { value: SpendingPaidFrom; label: string }[] = [
  { value: 'fund', label: 'من الصندوق' },
  { value: 'pocket', label: 'من جيبه' },
];

/** Narrow a stored (free-text) category to a known one for the chips. */
function asCategory(value: string): SpendingCategory {
  return (SPENDING_CATEGORIES as readonly string[]).includes(value)
    ? (value as SpendingCategory)
    : 'other';
}

/**
 * The server's refusals, in the majlis' words. The messages are the ones raised
 * by enforce_spending_update / spending_derive_reimbursement (fund_balance
 * migration); anything else gets the generic retry line.
 */
function errorMessage(err: unknown): string {
  return err !== null && typeof err === 'object' && 'message' in err ? String(err.message) : '';
}

/**
 * The DB refused because the row was settled meanwhile — paid back, or let go as
 * a gift — while the sheet held a stale copy. Both messages start «Settled:».
 */
function isSettledLock(err: unknown): boolean {
  return errorMessage(err).includes('Settled:');
}

function friendlyError(err: unknown): string {
  const message = errorMessage(err);
  if (isSettledLock(err)) {
    return message.includes('gift')
      ? 'هذا صار هدية من اللي دفعه — مبلغه ومن دفعه ومن وين انصرف ما يتغيّرون.'
      : 'هذا رجّعنا فلوسه من الصندوق — مبلغه ومن دفعه ومن وين انصرف ما يتغيّرون.';
  }
  if (message.includes('electricity bill')) {
    return 'فاتورة الكهرباء من الصندوق دايماً — عدّلها من صفحة الكهرباء.';
  }
  if (message.includes('Out of pocket needs the member')) {
    return 'مَن دفع من جيبه؟ اختار الشخص عشان نعرف لمن الصندوق مديون.';
  }
  return 'ما زبطت، حاول مرة ثانية.';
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
  const [paidFrom, setPaidFrom] = createSignal<SpendingPaidFrom>('fund');
  const [submitting, setSubmitting] = createSignal(false);

  const editing = (): Spending | null => props.editing ?? null;
  // Settled — repaid (the fund paid him back) or gift (he let it go): amount,
  // payer and source are frozen (DB, enforce_spending_update).
  const settled = (): 'repaid' | 'gift' | null => {
    const r = editing()?.reimbursement;
    return r === 'repaid' || r === 'gift' ? r : null;
  };
  const locked = (): boolean => settled() !== null;

  // Member list for the payer selector. While loading we keep the current user.
  const [members] = createResource(fetchMembers);

  // A NEW log defaults the payer to me — once the profile resolves (auth may
  // still be loading when this sheet first mounts). Keyed on the profile id only,
  // and never while editing: a stored fund row with no payer (every electricity
  // bill) must stay «محد», not quietly become القايد on save.
  createEffect(
    on(
      () => auth.profile()?.id,
      (me) => {
        if (me && !editing() && !payerId()) setPayerId(me);
      },
    ),
  );

  /** Seed every field — from the row being edited, or the defaults for a new log. */
  function reset(): void {
    const row = editing();
    setTitle(row?.title ?? '');
    setAmount(row ? String(row.amount) : '');
    setCategory(row ? asCategory(row.category) : 'food');
    setSpentOn(row?.spent_on ?? today());
    setNote(row?.note ?? '');
    setPayerId(row ? (row.payer_id ?? '') : (auth.profile()?.id ?? ''));
    setPaidFrom(row?.paid_from ?? 'fund');
  }

  // The host opens the sheet by prop (Kobalte's onOpenChange only fires for the
  // sheet's own dismissals), so seed on every open — and on a new edit target.
  createEffect(
    on(
      () => [props.open, props.editing?.id] as const,
      ([open]) => {
        if (open) reset();
      },
    ),
  );

  const payerName = createMemo(
    () => (members() ?? []).find((m) => m.id === payerId())?.display_name ?? '',
  );

  const parsed = createMemo(() => {
    const candidate: Partial<SpendingInsert> = {
      title: title().trim(),
      amount: Number(amount()),
      category: category(),
      spent_on: spentOn(),
      payer_id: payerId() || null,
      note: note().trim() ? note().trim() : null,
      paid_from: paidFrom(),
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
      const target = editing();
      if (target) {
        const patch: SpendingUpdate = { ...result.data };
        // A settled row refuses these server-side even unchanged-looking; never send them.
        if (locked()) {
          delete patch.amount;
          delete patch.paid_from;
          delete patch.payer_id;
        }
        const row = await updateSpending(target.id, patch);
        props.onLogged?.(row);
        props.onOpenChange(false);
        toast.success('عدّلنا المصروف');
      } else {
        const row = await logSpending(result.data);
        props.onLogged?.(row);
        props.onOpenChange(false);
        toast.success(
          row.paid_from === 'pocket' ? 'سجّلناه — والصندوق صار مديون له' : 'سجّلنا المصروف',
        );
      }
    } catch (err) {
      toast.error(friendlyError(err));
      // Settled while this sheet was open: close it and let the lists pick up
      // the settled state, so the next open shows the locked fields.
      if (isSettledLock(err)) {
        props.onOpenChange(false);
        logSpendingSheet.notifyChanged();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={editing() ? 'عدّل المصروف' : 'سجّل مصروف'}
    >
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
            disabled={locked()}
            class={`${FIELD_CLASS} num text-start disabled:opacity-60`}
            required
          />
        </label>

        {/* Paid from — the fund (default) or the payer's own pocket. */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">من وين انصرف؟</span>
          <Show
            when={!locked()}
            fallback={
              <p class="rounded-card bg-chip text-ink-soft p-[10px_14px] text-[12px] leading-relaxed">
                {settled() === 'gift'
                  ? 'خلّاها هدية للصندوق، فالمبلغ ومن دفع ومن وين انصرف صاروا ثابتين.'
                  : 'رجّعنا له فلوسه من الصندوق، فالمبلغ ومن دفع ومن وين انصرف صاروا ثابتين.'}
              </p>
            }
          >
            <Segmented
              ariaLabel="من وين انصرف؟"
              value={paidFrom()}
              onChange={(v) => setPaidFrom(v as SpendingPaidFrom)}
              options={PAID_FROM_OPTIONS}
            />
          </Show>
        </div>

        {/* Payer — مين دفع؟ (defaults to current user; admin may pick anyone).
            From the fund: who went and bought it. Out of pocket: who the fund owes. */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">
            {paidFrom() === 'pocket' ? 'مين دفع من جيبه؟' : 'مين دفع؟'}
          </span>
          <select
            value={payerId()}
            onChange={(e) => setPayerId(e.currentTarget.value)}
            dir="rtl"
            disabled={locked()}
            class={`${FIELD_CLASS} min-h-[44px] disabled:opacity-60`}
          >
            {/* Only a stored fund row can have no payer (an electricity bill). */}
            <Show when={editing() && !editing()?.payer_id && paidFrom() === 'fund'}>
              <option value="">محد</option>
            </Show>
            <For each={members() ?? []}>
              {(m) => <option value={m.id}>{m.display_name}</option>}
            </For>
          </select>
          <Show when={paidFrom() === 'pocket' && !locked()}>
            <span class="text-ink-soft text-[11.5px] leading-relaxed">
              <Show when={payerName()} fallback="اختار اللي دفع — الصندوق بيصير مديون له.">
                {(name) => <>الصندوق بيصير مديون لـ{name()} بهالمبلغ لين نرجّعه له.</>}
              </Show>
            </span>
          </Show>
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
          <Show when={!submitting()} fallback={editing() ? 'نحفظ التعديل…' : 'نسجّل المصروف…'}>
            {editing() ? 'احفظ' : 'سجّل'}
          </Show>
        </Button>

        <Show when={!editing()}>
          <p class="text-ink-soft text-center text-[11px]">
            {paidFrom() === 'pocket'
              ? 'ما بينقص من الصندوق الحين — بس لين نرجّع له فلوسه.'
              : 'بيطلع إن اللي اخترته هو اللي دفع عنه من صندوق الشهر 🤝'}
          </p>
        </Show>
      </form>
    </Sheet>
  );
};
