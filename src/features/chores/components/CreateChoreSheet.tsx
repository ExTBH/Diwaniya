/**
 * CreateChoreSheet — the "سوّ مهمة" bottom sheet (القايد only). A small form:
 * title, frequency (يومي/أسبوعي/شهري with a conditional weekday/monthday
 * picker), assignment mode (بالدور/ثابتة), the member pool (avatar
 * multi-select), and — for rotation — how many members take a turn together.
 * Validated against `choreInsertSchema` before it crosses the boundary, then
 * `createChore` (which Fisher–Yates-shuffles the rotation pool) → close +
 * notify the caller to refetch.
 *
 * Presentational + self-contained: owns its form state and the submit call, and
 * reports up via `onCreated` so the host screen can reconcile its lists. The
 * host owns Suspense / ErrorBoundary for the *lists*; creating is a one-shot
 * mutation with inline pending + toast error state.
 */
import { ClipboardList, Minus, Plus } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createMemo, createResource, createSignal } from 'solid-js';
import { Avatar, Button, InputGroup, Segmented, Sheet } from '~/components/ui';
import { fetchMembers } from '~/features/members/queries';
import { toArabicDigits, toLatinDigits, todayDateOnly } from '~/lib/format';
import { toast } from '~/lib/toast';
import { createChore } from '../queries';
import {
  choreInsertSchema,
  type Chore,
  type ChoreAssignmentMode,
  type ChoreFrequency,
  type ChoreInsert,
} from '../schema';
import { WEEKDAY_NAMES, nameInitial } from './choreDisplay';

export interface CreateChoreSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the newly-created chore after a successful insert. */
  onCreated?: (row: Chore) => void;
}

const FREQUENCY_OPTIONS = [
  { value: 'daily', label: 'يومي' },
  { value: 'weekly', label: 'أسبوعي' },
  { value: 'monthly', label: 'شهري' },
  { value: 'once', label: 'مرة وحدة' },
];

const MODE_OPTIONS = [
  { value: 'rotation', label: 'بالدور' },
  { value: 'fixed', label: 'ثابتة' },
];

/** Weekday segments keyed by JS getDay() index (0=Sunday … 6=Saturday). */
const WEEKDAY_OPTIONS = WEEKDAY_NAMES.map((label, index) => ({
  value: String(index),
  label: label.replace(/^ال/, ''),
}));

