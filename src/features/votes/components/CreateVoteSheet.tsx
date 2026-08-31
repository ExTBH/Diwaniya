/**
 * CreateVoteSheet — the "سوّ تصويت" bottom sheet. Opens a group decision: a title,
 * a type toggle (خيارات / إيه-لا), an optional deadline, and — for خيارات votes — a
 * dynamic list of option rows (≥2 required, label text; icon is left to the
 * server default for now). Validated against `voteInsertSchema` before it crosses
 * the boundary, then `createVote(input, options)` → close + notify the caller to
 * refetch.
 *
 * Presentational + self-contained: it owns its form state and the submit call,
 * and reports up via `onCreated` so the host can reconcile its list. The host owns
 * Suspense / ErrorBoundary for the *list*; creating is a one-shot mutation with
 * inline pending + error state.
 */
import { Plus, Send, X } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { Button, Segmented, Sheet } from '~/components/ui';
import { toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import { errorText } from '../errorText';
import { createVote, VoteOptionsInsertError } from '../queries';
import { voteInsertSchema, type Vote, type VoteInsert, type VoteType } from '../schema';

export interface CreateVoteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-created vote after a successful insert. */
  onCreated?: (row: Vote) => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

/**
 * Each editable option row keeps a stable id AND a stable object identity.
 * The rows live in a store (not a signal of plain objects) so editing a label
 * mutates the row in place via a path update — `<For>` keys by reference, and
 * a replaced object (`{ ...r, label }`) would tear down and re-create the row's
 * DOM node on every keystroke, dismissing the mobile keyboard.
 */
interface OptionRow {
  id: number;
  label: string;
}

let rowSeq = 0;
const newRow = (): OptionRow => ({ id: rowSeq++, label: '' });

export const CreateVoteSheet: Component<CreateVoteSheetProps> = (props) => {
  const [title, setTitle] = createSignal('');
  const [type, setType] = createSignal<VoteType>('options');
  const [deadline, setDeadline] = createSignal('');
  const [options, setOptions] = createStore<OptionRow[]>([newRow(), newRow()]);
  const [submitting, setSubmitting] = createSignal(false);

  /** Reset every field to its default — called on open. */
  function reset(): void {
    setTitle('');
    setType('options');
    setDeadline('');
    setOptions(() => [newRow(), newRow()]);
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  /** Path update: mutates the matching row in place, keeping its identity. */
  function setRowLabel(id: number, label: string): void {
    setOptions((r) => r.id === id, 'label', label);
  }

  function addRow(): void {
    setOptions(options.length, newRow());
  }

  function removeRow(id: number): void {
    setOptions((rows) => (rows.length > 2 ? rows.filter((r) => r.id !== id) : rows));
  }

  /** The non-empty option labels, for an options-type vote. */
  const filledOptions = createMemo(() =>
    options.map((r) => r.label.trim()).filter((l) => l.length > 0),
  );

  const parsed = createMemo(() => {
    const candidate: Partial<VoteInsert> = {
      title: title().trim(),
      type: type(),
      // datetime-local has no timezone; treat it as local and store ISO.
      deadline: deadline() ? new Date(deadline()).toISOString() : null,
    };
    return voteInsertSchema.safeParse(candidate);
  });

  const optionsValid = createMemo(() => type() !== 'options' || filledOptions().length >= 2);

  const canSubmit = createMemo(() => parsed().success && optionsValid() && !submitting());

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success || !optionsValid()) {
      toast.error(
        type() === 'options'
          ? 'عبّي العنوان وحط خيارين على الأقل قبل لا تسوّيه.'
          : 'عبّي عنوان التصويت قبل لا تسوّيه.',
      );
      return;
    }
    setSubmitting(true);
    try {
      const opts = type() === 'options' ? filledOptions().map((label) => ({ label })) : undefined;
      const row = await createVote(result.data, opts);
      props.onCreated?.(row);
      toast.success('سوّينا التصويت');
      props.onOpenChange(false);
    } catch (err) {
      if (err instanceof VoteOptionsInsertError) {
        // The vote row EXISTS — reconcile the list so it doesn't silently vanish.
        props.onCreated?.(err.vote);
        toast.error(`انسوى التصويت بس ما قدرنا نضيف الخيارات: ${errorText(err.cause)}`);
        props.onOpenChange(false);
      } else {
        toast.error(`ما زبطت، حاول مرة ثانية. (${errorText(err)})`);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="سوّ تصويت">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Title */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">على شو نصوّت؟</span>
          <input
            type="text"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="مثال: وين نطلع الخميس؟"
            maxLength={120}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* Type toggle */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">نوع التصويت</span>
          <Segmented
            ariaLabel="نوع التصويت"
            value={type()}
            onChange={(v) => setType(v as VoteType)}
            options={[
              { value: 'options', label: 'خيارات' },
              { value: 'yes_no', label: 'إيه / لا' },
            ]}
          />
        </div>

        {/* Options (only for خيارات votes) */}
        <Show when={type() === 'options'}>
          <div class="flex flex-col gap-2">
            <span class="text-ink-soft text-[12px] font-bold">الخيارات</span>
            <For each={options}>
              {(row, i) => (
                <div class="flex items-center gap-2">
                  <input
                    type="text"
                    value={row.label}
                    onInput={(e) => setRowLabel(row.id, e.currentTarget.value)}
                    placeholder={`الخيار ${toArabicDigits(i() + 1)}`}
                    maxLength={80}
                    class={`${FIELD_CLASS} flex-1`}
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(row.id)}
                    disabled={options.length <= 2}
                    aria-label="احذف الخيار"
                    class="text-ink-soft inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[11px] disabled:opacity-30"
                  >
                    <X size="1.1em" />
                  </button>
                </div>
              )}
            </For>
            <Button variant="secondary" leadingIcon={Plus} onClick={addRow} type="button">
              زِد خيار
            </Button>
          </div>
        </Show>

        {/* Optional deadline */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">آخر موعد (اختياري)</span>
          <input
            type="datetime-local"
            value={deadline()}
            onInput={(e) => setDeadline(e.currentTarget.value)}
            class={`${FIELD_CLASS} num`}
            dir="ltr"
          />
        </label>

        <Button variant="gold" type="submit" fullWidth leadingIcon={Send} disabled={!canSubmit()}>
          <Show when={!submitting()} fallback="نسوّي التصويت…">
            سوّ التصويت
          </Show>
        </Button>

        <p class="text-ink-soft text-center text-[11px]">صوّتوا كلكم وخلّوا الأغلبية تقرّر 🤝</p>
      </form>
    </Sheet>
  );
};
