/**
 * CreateRequestSheet — the "اطلب شي" bottom sheet. A small form (title, reason,
 * est_cost) validated against `requestInsertSchema` before it crosses the
 * boundary, then `createRequest` → close + notify the caller to refetch.
 *
 * Presentational + self-contained: it owns its form state and the submit call,
 * and reports the created row up via `onCreated` so the host screen can
 * reconcile its list. The host owns Suspense / ErrorBoundary for the *list*;
 * proposing is a one-shot mutation with inline pending + error state.
 */
import { Send } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createMemo, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toast } from '~/lib/toast';
import { createRequest } from '../queries';
import { requestInsertSchema, type Request, type RequestInsert } from '../schema';

export interface CreateRequestSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-created request after a successful insert. */
  onCreated?: (row: Request) => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

export const CreateRequestSheet: Component<CreateRequestSheetProps> = (props) => {
  const [title, setTitle] = createSignal('');
  const [reason, setReason] = createSignal('');
  const [cost, setCost] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);

  /** Reset every field to its default — called after a successful submit + on open. */
  function reset(): void {
    setTitle('');
    setReason('');
    setCost('');
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  const parsed = createMemo(() => {
    const candidate: Partial<RequestInsert> = {
      title: title().trim(),
      reason: reason().trim() ? reason().trim() : null,
      est_cost: Number(cost()),
    };
    return requestInsertSchema.safeParse(candidate);
  });

  const canSubmit = createMemo(() => parsed().success && !submitting());

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success) {
      toast.error('عبّي العنوان والمبلغ عدل قبل لا تطلب.');
      return;
    }
    setSubmitting(true);
    try {
      const row = await createRequest(result.data);
      props.onCreated?.(row);
      toast.success('أضفنا الطلب');
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="اطلب شي">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Title */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شو تبي نشتري؟</span>
          <input
            type="text"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="مثال: كرسي زيادة للمجلس"
            maxLength={120}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* Reason (optional) */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">ليش نحتاجه؟ (اختياري)</span>
          <textarea
            value={reason()}
            onInput={(e) => setReason(e.currentTarget.value)}
            placeholder="اشرح للجماعة ليش يستاهل..."
            maxLength={500}
            rows={3}
            class={`${FIELD_CLASS} resize-none`}
          />
        </label>

        {/* Estimated cost */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">كم بيكلّف تقريباً؟ (د.ب)</span>
          <input
            type="number"
            inputmode="decimal"
            min="0"
            step="0.001"
            value={cost()}
            onInput={(e) => setCost(e.currentTarget.value)}
            placeholder="٠٫٠٠٠"
            dir="ltr"
            class={`${FIELD_CLASS} num text-start`}
            required
          />
        </label>

        <Button variant="gold" type="submit" fullWidth leadingIcon={Send} disabled={!canSubmit()}>
          <Show when={!submitting()} fallback="نرسل الطلب…">
            اطلب
          </Show>
        </Button>

        <p class="text-ink-soft text-center text-[11px]">
          أول ما توافق الجماعة، يصير مخطط شراء على طول 🤝
        </p>
      </form>
    </Sheet>
  );
};
