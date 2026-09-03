/**
 * RecurringSheet — «الفواتير المتكررة» (القايد only).
 *
 * The definitions behind the dated items on the plan: what they are, when they
 * fall, and the switch that stops them. Editing a definition is deliberately
 * limited here to the one thing that needs to be immediate — turning it off —
 * because everything else (a rent rise, a changed day) is rare enough to be
 * delete-and-re-add, and a full edit form for a five-field row is not worth the
 * bundle on a screen most members never open.
 *
 * `active: false` is the off switch, NOT delete. Deleting sets `source_recurring_id`
 * to NULL on the occurrences it already produced: history survives, but a
 * re-created definition would regenerate those same dates, because the unique index
 * has nothing left to conflict with. The row says so out loud — and, since «شيل»
 * sits one thumb-width from that off switch and used to delete on the first tap,
 * it now confirms in a ConfirmSheet that repeats the regeneration catch.
 *
 * «ولّدها الحين» runs the same generator pg_cron runs at 10:05 Bahrain. It is
 * windowed and idempotent, so tapping it twice is free — it exists for the case
 * where a definition was just added or re-activated and القايد wants to see its
 * occurrence now.
 */
import { RefreshCw, Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createSignal } from 'solid-js';
import {
  Button,
  ConfirmSheet,
  EmptyState,
  ListRow,
  Sheet,
  Skeleton,
  Switch,
} from '~/components/ui';
import { createListResource } from '~/lib/data';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import {
  deleteRecurringSpending,
  fetchRecurringSpending,
  generatePlannedSpending,
  updateRecurringSpending,
} from '../queries';
import { SPENDING_CATEGORY_LABELS, type RecurringSpending } from '../schema';

export interface RecurringSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called whenever a definition changed, so the host refetches the plan. */
  onChanged?: () => void;
}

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

/** «كل شهر يوم ١» / «كل سنة، ١٠ سبتمبر» — the schedule in words. */
function scheduleLabel(row: RecurringSpending): string {
  const day = toArabicDigits(row.monthday);
  if (row.frequency === 'yearly') {
    const month = MONTHS[(row.month_of_year ?? 1) - 1] ?? '';
    return `كل سنة · ${day} ${month}`;
  }
  return `كل شهر · يوم ${day}`;
}

