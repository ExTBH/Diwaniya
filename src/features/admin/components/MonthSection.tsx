/**
 * MonthSection — القايد month management (الشهر): which month he is running, what
 * its أقساط add up to, and the acts that open, edit and close it.
 *
 * THE MONTH IS COMPOSED, NEVER DEFAULTED. «افتح شهر …» opens the composition
 * sheet: every member, their own قسط, and who is a كبير, all decided BEFORE
 * anything is written. «عدّل أقساط الشهر» is the same sheet on an already-open
 * month, so editing mid-month is one flow, not a second one.
 *
 * WHICH MONTH. This card used to manage the current CALENDAR month, full stop,
 * and nothing anywhere could close a month — so a month nobody closed stayed
 * open forever beside the new one, and the card could only apologise for it with
 * a «لسا مفتوح» note. Now closing is a real act (`close_month`) and the database
 * refuses a second open month, so the card manages exactly one:
 *
 *   • the latest OPEN month, if there is one — that is the صندوق the rest of the
 *     app is showing, and a month left open past its calendar end is not a
 *     straggler to warn about any more, it is simply the month to close;
 *   • otherwise the NEXT month to open: the later of this calendar month and the
 *     month after the latest closed one. The second half is what makes an EARLY
 *     close work — close September on the 20th and the card offers October, not
 *     the September it just closed. The calendar half covers a group that let a
 *     few months pass without opening any: it resumes at today, not at the gap.
 *
 * "This calendar month" is Asia/Bahrain's, because that is the clock
 * `set_month_composition` checks its «no further ahead than next month» guard
 * against — a phone set to another timezone must not offer a month the server
 * will refuse. When the next month is still out of reach (September was opened
 * early AND closed early) the card says when it unlocks instead of offering a
 * button that can only fail.
 *
 * CLOSING. «سكّر الشهر» opens `CloseMonthSheet`, which names who is still unpaid
 * or claimed — those rows survive the close and stay collectable. After it lands
 * the managed-month record is refreshed, its KEY moves to the next month, and the
 * rows list (keyed on that month) is stale for a beat: it shows its skeleton
 * rather than holding the closed month's rows under the next month's heading.
 *
 * The target is not shown as a projection: it is the sum of the month's own
 * payment rows, kept in step by `set_month_composition` (see fund/queries).
 *
 * Owns its own resources + their `<Section>` (skeleton + retry); the parent
 * passes the config, whose `base_split` is only what the sheet pre-fills. Both
 * sheets are lazy chunks, mounted on first open.
 */
import { CalendarPlus, Lock, SlidersHorizontal } from 'lucide-solid';
import { Show, Suspense, type Component, createMemo, createSignal, lazy } from 'solid-js';
import { Badge, Button, Card, SkeletonCard } from '~/components/ui';
import { fetchCurrentFundMonth, fetchLatestClosedFundMonth } from '~/features/fund/queries';
import type { Diwaniya, FundMonth } from '~/features/fund/schema';
import type { MemberPayment } from '~/features/payments/schema';
import { fetchMonthPayments } from '~/features/payments/queries';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, formatMonthYear, parseDateOnly, toArabicDigits } from '~/lib/format';
import { SectionRetry } from './SectionRetry';

/** The composition flow — its own async chunk, mounted only once opened. */
const ComposeMonthSheet = lazy(() => import('~/features/fund/components/ComposeMonthSheet'));
/** The close confirm — its own async chunk too; opened once a month at most. */
const CloseMonthSheet = lazy(() => import('~/features/fund/components/CloseMonthSheet'));

export interface MonthSectionProps {
  config: Diwaniya;
}

/** The month the card is running, and its row when that month is open. */
interface ManagedMonth {
  /** First-of-month key (`YYYY-MM-01`). */
  month: string;
  /** The open `fund_months` row, or null when this month is still to be opened. */
  open: FundMonth | null;
}

/** `YYYY-MM-01` shifted by `n` whole months. Pure string/UTC math — no timezone. */
function addMonths(month: string, n: number): string {
  const [y = 1970, m = 1] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${String(d.getUTCFullYear())}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

const bahrainMonthFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bahrain',
  year: 'numeric',
  month: '2-digit',
});

