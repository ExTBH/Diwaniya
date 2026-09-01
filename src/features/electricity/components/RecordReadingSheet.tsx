/**
 * RecordReadingSheet — «سجّل القراءة» (القايد only).
 *
 * Two numbers and some photos. What makes this sheet worth reading is what it does
 * NOT collect: no usage, no bill. Both are derived server-side from this reading and
 * the previous month's, so there is no field here a typo could turn into a wrong
 * bill that looks right.
 *
 * The rate is prefilled from last month because it rarely changes and retyping five
 * decimals invites exactly the mistake the prefill avoids — but it stays editable
 * per month, because a past month must keep the rate it was actually billed at.
 *
 * Photos are uploaded FIRST and attached after the reading exists (they need its
 * id). An upload that succeeds and then fails to attach leaks an object into the
 * bucket, which is invisible and bounded — far better than blocking the reading,
 * which is the part that matters to the books.
 */
import { Camera, ImagePlus, Zap } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Button, Sheet } from '~/components/ui';
import { toArabicDigits, toLatinDigits } from '~/lib/format';
import { METER_ACCEPT, uploadMeterPhoto, validateMeterFile } from '~/lib/storage/meters';
import { toast } from '~/lib/toast';
import { addReadingPhoto, recordReading } from '../queries';
import { electricityReadingInsertSchema, type ElectricityReading } from '../schema';

export interface RecordReadingSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Last month's rate, prefilled into the form. Null when there is no history. */
  lastRate: number | null;
  /** Months that already have a reading — the unique key would reject a repeat. */
  takenMonths: string[];
  /** Called after a successful save so the host can refetch. */
  onRecorded?: (row: ElectricityReading) => void;
}

const FIELD_CLASS =
  'rounded-card border-line bg-surface text-ink w-full border p-[12px_14px] text-[14px] font-medium focus:outline-none focus:ring-2 focus:ring-[var(--maroon)]';

/** The first of the current month, as the `YYYY-MM-DD` the month column wants. */
function currentMonthKey(now: Date = new Date()): string {
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  return `${y}-${m}-01`;
}

/** «سبتمبر ٢٠٢٦» for a `YYYY-MM-01` key, without re-parsing through Date twice. */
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

function monthLabel(key: string): string {
  const [year, month] = key.split('-');
  return `${MONTHS[Number(month) - 1] ?? ''} ${toArabicDigits(year ?? '')}`;
}

/** The last 12 months, newest first — the only months worth offering. */
function monthOptions(now: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(currentMonthKey(d));
  }
  return out;
}

