/**
 * Electricity (كهرباء الديوانية) — the monthly meter reading and the bill derived
 * from it.
 *
 * The screen is a hero for the current month's bill and a history below it. What it
 * shows is entirely server-derived: the app sends a meter reading and a rate, and
 * Postgres works out the usage, the amount and the صرف row. So there is nothing
 * here that can disagree with the books — that is the point of the feature.
 *
 * The BASELINE case is called out loudly rather than rendered as ٠٫٠٠٠ د.ب: the
 * first reading has no predecessor to subtract from, so it has no bill, and a zero
 * would read as a month where electricity was free.
 *
 * Recording is القايد-only (the button is gated by auth.isAdmin(); RLS is the real
 * guard). Photos open in the shared PhotoViewer.
 *
 * The readings are a createListResource: recording one refreshes the list in
 * place, so the new month's hero appears and the history below it keeps its
 * rows — the version signal used to be the resource's SOURCE, which sent the
 * whole screen back to a skeleton on every reading.
 */
import { createFileRoute } from '@tanstack/solid-router';
import { Plus, Zap } from 'lucide-solid';
import { For, Show, createEffect, createMemo, createSignal, on } from 'solid-js';
import {
  Button,
  Card,
  EmptyState,
  PhotoViewer,
  RaisedCard,
  SaduBand,
  SkeletonCard,
} from '~/components/ui';
import { RecordReadingSheet } from '~/features/electricity/components/RecordReadingSheet';
import { fetchReadings } from '~/features/electricity/queries';
import type { ReadingWithPhotos } from '~/features/electricity/schema';
import { useAuth } from '~/lib/auth';
import { createListResource } from '~/lib/data';
import { formatBHD, formatMonthYear, formatNumber, parseDateOnly } from '~/lib/format';
import { logSpendingSheet } from '~/features/spending/logSheet.store';

export const Route = createFileRoute('/_app/electricity')({
  component: ElectricityScreen,
});

/** Small inline retry surface for a section that failed to load. */
function SectionError(props: { retry: () => void }) {
  return (
    <EmptyState
      icon={Zap}
      title="ما قدرنا نجيب القراءات"
      description="جرّب مرة ثانية."
      action={
        <Button variant="secondary" onClick={props.retry}>
          حاول مرة ثانية
        </Button>
      }
    />
  );
}

/** «٣٨٠ ك.و.س» — usage with its unit, Arabic-Indic. */
function usageLabel(kwh: number): string {
  return `${formatNumber(Math.round(kwh))} ك.و.س`;
}

