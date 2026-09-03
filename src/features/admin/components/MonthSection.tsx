/**
 * MonthSection — القايد month management (الشهر): shows the current open fund
 * month (or "ما فتح صندوق") and a "افتح شهر جديد" action. Opening computes the
 * month as the first calendar day of the current month, computes the target, creates
 * the fund month, then provisions every member's unpaid payment row. The unique
 * constraint on an existing month is caught and surfaced as a friendly message.
 *
 * TARGET MATH — a NEW month opens at `base_split × member_target` and nothing
 * more. There is no configured الكبار default to project from any more: القايد
 * composes the month's دوران الكبار afterwards, member by member, and
 * `set_major_rotation` raises the stored target to match in the same transaction.
 * So the number shown here before composing is the floor, not a guess, and the
 * section says so — then hands القايد straight to the composition step, because
 * a month opened and never composed is the mistake this flow exists to prevent.
 *
 * Owns its own resources + their `<Section>` (skeleton + retry); the parent
 * passes the config. Opening a month refreshes them in place.
 */
import { CalendarPlus } from 'lucide-solid';
import { Show, type Component, createMemo, createSignal } from 'solid-js';
import { Badge, Button, Card, SkeletonCard } from '~/components/ui';
import {
  createFundMonth,
  fetchCurrentFundMonth,
  provisionMonthPayments,
} from '~/features/fund/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { createListResource, createRecordResource } from '~/lib/data';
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
  const current = createRecordResource(fetchCurrentFundMonth, { key: 'month' });

  // The month this section would open. Its rotation (usually empty for a month
  // that isn't open yet) decides whether the major portion is real or projected.
  const nextMonth = firstOfThisMonth();
  const rotation = createListResource(
    () => nextMonth,
    (month: string) => fetchMonthRotation(month),
    { key: 'member_id' },
  );

  const [busy, setBusy] = createSignal(false);

  /** The month's real الكبار portion — the sum of its rotation rows, or zero. */
  const majorTotal = createMemo(() => rotation.rows().reduce((sum, r) => sum + r.extra_amount, 0));

  /** True while القايد hasn't composed this month's الكبار yet. */
  const isUncomposed = createMemo(() => rotation.rows().length === 0);

  const target = (): number => props.config.base_split * props.config.member_target + majorTotal();

  async function onOpenMonth() {
    setBusy(true);
    const month = firstOfThisMonth();
    try {
      await createFundMonth({ month, target: target() });
      const provisioned = await provisionMonthPayments(month);
      // Refreshes reconcile in place — the card shows the newly opened month
      // without blinking back to its skeleton.
      await Promise.all([current.refresh(), rotation.refresh()]);
      toast.show(
        `فتحنا الشهر، وجهّزنا ${toArabicDigits(provisioned)} دفعة`,
        'success',
        'الحين رتّب الكبار فوق — اختر مين يدفع وحدّد حصة كل واحد.',
      );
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

        <current.Section
          skeleton={<SkeletonCard lines={2} />}
          error={(retry) => <SectionRetry retry={retry} />}
        >
          <Show
            when={current.value()}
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

          <p class="text-ink-soft num text-[12px]">هدف الشهر: {formatBHD(target())}</p>
          {/* Where the الكبار portion came from — or that it isn't there yet, so
                a target that is "just" the base split doesn't look like a bug. */}
          <p class="text-ink-soft text-[11px] leading-relaxed">
            <Show
              when={isUncomposed()}
              fallback={
                <span>
                  منها <span class="num">{formatBHD(majorTotal())}</span> من ترتيب الكبار الحالي
                </span>
              }
            >
              <span>
                <span class="num">
                  {toArabicDigits(props.config.member_target)} ×{' '}
                  {formatBHD(props.config.base_split)}
                </span>{' '}
                — الكبار ما انرتّبوا بعد، والهدف يزيد أول ما ترتّبهم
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
        </current.Section>
      </section>
    </Card>
  );
};