export const RecordReadingSheet: Component<RecordReadingSheetProps> = (props) => {
  const [month, setMonth] = createSignal(currentMonthKey());
  const [meterReading, setMeterReading] = createSignal('');
  const [rate, setRate] = createSignal('');
  const [note, setNote] = createSignal('');
  const [files, setFiles] = createSignal<File[]>([]);
  const [submitting, setSubmitting] = createSignal(false);

  // Reseed on every open: the prefilled rate comes from the host's latest data, and
  // the default month should follow the calendar, not whatever was open last time.
  createEffect(() => {
    if (!props.open) return;
    setMonth(currentMonthKey());
    setMeterReading('');
    setRate(props.lastRate === null ? '' : String(props.lastRate));
    setNote('');
    setFiles([]);
  });

  const available = createMemo(() =>
    monthOptions().filter((key) => !props.takenMonths.includes(key) || key === month()),
  );

  const parsed = createMemo(() =>
    electricityReadingInsertSchema.safeParse({
      month: month(),
      meter_reading: Number(toLatinDigits(meterReading())),
      rate: Number(toLatinDigits(rate())),
      note: note().trim() === '' ? null : note().trim(),
    }),
  );

  const canSubmit = createMemo(() => parsed().success && !submitting());

  function addFiles(picked: FileList | null): void {
    if (!picked) return;
    const accepted: File[] = [];
    for (const file of Array.from(picked)) {
      const invalid = validateMeterFile(file);
      if (invalid) {
        toast.error(invalid);
        continue;
      }
      accepted.push(file);
    }
    setFiles((current) => [...current, ...accepted]);
  }

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const result = parsed();
    if (!result.success) {
      toast.error('عبّي قراءة الميتر والسعر قبل لا تحفظ.');
      return;
    }

    setSubmitting(true);
    try {
      const row = await recordReading(result.data);

      // Photos after the row: they need its id. Each is independent, so one bad
      // photo does not lose the reading or the others.
      for (const file of files()) {
        try {
          const uploaded = await uploadMeterPhoto(file);
          await addReadingPhoto(row.id, uploaded);
        } catch (err) {
          console.warn('[electricity] a meter photo did not attach', err);
          toast.error('وحدة من الصور ما انرفعت — القراءة انحفظت.');
        }
      }

      props.onRecorded?.(row);
      props.onOpenChange(false);
      toast.success(
        'سجّلنا القراءة',
        row.amount === null ? 'أول قراءة، من الشهر الياي نحسب' : 'وضفناها للصرف',
      );
    } catch (err) {
      // The «الرقم أقل من الشهر اللي طاف» rejection is raised by the DB in Arabic
      // and is the single most useful thing we can show — pass it through rather
      // than flattening it into a generic failure.
      const message = err instanceof Error ? err.message : '';
      toast.error(message.includes('الرقم أقل') ? message : 'ما زبطت، حاول مرة ثانية.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange} title="سجّل القراءة">
      <form class="flex flex-col gap-4" onSubmit={(e) => void handleSubmit(e)}>
        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">أي شهر؟</span>
          <select
            value={month()}
            onChange={(e) => setMonth(e.currentTarget.value)}
            aria-label="شهر القراءة"
            class={FIELD_CLASS}
          >
            <For each={available()}>{(key) => <option value={key}>{monthLabel(key)}</option>}</For>
          </select>
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">قراءة الميتر</span>
          <input
            type="number"
            inputmode="decimal"
            min="0"
            step="0.001"
            value={meterReading()}
            onInput={(e) => setMeterReading(e.currentTarget.value)}
            dir="ltr"
            placeholder="45230"
            class={`${FIELD_CLASS} num text-start`}
            required
          />
          <span class="text-ink-soft text-[11px] leading-relaxed font-medium">
            الرقم اللي على الميتر نفسه — إحنا نحسب الفرق عن الشهر اللي طاف.
          </span>
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">سعر الكيلوواط (د.ب)</span>
          <input
            type="number"
            inputmode="decimal"
            min="0"
            step="0.00001"
            value={rate()}
            onInput={(e) => setRate(e.currentTarget.value)}
            dir="ltr"
            placeholder="0.029"
            class={`${FIELD_CLASS} num text-start`}
            required
          />
        </label>

        <label class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">ملاحظة (اختياري)</span>
          <input
            type="text"
            value={note()}
            onInput={(e) => setNote(e.currentTarget.value)}
            class={FIELD_CLASS}
          />
        </label>

        {/* Two ways in, both offered: the camera for the meter you're standing at,
            the gallery for the photo you already took. `capture` is an attribute,
            not a Web API, so it needs no capability gate — a browser that ignores
            it just shows the normal picker. */}
        <div class="flex flex-col gap-1.5">
          <span class="text-ink-soft text-[12px] font-bold">صور الميتر</span>
          <div class="flex gap-2">
            <label class="flex-1">
              <span class="sr-only">صوّر الميتر</span>
              <input
                type="file"
                accept={METER_ACCEPT}
                capture="environment"
                class="hidden"
                onChange={(e) => {
                  addFiles(e.currentTarget.files);
                  e.currentTarget.value = '';
                }}
              />
              <span class="rounded-card border-line bg-surface text-ink flex min-h-[44px] cursor-pointer items-center justify-center gap-2 border text-[13px] font-bold">
                <Camera size="1em" /> صوّر
              </span>
            </label>
            <label class="flex-1">
              <span class="sr-only">اختر من الصور</span>
              <input
                type="file"
                accept={METER_ACCEPT}
                multiple
                class="hidden"
                onChange={(e) => {
                  addFiles(e.currentTarget.files);
                  e.currentTarget.value = '';
                }}
              />
              <span class="rounded-card border-line bg-surface text-ink flex min-h-[44px] cursor-pointer items-center justify-center gap-2 border text-[13px] font-bold">
                <ImagePlus size="1em" /> من الصور
              </span>
            </label>
          </div>
          <Show when={files().length > 0}>
            <span class="text-ink-soft num text-[11px] font-medium">
              {toArabicDigits(files().length)} صور جاهزة
            </span>
          </Show>
        </div>

        <Button variant="gold" type="submit" fullWidth leadingIcon={Zap} disabled={!canSubmit()}>
          <Show when={!submitting()} fallback="نحفظ…">
            سجّل القراءة
          </Show>
        </Button>
      </form>
    </Sheet>
  );
};
