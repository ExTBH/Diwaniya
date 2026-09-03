/**
 * MonthSection — القايد month management (الشهر): which month is open, what its
 * أقساط add up to, and the one action that composes it.
 *
 * THE MONTH IS COMPOSED, NEVER DEFAULTED. This section used to open a month on
 * one tap — provisioning everybody at `base_split` and computing a target from
 * `base_split × member_target` — and then ask القايد to fix الكبار afterwards.
 * Between those two acts the board stated amounts nobody had chosen. Now
 * «افتح شهر جديد» opens the composition sheet: every member, their own قسط, and
 * who is a كبير, all decided BEFORE anything is written. «عدّل الأقساط» is the
 * same sheet on an already-open month, so editing mid-month is one flow, not a
 * second one.
 *
 * The month it manages is the current CALENDAR month, as «افتح شهر جديد» always
 * meant — and when an earlier month is still open (somebody forgot to close it,
 * and the rest of the app treats THAT one as the current صندوق) the card says
 * so instead of letting the two quietly disagree.
 *
 * The target is not shown as a projection any more, because it is not one: it is
 * the sum of the month's own payment rows, kept in step by
 * `set_month_composition` (see fund/queries).
 *
 * Owns its own resources + their `<Section>` (skeleton + retry); the parent
 * passes the config, whose `base_split` is only what the sheet pre-fills.
 */
import { CalendarPlus, SlidersHorizontal } from 'lucide-solid';
import { Show, Suspense, type Component, createMemo, createSignal, lazy } from 'solid-js';
import { Badge, Button, Card, SkeletonCard } from '~/components/ui';
import { fetchCurrentFundMonth, fetchFundMonth } from '~/features/fund/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { fetchMonthPayments } from '~/features/payments/queries';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, formatDate, toArabicDigits } from '~/lib/format';
import { SectionRetry } from './SectionRetry';

/** The composition flow — its own async chunk, mounted only once opened. */
const ComposeMonthSheet = lazy(() => import('~/features/fund/components/ComposeMonthSheet'));

export interface MonthSectionProps {
  config: Diwaniya;
}

/** First day of the current calendar month as a YYYY-MM-DD date string. */
function firstOfThisMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

export const MonthSection: Component<MonthSectionProps> = (props) => {
  /**
   * The month this section manages is ALWAYS the current calendar one — that is
   * what «افتح شهر جديد» has always meant, and pinning it to whatever happens to
   * be open would make a month somebody forgot to close block the new one.
   */
  const month = firstOfThisMonth();

  /** This calendar month's own row — does it exist yet, and is it open? */
  const thisMonth = createRecordResource(
    () => month,
    (m: string) => fetchFundMonth(m),
    { key: 'month' },
  );

  /**
   * The month the REST of the app treats as current (the latest open one). Read
   * to catch the one state القايد needs told about: an older month still open.
   */
  const openMonth = createRecordResource(fetchCurrentFundMonth, { key: 'month' });

  /** The month's rows — what the sheet opens seeded from, and what it totals. */
  const rows = createListResource(
    () => month,
    (m: string) => fetchMonthPayments(m),
  );

  const isOpen = (): boolean => thisMonth.value() !== undefined;
  /** An EARLIER month is still collecting — the «ما نسيت تقفله؟» case. */
  const stragglerMonth = createMemo(() => {
    const open = openMonth.value();
    return open && open.month !== month ? open.month : null;
  });
  const owed = createMemo(() => rows.rows().reduce((sum, r) => sum + r.amount, 0));
  const majorCount = createMemo(() => rows.rows().filter((r) => r.is_major).length);

  const [composeOpen, setComposeOpen] = createSignal(false);
  // Latches once the sheet has been opened so the lazy chunk is fetched on demand
  // (not on route load) but the sheet stays mounted for its close animation.
  const [composeMounted, setComposeMounted] = createSignal(false);

  function openCompose(): void {
    setComposeMounted(true);
    setComposeOpen(true);
  }

  async function refresh(): Promise<void> {
    await Promise.all([thisMonth.refresh(), openMonth.refresh(), rows.refresh()]);
  }

  return (
    <Card>
      <section class="flex flex-col gap-3">
        <h2 class="text-ink font-heading text-[18px] font-bold">الشهر</h2>

        <thisMonth.Section
          skeleton={<SkeletonCard lines={2} />}
          error={(retry) => <SectionRetry retry={retry} />}
        >
          {/* Both load under this same skeleton — the rows feed the totals below
              and the sheet's seed, the open month feeds the straggler note. */}
          <rows.Sync />
          <openMonth.Sync />

          <div class="flex items-center justify-between gap-2">
            <span class="text-ink num text-[14px] font-bold">
              {formatDate(new Date(`${month}T00:00:00`))}
            </span>
            <Show when={isOpen()} fallback={<Badge variant="neutral">ما انفتح</Badge>}>
              <Badge variant="success">مفتوح</Badge>
            </Show>
          </div>

          {/* An earlier month left collecting — the app treats THAT one as the
              current صندوق, so say it out loud rather than letting the two
              disagree quietly. */}
          <Show when={stragglerMonth()}>
            {(straggler) => (
              <p class="text-ink-soft text-[11px] leading-relaxed">
                صندوق <span class="num">{formatDate(new Date(`${straggler()}T00:00:00`))}</span> لسا
                مفتوح — اقفله أول عشان الأقساط ما تتلخبط.
              </p>
            )}
          </Show>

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
              fallback="أول ما تفتح الشهر تحدّد قسط كل عضو وتعلّم الكبار — ما فيه أقساط جاهزة."
            >
              تقدر تعدّل قسط أي عضو أو تعلّمه كبير بأي وقت — واللي دفع يبقى واصل.
            </Show>
          </p>

          <Button
            variant={isOpen() ? 'secondary' : 'primary'}
            fullWidth
            leadingIcon={isOpen() ? SlidersHorizontal : CalendarPlus}
            onClick={openCompose}
          >
            {isOpen() ? 'عدّل أقساط الشهر' : 'افتح شهر جديد'}
          </Button>
        </thisMonth.Section>
      </section>

      {/* The composition — mounted only once opened (lazy chunk). */}
      <Show when={composeMounted()}>
        <Suspense fallback={null}>
          <ComposeMonthSheet
            open={composeOpen()}
            onOpenChange={setComposeOpen}
            month={month}
            prefill={props.config.base_split}
            current={rows.rows()}
            onSaved={() => void refresh()}
          />
        </Suspense>
      </Show>
    </Card>
  );
};