export const RecurringSheet: Component<RecurringSheetProps> = (props) => {
  // Fetched only once the sheet is open (a null source doesn't fetch). Toggling
  // or removing a definition writes THAT row — the sheet's list never blinks.
  const rows = createListResource(
    () => (props.open ? 'open' : null),
    () => fetchRecurringSpending(),
  );
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [generating, setGenerating] = createSignal(false);

  async function toggleActive(row: RecurringSpending): Promise<void> {
    const next = !row.active;
    setBusyId(row.id);
    // Flip the switch on the tap; the write only confirms it.
    rows.patch(row.id, { active: next });
    try {
      await updateRecurringSpending(row.id, { active: next });
      props.onChanged?.();
      toast.success(next ? 'رجّعناها تشتغل' : 'وقّفناها');
    } catch {
      rows.patch(row.id, { active: !next });
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setBusyId(null);
    }
  }

  // «شيل» confirms — it is a permanent delete sitting beside a reversible switch,
  // and the two controls are a thumb-width apart.
  const [removeTarget, setRemoveTarget] = createSignal<RecurringSpending | null>(null);

  /** Delete the pending target. Throws so the ConfirmSheet reports the failure. */
  async function remove(): Promise<void> {
    const row = removeTarget();
    if (!row) return;
    setBusyId(row.id);
    try {
      await deleteRecurringSpending(row.id);
      rows.remove(row.id);
      props.onChanged?.();
    } finally {
      setBusyId(null);
    }
  }

  async function generateNow(): Promise<void> {
    setGenerating(true);
    try {
      const created = await generatePlannedSpending();
      props.onChanged?.();
      toast.success(
        created > 0 ? `طلّعنا ${toArabicDigits(created)} مستحقة` : 'كل شي بمكانه',
        created > 0 ? undefined : 'ما فيه شي يديد يستحق الحين',
      );
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="الفواتير المتكررة">
      <div class="flex flex-col gap-3">
        <rows.Section
          skeleton={
            <div class="flex flex-col gap-2.5">
              <For each={[0, 1]}>{() => <Skeleton height={62} radius="var(--radius-card)" />}</For>
            </div>
          }
          error={(retry) => (
            <EmptyState
              icon={RefreshCw}
              title="ما قدرنا نجيبها"
              description="جرّب مرة ثانية."
              action={
                <Button variant="secondary" onClick={() => retry()}>
                  حاول مرة ثانية
                </Button>
              }
            />
          )}
        >
          <Show
            when={rows.rows().length > 0}
            fallback={
              <EmptyState
                icon={RefreshCw}
                title="ما فيه فواتير متكررة"
                description="ضيف مخطط وشغّل «يتكرر» عشان يرد كل شهر بروحه."
              />
            }
          >
            <div class="flex flex-col gap-2.5">
              <For each={rows.rows()}>
                {(row) => (
                  <ListRow
                    title={row.title}
                    subtitle={
                      <span class={row.active ? undefined : 'opacity-60'}>
                        <span class="num">{formatBHD(row.amount)}</span> ·{' '}
                        <span class="num">{scheduleLabel(row)}</span> ·{' '}
                        {SPENDING_CATEGORY_LABELS[
                          row.category as keyof typeof SPENDING_CATEGORY_LABELS
                        ] ?? row.category}
                      </span>
                    }
                    trailing={
                      <span class="flex items-center gap-1">
                        <Switch
                          checked={row.active}
                          disabled={busyId() === row.id}
                          onChange={() => void toggleActive(row)}
                          ariaLabel={`تشغيل ${row.title}`}
                        />
                        <Button
                          variant="secondary"
                          leadingIcon={Trash2}
                          disabled={busyId() === row.id}
                          aria-label={`شيل ${row.title}`}
                          class="min-h-[36px] px-3 py-2 text-[12px]"
                          onClick={() => setRemoveTarget(row)}
                        >
                          شيل
                        </Button>
                      </span>
                    }
                  />
                )}
              </For>
            </div>
          </Show>
        </rows.Section>

        <p class="text-ink-soft text-[11px] leading-relaxed font-medium">
          إطفاء الفاتورة يوقّف تطليعها ويخلّي اللي طلع قبل مكانه. الشيل يمسحها نهائياً — واللي طلع
          منها يبقى بس بدون رابط.
        </p>

        <Button
          variant="secondary"
          fullWidth
          leadingIcon={RefreshCw}
          disabled={generating()}
          onClick={() => void generateNow()}
        >
          <Show when={!generating()} fallback="نطلّعها…">
            ولّدها الحين
          </Show>
        </Button>

        {/* Delete confirm. Kept outside the For so one sheet serves every row. */}
        <ConfirmSheet
          open={removeTarget() !== null}
          onOpenChange={(open) => {
            if (!open) setRemoveTarget(null);
          }}
          title="نشيل الفاتورة؟"
          body={
            <>
              <span class="text-ink font-bold">{removeTarget()?.title}</span> بتنمسح نهائياً وما
              بتطلع مرة ثانية. لو بس تبي توقفها هالشهر، أطفئها بالمفتاح.
            </>
          }
          consequence="اللي طلع منها قبل يبقى بالخطة بدون رابط — ولو رجّعتها بعدين، بتطلّع نفس التواريخ من يديد."
          confirmLabel="شيلها"
          pendingLabel="نشيلها…"
          confirmIcon={Trash2}
          successMessage="شلناها"
          onConfirm={remove}
        />
      </div>
    </Sheet>
  );
};
