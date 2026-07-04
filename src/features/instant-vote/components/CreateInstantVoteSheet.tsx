/**
 * CreateInstantVoteSheet — the "تصويت سريع" bottom sheet. A tiny form (title, a
 * Segmented mode toggle استطلاع/عشوائي, and an optional closing time) validated
 * against `instantVoteInsertSchema` before it crosses the boundary, then
 * `createInstantVote` → close + notify the caller to refetch.
 *
 * Poll options are simply the food directory — members vote on places in the
 * detail screen — so there is nothing to pick at create time. Self-contained:
 * owns its form state + the submit call, reports the created row up via
 * `onCreated`. The host owns Suspense / ErrorBoundary for the *list*; creating
 * is a one-shot mutation with inline pending + error state.
 */
import { Zap } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createMemo, createSignal } from 'solid-js';
import { Button, Segmented, Sheet } from '~/components/ui';
import type { SegmentedOption } from '~/components/ui';
import { toast } from '~/lib/toast';
import { createInstantVote } from '../queries';
import {
  instantVoteInsertSchema,
  instantVoteModeSchema,
  type InstantVote,
  type InstantVoteInsert,
  type InstantVoteMode,
} from '../schema';

export interface CreateInstantVoteSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-created instant vote after a successful insert. */
  onCreated?: (row: InstantVote) => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

const MODE_OPTIONS: SegmentedOption[] = [
  { value: 'poll', label: 'استطلاع' },
  { value: 'random', label: 'عشوائي' },
];

export const CreateInstantVoteSheet: Component<CreateInstantVoteSheetProps> = (props) => {
  const [title, setTitle] = createSignal('');
  const [mode, setMode] = createSignal<InstantVoteMode>('poll');
  const [closesAt, setClosesAt] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);

  /** Reset every field to its default — called on open + after a successful submit. */
  function reset(): void {
    setTitle('');
    setMode('poll');
    setClosesAt('');
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  const parsed = createMemo(() => {
    // datetime-local has no timezone; let the Date carry the local offset to ISO.
    const closes = closesAt().trim();
    const candidate: Partial<InstantVoteInsert> = {
      title: title().trim(),
      mode: mode(),
      closes_at: closes ? new Date(closes).toISOString() : null,
    };
    return instantVoteInsertSchema.safeParse(candidate);
  });

  const canSubmit = createMemo(() => parsed().success && !submitting());

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success) {
      toast.error('عبّي العنوان قبل لا تسوّي التصويت.');
      return;
    }
    setSubmitting(true);
    try {
      const row = await createInstantVote(result.data);
      props.onCreated?.(row);
      toast.success('سوّينا التصويت');
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="تصويت سريع">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Title */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">على شو نصوّت؟</span>
          <input
            type="text"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="مثال: وين ناكل الليلة؟"
            maxLength={120}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* Mode */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">نوع التصويت</span>
          <Segmented
            options={MODE_OPTIONS}
            value={mode()}
            onChange={(v) => setMode(instantVoteModeSchema.parse(v))}
            ariaLabel="نوع التصويت"
          />
          <p class="text-ink-soft text-[11px] leading-relaxed">
            <Show when={mode() === 'poll'} fallback="عشوائي: نسحب لكم مطعم على البخت 🎲">
              استطلاع: كل واحد يختار مطعم، والأكثر أصوات يفوز 🗳️
            </Show>
          </p>
        </div>

        {/* Optional closing time */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">يسكّر متى؟ (اختياري)</span>
          <input
            type="datetime-local"
            value={closesAt()}
            onInput={(e) => setClosesAt(e.currentTarget.value)}
            class={FIELD_CLASS}
          />
        </label>

        <Button variant="gold" type="submit" fullWidth leadingIcon={Zap} disabled={!canSubmit()}>
          <Show when={!submitting()} fallback="نسوّي التصويت…">
            سوّ التصويت
          </Show>
        </Button>

        <p class="text-ink-soft text-center text-[11px]">خلّ الجماعة يقررون وين العشا 🤝</p>
      </form>
    </Sheet>
  );
};
