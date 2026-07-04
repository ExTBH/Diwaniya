/**
 * CreateEventSheet — the "سوّ مناسبة" bottom sheet. A small form (title, date+time,
 * place, optional note) validated against `eventInsertSchema` before it crosses the
 * boundary, then `createEvent` → close + notify the caller to refetch.
 *
 * Place is a toggle: "بالديوانية" sets place_from_diwaniya=true (and clears the
 * text); otherwise a free-text place input is used. The datetime-local value is
 * converted to an ISO string for `starts_at`.
 *
 * Presentational + self-contained: owns its form state and the submit call, and
 * reports up via `onCreated` so the host screen can reconcile its list. The host
 * owns Suspense / ErrorBoundary for the *list*; creating is a one-shot mutation
 * with inline pending + error state.
 */
import { CalendarPlus } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createMemo, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toast } from '~/lib/toast';
import { createEvent } from '../queries';
import { eventInsertSchema, type Event, type EventInsert } from '../schema';

export interface CreateEventSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-created event after a successful insert. */
  onCreated?: (row: Event) => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

export const CreateEventSheet: Component<CreateEventSheetProps> = (props) => {
  const [title, setTitle] = createSignal('');
  const [when, setWhen] = createSignal(''); // datetime-local value
  const [atDiwaniya, setAtDiwaniya] = createSignal(true);
  const [placeText, setPlaceText] = createSignal('');
  const [note, setNote] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);

  /** Reset every field to its default — called on open + after a successful submit. */
  function reset(): void {
    setTitle('');
    setWhen('');
    setAtDiwaniya(true);
    setPlaceText('');
    setNote('');
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  /** datetime-local (local wall time) → ISO. Empty string when unset/invalid. */
  function toIso(value: string): string {
    if (!value) return '';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }

  const parsed = createMemo(() => {
    const candidate: Partial<EventInsert> = {
      title: title().trim(),
      starts_at: toIso(when()),
      place_from_diwaniya: atDiwaniya(),
      place_text: atDiwaniya() ? null : placeText().trim() ? placeText().trim() : null,
      note: note().trim() ? note().trim() : null,
    };
    return eventInsertSchema.safeParse(candidate);
  });

  // Need a title + a valid time + (at-diwaniya OR a typed place).
  const canSubmit = createMemo(
    () =>
      parsed().success &&
      !!toIso(when()) &&
      (atDiwaniya() || placeText().trim().length > 0) &&
      !submitting(),
  );

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success || !toIso(when()) || (!atDiwaniya() && !placeText().trim())) {
      toast.error('عبّي الاسم والوقت والمكان قبل لا تسوّيها.');
      return;
    }
    setSubmitting(true);
    try {
      const row = await createEvent(result.data);
      props.onCreated?.(row);
      toast.success('سوّينا المناسبة');
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="سوّ مناسبة">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Title */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شو المناسبة؟</span>
          <input
            type="text"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="مثال: عشوة الخميس"
            maxLength={120}
            class={FIELD_CLASS}
            required
          />
        </label>

        {/* When */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">متى؟</span>
          <input
            type="datetime-local"
            value={when()}
            onInput={(e) => setWhen(e.currentTarget.value)}
            class={`${FIELD_CLASS} num`}
            required
          />
        </label>

        {/* Where — toggle بالديوانية, else free text */}
        <div class="flex flex-col gap-2">
          <span class="text-ink-soft text-[12px] font-bold">وين؟</span>
          <div class="flex items-center gap-2">
            <Button
              variant={atDiwaniya() ? 'gold' : 'secondary'}
              class="flex-1"
              onClick={() => setAtDiwaniya(true)}
            >
              بالديوانية
            </Button>
            <Button
              variant={!atDiwaniya() ? 'gold' : 'secondary'}
              class="flex-1"
              onClick={() => setAtDiwaniya(false)}
            >
              مكان ثاني
            </Button>
          </div>
          <Show when={!atDiwaniya()}>
            <input
              type="text"
              value={placeText()}
              onInput={(e) => setPlaceText(e.currentTarget.value)}
              placeholder="وين بالضبط؟"
              maxLength={200}
              class={FIELD_CLASS}
            />
          </Show>
        </div>

        {/* Note (optional) */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شي تبي تقوله؟ (اختياري)</span>
          <textarea
            value={note()}
            onInput={(e) => setNote(e.currentTarget.value)}
            placeholder="تفاصيل زيادة للجماعة..."
            maxLength={500}
            rows={3}
            class={`${FIELD_CLASS} resize-none`}
          />
        </label>

        <Button
          variant="gold"
          type="submit"
          fullWidth
          leadingIcon={CalendarPlus}
          disabled={!canSubmit()}
        >
          <Show when={!submitting()} fallback="نسوّيها…">
            سوّ المناسبة
          </Show>
        </Button>

        <p class="text-ink-soft text-center text-[11px]">خبّر الجماعة وخلّهم يأكّدون 🤝</p>
      </form>
    </Sheet>
  );
};