export const CreateChoreSheet: Component<CreateChoreSheetProps> = (props) => {
  const [title, setTitle] = createSignal('');
  const [frequency, setFrequency] = createSignal<ChoreFrequency>('daily');
  const [weekday, setWeekday] = createSignal('4'); // default الخميس — majlis night
  const [monthday, setMonthday] = createSignal('1');
  // A one-off defaults to today — the common case is «سوّها اليوم».
  const [dueOn, setDueOn] = createSignal(todayDateOnly());
  const [mode, setMode] = createSignal<ChoreAssignmentMode>('rotation');
  const [selected, setSelected] = createSignal<string[]>([]);
  const [assigneeCount, setAssigneeCount] = createSignal(1);
  const [submitting, setSubmitting] = createSignal(false);

  // Member list for the pool picker (RLS: any member may read profiles).
  const [members] = createResource(fetchMembers);

  /** Reset every field to its default — called on open + after a successful submit. */
  function reset(): void {
    setTitle('');
    setFrequency('daily');
    setWeekday('4');
    setMonthday('1');
    setDueOn(todayDateOnly());
    setMode('rotation');
    setSelected([]);
    setAssigneeCount(1);
  }

  function handleOpenChange(open: boolean): void {
    if (open) reset();
    props.onOpenChange(open);
  }

  function toggleMember(id: string): void {
    setSelected((current) =>
      current.includes(id) ? current.filter((m) => m !== id) : [...current, id],
    );
  }

  // Rotation turn size can never exceed the pool.
  const maxCount = (): number => Math.max(1, selected().length);
  const count = (): number => Math.min(assigneeCount(), maxCount());

  const parsed = createMemo(() => {
    const monthdayNumber = Number(toLatinDigits(monthday()));
    const candidate: Partial<ChoreInsert> = {
      title: title().trim(),
      frequency: frequency(),
      weekday: frequency() === 'weekly' ? Number(weekday()) : null,
      monthday:
        frequency() === 'monthly' && Number.isInteger(monthdayNumber) ? monthdayNumber : null,
      due_on: frequency() === 'once' ? dueOn() : null,
      assignment_mode: mode(),
      assignees_per_occurrence: mode() === 'rotation' ? count() : 1,
    };
    return choreInsertSchema.safeParse(candidate);
  });

  const canSubmit = createMemo(() => parsed().success && selected().length > 0 && !submitting());

  async function handleSubmit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success || selected().length === 0) {
      toast.error('عبّي الاسم والموعد واختر الجماعة قبل لا تسوّيها.');
      return;
    }
    setSubmitting(true);
    try {
      const row = await createChore(result.data, selected());
      props.onCreated?.(row);
      toast.success(
        'سوّينا المهمة',
        result.data.frequency === 'once' ? 'حطيناها بالقايمة' : 'من بكرة الدور يمشي بروحه',
      );
      props.onOpenChange(false);
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="سوّ مهمة">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        {/* Title */}
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شنو المهمة؟</span>
          <InputGroup
            value={title()}
            onInput={setTitle}
            placeholder="مثال: ترتيب المجلس"
            aria-label="اسم المهمة"
          />
        </label>

        {/* Frequency */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">كل متى؟</span>
          <Segmented
            options={FREQUENCY_OPTIONS}
            value={frequency()}
            onChange={(v) => setFrequency(v as ChoreFrequency)}
            ariaLabel="تكرار المهمة"
          />
        </div>

        {/* Weekly → weekday picker */}
        <Show when={frequency() === 'weekly'}>
          <div class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">أي يوم بالأسبوع؟</span>
            <Segmented
              options={WEEKDAY_OPTIONS}
              value={weekday()}
              onChange={setWeekday}
              ariaLabel="يوم الأسبوع"
            />
          </div>
        </Show>

        {/* Once → a single date. `min` is today: the DB rejects a past one-off
            outright (public.enforce_chore_due_on), so the picker should not offer
            one. */}
        <Show when={frequency() === 'once'}>
          <label class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">متى لازم تنخلص؟</span>
            <input
              type="date"
              value={dueOn()}
              min={todayDateOnly()}
              onInput={(e) => setDueOn(e.currentTarget.value)}
              aria-label="تاريخ المهمة"
              class="rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:ring-2 focus:ring-[var(--maroon)] focus:outline-none"
            />
          </label>
        </Show>

        {/* Monthly → monthday input */}
        <Show when={frequency() === 'monthly'}>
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
          </label>
        </Show>

        {/* Assignment mode */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">شلون نوزّعها؟</span>
          <Segmented
            options={MODE_OPTIONS}
            value={mode()}
            onChange={(v) => setMode(v as ChoreAssignmentMode)}
            ariaLabel="طريقة التوزيع"
          />
          <span class="text-ink-soft text-[11px] font-medium">
            {mode() === 'rotation'
              ? 'بالدور: نخلط الترتيب مرة وحدة وكل واحد ياخذ دوره قبل ما يعيد.'
              : 'ثابتة: نفس الجماعة كل مرة.'}
          </span>
        </div>

        {/* Member pool multi-select */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">منو معانا فيها؟</span>
          <div class="flex flex-wrap gap-2">
            <For each={members() ?? []}>
              {(member) => {
                const isSelected = (): boolean => selected().includes(member.id);
                return (
                  <button
                    type="button"
                    aria-pressed={isSelected()}
                    onClick={() => toggleMember(member.id)}
                    class={[
                      'rounded-pill flex min-h-[44px] items-center gap-2 border py-1 ps-1 pe-3',
                      'text-[12px] font-bold transition-colors',
                      isSelected()
                        ? 'border-maroon bg-chip text-maroon'
                        : 'border-line bg-surface text-ink-soft',
                    ].join(' ')}
                  >
                    <Avatar
                      size="list"
                      initials={nameInitial(member.display_name)}
                      src={member.avatar_url ?? undefined}
                      alt=""
                      ring={isSelected() ? 'default' : false}
                    />
                    {member.display_name}
                  </button>
                );
              }}
            </For>
          </div>
        </div>

        {/* Rotation → how many take a turn together */}
        <Show when={mode() === 'rotation'}>
          <div class="flex flex-col gap-1.5">
            <span class="text-ink-soft text-[12px] font-bold">كم واحد كل دور؟</span>
            <div class="flex items-center gap-3">
              <Button
                variant="secondary"
                disabled={count() <= 1}
                onClick={() => setAssigneeCount(Math.max(1, count() - 1))}
                class="px-4"
              >
                <Minus size="1em" aria-hidden="true" />
                <span class="sr-only">أقل</span>
              </Button>
              <span class="num text-ink min-w-[2ch] text-center text-[18px] font-bold">
                {toArabicDigits(count())}
              </span>
              <Button
                variant="secondary"
                disabled={count() >= maxCount()}
                onClick={() => setAssigneeCount(Math.min(maxCount(), count() + 1))}
                class="px-4"
              >
                <Plus size="1em" aria-hidden="true" />
                <span class="sr-only">أكثر</span>
              </Button>
            </div>
          </div>
        </Show>

        <Button
          variant="gold"
          type="submit"
          fullWidth
          leadingIcon={ClipboardList}
          disabled={!canSubmit()}
        >
          <Show when={!submitting()} fallback="نسوّيها…">
            سوّ المهمة
          </Show>
        </Button>

        <p class="text-ink-soft text-center text-[11px]">الدور يمشي بروحه كل يوم الصبح 🤝</p>
      </form>
    </Sheet>
  );
};