function ElectricityScreen() {
  const auth = useAuth();

  const readings = createListResource(fetchReadings);

  // A صرف logged anywhere else can be an electricity bill (the trigger writes
  // one), so keep following the shared version — as a refresh, not a re-fetch
  // from scratch.
  createEffect(
    on(
      () => logSpendingSheet.version(),
      () => void readings.refresh(),
      { defer: true },
    ),
  );

  const [recordOpen, setRecordOpen] = createSignal(false);
  const [photo, setPhoto] = createSignal<{ src: string; alt: string } | null>(null);

  /** Newest first, so [0] is the latest month — the hero. */
  const latest = createMemo<ReadingWithPhotos | null>(() => readings.rows()[0] ?? null);
  const history = createMemo<readonly ReadingWithPhotos[]>(() => readings.rows().slice(1));

  /** The rate to prefill: whatever the latest month was billed at. */
  const lastRate = createMemo(() => latest()?.rate ?? null);
  const takenMonths = createMemo(() => readings.rows().map((r) => r.month));

  /**
   * Recording writes a صرف row through a trigger, so the spending screens are stale
   * the moment this succeeds. Bumping the shared version is what refreshes them —
   * the same signal the log sheet uses — and the effect above refreshes this
   * screen's own list off it.
   */
  function handleRecorded(): void {
    logSpendingSheet.notifyChanged();
  }

  return (
    <>
      <SaduBand />
      <main class="flex flex-col gap-[18px] px-[18px] py-6">
        <h1 class="font-heading text-maroon text-3xl font-bold">الكهرباء</h1>

        <Show when={auth.isAdmin()}>
          <Button
            variant="primary"
            fullWidth
            leadingIcon={Plus}
            onClick={() => setRecordOpen(true)}
          >
            سجّل القراءة
          </Button>
        </Show>

        <readings.Section
          skeleton={<SkeletonCard lines={3} />}
          error={(retry) => <SectionError retry={retry} />}
        >
          <Show
            when={latest()}
            fallback={
              <EmptyState
                icon={Zap}
                title="ما فيه قراءات بعد"
                description="سجّل قراءة الميتر وإحنا نحسب الفاتورة ونضيفها للصرف."
              />
            }
          >
            {(current) => (
              <>
                {/* Hero — this month's bill. */}
                <RaisedCard>
                  <div class="flex flex-col gap-2">
                    <span class="text-[13px] font-bold opacity-80">
                      {formatMonthYear(parseDateOnly(current().month))}
                    </span>

                    <Show
                      when={current().amount !== null}
                      fallback={
                        <div class="flex flex-col gap-1">
                          <span class="font-heading text-[20px] font-bold">أول قراءة</span>
                          <span class="text-[12px] font-medium opacity-80">
                            من الشهر الياي نحسب — نبي قراءتين عشان نعرف الفرق.
                          </span>
                        </div>
                      }
                    >
                      <span class="num font-heading text-[34px] leading-tight font-bold">
                        {formatBHD(current().amount ?? 0)}
                      </span>
                      <span class="num text-[12px] font-medium opacity-80">
                        {usageLabel(current().usage_kwh ?? 0)} · {formatNumber(current().rate)} د.ب
                        للكيلوواط
                      </span>
                    </Show>

                    <span class="num text-[11px] font-medium opacity-70">
                      قراءة الميتر: {formatNumber(current().meter_reading)}
                    </span>
                  </div>
                </RaisedCard>

                <Show when={current().photos.length > 0}>
                  <PhotoStrip reading={current()} onOpen={setPhoto} />
                </Show>

                {/* History */}
                <Show when={history().length > 0}>
                  <section class="flex flex-col gap-2.5" aria-label="القراءات السابقة">
                    <h2 class="text-ink-soft text-[12px] font-bold">اللي طاف</h2>
                    <For each={history()}>
                      {(reading) => (
                        <Card>
                          <div class="flex flex-col gap-2">
                            <div class="flex items-baseline justify-between gap-2">
                              <span class="text-ink text-[14px] font-bold">
                                {formatMonthYear(parseDateOnly(reading.month))}
                              </span>
                              <Show
                                when={reading.amount !== null}
                                fallback={
                                  <span class="text-ink-soft text-[12px] font-bold">أول قراءة</span>
                                }
                              >
                                <span class="num text-maroon text-[16px] font-bold">
                                  {formatBHD(reading.amount ?? 0)}
                                </span>
                              </Show>
                            </div>
                            <span class="text-ink-soft num text-[11px] font-medium">
                              <Show when={reading.usage_kwh !== null}>
                                {usageLabel(reading.usage_kwh ?? 0)} ·{' '}
                              </Show>
                              الميتر {formatNumber(reading.meter_reading)}
                            </span>
                            <Show when={reading.note}>
                              {(note) => (
                                <span class="text-ink-soft text-[11px] font-medium">{note()}</span>
                              )}
                            </Show>
                            <Show when={reading.photos.length > 0}>
                              <PhotoStrip reading={reading} onOpen={setPhoto} />
                            </Show>
                          </div>
                        </Card>
                      )}
                    </For>
                  </section>
                </Show>
              </>
            )}
          </Show>
        </readings.Section>
      </main>

      <RecordReadingSheet
        open={recordOpen()}
        onOpenChange={setRecordOpen}
        lastRate={lastRate()}
        takenMonths={takenMonths()}
        onRecorded={() => handleRecorded()}
      />

      {/* Meter photos open full-screen in the shared viewer. */}
      <PhotoViewer
        open={photo() !== null}
        onOpenChange={(open) => {
          if (!open) setPhoto(null);
        }}
        src={photo()?.src ?? ''}
        alt={photo()?.alt ?? ''}
      />
    </>
  );
}

/**
 * A month's meter photos as thumbnails. `url` is the mint-once signed url stored on
 * the row — never re-signed here, which is what keeps these CDN hits.
 */
function PhotoStrip(props: {
  reading: ReadingWithPhotos;
  onOpen: (photo: { src: string; alt: string }) => void;
}) {
  const alt = (): string => `صورة ميتر ${formatMonthYear(parseDateOnly(props.reading.month))}`;

  return (
    <div class="flex gap-2 overflow-x-auto pb-1">
      <For each={props.reading.photos}>
        {(photo) => (
          <button
            type="button"
            class="rounded-card border-line shrink-0 overflow-hidden border"
            onClick={() => props.onOpen({ src: photo.url, alt: alt() })}
            aria-label={alt()}
          >
            <img src={photo.url} alt="" loading="lazy" class="h-[72px] w-[72px] object-cover" />
          </button>
        )}
      </For>
    </div>
  );
}
