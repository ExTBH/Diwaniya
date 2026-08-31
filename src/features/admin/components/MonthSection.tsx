/**
 * MonthSection — القايد month management (الشهر): shows the current open fund
 * month (or "ما فتح صندوق") and a "افتح شهر جديد" action. Opening computes the
 * month as the first calendar day of the current month, computes the target, creates
 * the fund month, then provisions every member's unpaid payment row. The unique
 * constraint on an existing month is caught and surfaced as a friendly message.
 *
 * TARGET MATH — the دوران الكبار portion is the SUM of the month's actual
 * major_rotation rows, not `major_count × major_extra`. That product is only valid
 * while every كبير pays the same configured cut; القايد can now hand-compose a
 * month with any number of members at any per-member amount, so the product would
 * quietly understate (or overstate) the month's real goal. The configured pair is
 * used only as the projection for a month that has no rotation yet — which is the
 * normal case when opening a brand-new month.
 *
 * Owns its own resources + Suspense + ErrorBoundary; the parent passes the config.
 */
import { CalendarPlus } from 'lucide-solid';
import {
  ErrorBoundary,
  Show,
  Suspense,
  type Component,
  createMemo,
  createResource,
  createSignal,
} from 'solid-js';
import { Badge, Button, Card, SkeletonCard } from '~/components/ui';
import {
  createFundMonth,
  fetchCurrentFundMonth,
  provisionMonthPayments,
} from '~/features/fund/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { formatBHD, formatDate, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import { SectionRetry } from './SectionRetry';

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

/** Postgres unique-violation (the month already exists). */
function isDuplicate(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

export const MonthSection: Component<MonthSectionProps> = (props) => {
  const [current, { refetch }] = createResource(fetchCurrentFundMonth);

  // The month this section would open. Its rotation (usually empty for a month
  // that isn't open yet) decides whether the major portion is real or projected.
  const nextMonth = firstOfThisMonth();
  const [rotation, { refetch: refetchRotation }] = createResource(
    () => nextMonth,
    fetchMonthRotation,
  );

  const [busy, setBusy] = createSignal(false);

  /**
   * The month's major portion: the sum of its actual rotation rows once any
   * exist, otherwise the configured projection (major_count × major_extra).
   */
  const majorTotal = createMemo(() => {
    const rows = rotation.state === 'ready' ? (rotation() ?? []) : [];
    if (rows.length > 0) return rows.reduce((sum, r) => sum + r.extra_amount, 0);
    return props.config.major_count * props.config.major_extra;
  });

  /** True while the major portion is a projection rather than a real composition. */
  const isProjected = createMemo(
    () => (rotation.state === 'ready' ? (rotation()?.length ?? 0) : 0) === 0,
  );

  const target = (): number => props.config.base_split * props.config.member_target + majorTotal();

  async function onOpenMonth() {
    setBusy(true);
    const month = firstOfThisMonth();
    try {
      await createFundMonth({ month, target: target() });
      const provisioned = await provisionMonthPayments(month);
      await Promise.all([refetch(), refetchRotation()]);
      toast.success(`فتحنا الشهر، وجهّزنا ${toArabicDigits(provisioned)} دفعة.`);
    } catch (err) {
      if (isDuplicate(err)) {
        toast.error('هالشهر مفتوح من قبل — ما نقدر نفتحه مرتين.');
      } else {
        toast.error('ما قدرنا نفتح الشهر. جرّب مرة ثانية.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <section class="flex flex-col gap-3">
        <h2 class="text-ink font-heading text-[18px] font-bold">الشهر</h2>

        <ErrorBoundary fallback={(_e, reset) => <SectionRetry reset={reset} />}>
          <Suspense fallback={<SkeletonCard lines={2} />}>
            <Show
              when={current()}
              fallback={<p class="text-ink-soft text-[13px]">ما فتح صندوق هالشهر بعد.</p>}
            >
              {(month) => (
                <div class="flex items-center justify-between gap-2">
                  <span class="text-ink num text-[14px] font-bold">
                    {formatDate(new Date(`${month().month}T00:00:00`))}
                  </span>
                  <Badge variant="success">مفتوح</Badge>
                </div>
              )}
            </Show>

            <p class="text-ink-soft num text-[12px]">هدف الشهر الجديد: {formatBHD(target())}</p>
            {/* Say WHERE the الكبار portion came from, so a hand-composed month
                doesn't look like the numbers drifted from the settings. */}
            <p class="text-ink-soft text-[11px] leading-relaxed">
              <Show
                when={isProjected()}
                fallback={
                  <span>
                    منها <span class="num">{formatBHD(majorTotal())}</span> من ترتيب الكبار الحالي
                  </span>
                }
              >
                <span>
                  منها <span class="num">{formatBHD(majorTotal())}</span> كبار على الإعدادات (
                  <span class="num">{toArabicDigits(props.config.major_count)}</span> ×{' '}
                  <span class="num">{formatBHD(props.config.major_extra)}</span>)
                </span>
              </Show>
            </p>

            <Button
              variant="primary"
              fullWidth
              leadingIcon={CalendarPlus}
              disabled={busy()}
              onClick={() => void onOpenMonth()}
            >
              {busy() ? 'نفتح…' : 'افتح شهر جديد'}
            </Button>
          </Suspense>
        </ErrorBoundary>
      </section>
    </Card>
  );
};