/**
 * First day of the current calendar month in Asia/Bahrain — the clock the
 * server's +1-month guard uses, whatever timezone the phone is set to.
 */
function bahrainThisMonth(): string {
  const parts = bahrainMonthFormatter.formatToParts(new Date());
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}-01`;
}

/**
 * Which month القايد is running — see the module note. Both reads go out
 * together; month keys are `YYYY-MM-DD`, so string order IS date order.
 */
async function fetchManagedMonth(): Promise<ManagedMonth> {
  const [open, closed] = await Promise.all([fetchCurrentFundMonth(), fetchLatestClosedFundMonth()]);
  if (open) return { month: open.month, open };

  const calendar = bahrainThisMonth();
  const afterClosed = closed ? addMonths(closed.month, 1) : calendar;
  return { month: afterClosed > calendar ? afterClosed : calendar, open: null };
}

const monthLabel = (month: string): string => formatMonthYear(parseDateOnly(month));

export const MonthSection: Component<MonthSectionProps> = (props) => {
  /**
   * Keyed on `month`: after a close the refetch comes back with the NEXT month,
   * and reconcile replaces the record rather than merging two months into one.
   */
  const managed = createRecordResource(fetchManagedMonth, { key: 'month' });

  const month = (): string | undefined => managed.value()?.month;

  /**
   * The managed month's rows — what the totals add up, what the close sheet lists
   * as outstanding, and what the compose sheet opens seeded from. Keyed on the
   * managed month, so a close makes it `stale()` until the next month's rows land.
   */
  const rows = createListResource(month, (m: string) => fetchMonthPayments(m));

  const isOpen = (): boolean => (managed.value()?.open ?? null) !== null;

  /**
   * The month to open is past what the server allows (next calendar month at the
   * most) — only reachable after opening a month early AND closing it early.
   * The server refuses it anyway; this just keeps the button from promising it.
   */
  const tooEarly = (): boolean => {
    const m = month();
    return !isOpen() && m !== undefined && m > addMonths(bahrainThisMonth(), 1);
  };

  const owed = createMemo(() => rows.rows().reduce((sum, r) => sum + r.amount, 0));
  const majorCount = createMemo(() => rows.rows().filter((r) => r.is_major).length);

  // Each sheet latches once opened, so its lazy chunk is fetched on demand (not
  // on route load) but it stays mounted for its close animation.
  // The compose latch is keyed on the month (see the mount below); the close
  // sheet needs no key — it holds no draft, and `closing` is re-snapshotted on
  // every open.
  const [composeOpen, setComposeOpen] = createSignal(false);
  const [composeMounted, setComposeMounted] = createSignal(false);
  const [closeOpen, setCloseOpen] = createSignal(false);
  /**
   * What the close sheet is ABOUT, snapshotted when it opens. A successful close
   * moves the managed month on while the sheet is still animating out — reading
   * the live month/rows would flip its copy to next month's (empty) board
   * mid-animation. Non-null doubles as the mount latch.
   */
  const [closing, setClosing] = createSignal<{
    month: string;
    rows: MemberPayment[];
  } | null>(null);

  function openCompose(): void {
    setComposeMounted(true);
    setComposeOpen(true);
  }

  function openClose(): void {
    const m = month();
    if (m === undefined) return;
    setClosing({ month: m, rows: [...rows.rows()] });
    setCloseOpen(true);
  }

  /**
   * Server-derived on both counts: a composition changes the rows AND may open
   * the month; a close changes which month is managed. Neither re-suspends — a
   * month change surfaces through `rows.stale()` below.
   */
  async function refresh(): Promise<void> {
    const before = month();
    await managed.refresh();
    // A new key already refetched the rows (source change); only a same-month
    // write needs them pulled again.
    if (month() === before) await rows.refresh();
  }

  return (
    <Card>
      <section class="flex flex-col gap-3">
        <h2 class="text-ink font-heading text-[18px] font-bold">الشهر</h2>

        <managed.Section
          skeleton={<SkeletonCard lines={2} />}
          error={(retry) => <SectionRetry retry={retry} />}
        >
          {/* The rows load under this same skeleton — they feed the totals and
              both sheets. */}
          <rows.Sync />

          {/* A close moved the key to the next month: its rows are in flight, and
              holding the closed month's under the new heading would be a lie. */}
          <Show when={!rows.stale() && month()} fallback={<SkeletonCard lines={2} />}>
            {(m) => (
              <>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-ink num text-[14px] font-bold">{monthLabel(m())}</span>
                  <Show when={isOpen()} fallback={<Badge variant="neutral">ما انفتح</Badge>}>
                    <Badge variant="success">مفتوح</Badge>
                  </Show>
                </div>

                {/* What the month's أقساط add up to — the target IS this sum. */}
                <Show when={isOpen()}>
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-ink-soft text-[12px] font-bold">
                      مجموع الأقساط
                      <Show when={majorCount() > 0}>
                        <span class="text-ink-mute num font-medium">
                          {' '}
                          · {toArabicDigits(majorCount())} من الكبار
                        </span>
                      </Show>
                    </span>
                    <span class="num text-maroon text-[14px] font-bold">{formatBHD(owed())}</span>
                  </div>
                </Show>

                <p class="text-ink-soft text-[11px] leading-relaxed">
                  <Show
                    when={isOpen()}
                    fallback={
                      <Show
                        when={tooEarly()}
                        fallback="أول ما تفتح الشهر تحدّد قسط كل عضو وتعلّم الكبار — ما فيه أقساط جاهزة."
                      >
                        سكّرت الشهر بدري — تقدر تفتح{' '}
                        <span class="num font-bold">{monthLabel(m())}</span> أول ما يدخل{' '}
                        <span class="num font-bold">{monthLabel(addMonths(m(), -1))}</span>.
                      </Show>
                    }
                  >
                    تقدر تعدّل قسط أي عضو أو تعلّمه كبير بأي وقت، ولما يخلص الشهر — أو قبل — سكّره
                    وافتح اللي بعده.
                  </Show>
                </p>

                <Show
                  when={isOpen()}
                  fallback={
                    <Button
                      variant="primary"
                      fullWidth
                      leadingIcon={CalendarPlus}
                      disabled={tooEarly()}
                      onClick={openCompose}
                    >
                      افتح شهر {monthLabel(m())}
                    </Button>
                  }
                >
                  <div class="flex flex-col gap-2">
                    <Button
                      variant="secondary"
                      fullWidth
                      leadingIcon={SlidersHorizontal}
                      onClick={openCompose}
                    >
                      عدّل أقساط الشهر
                    </Button>
                    <Button variant="primary" fullWidth leadingIcon={Lock} onClick={openClose}>
                      سكّر الشهر
                    </Button>
                  </div>
                </Show>
              </>
            )}
          </Show>
        </managed.Section>
      </section>

      {/* The composition — mounted only once opened (lazy chunk). KEYED on the
          month: a close moves the card to the next month, and that must be a
          fresh sheet — an unkeyed one kept September's draft (amounts + كبار
          marks) and pre-filled October with it. */}
      <Show when={composeMounted() && month()} keyed>
        {(m) => (
          <Suspense fallback={null}>
            <ComposeMonthSheet
              open={composeOpen()}
              onOpenChange={setComposeOpen}
              month={m}
              prefill={props.config.base_split}
              current={rows.rows()}
              onSaved={() => void refresh()}
            />
          </Suspense>
        )}
      </Show>

      {/* The close confirm — mounted only once opened (lazy chunk). */}
      <Show when={closing()}>
        {(c) => (
          <Suspense fallback={null}>
            <CloseMonthSheet
              open={closeOpen()}
              onOpenChange={setCloseOpen}
              month={c().month}
              rows={c().rows}
              onClosed={() => void refresh()}
              onAlreadyClosed={() => void refresh()}
            />
          </Suspense>
        )}
      </Show>
    </Card>
  );
};
