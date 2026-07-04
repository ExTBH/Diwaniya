/**
 * FundPotCard — the Home hero (صندوق الشهر). RaisedCard with the big collected
 * amount (statLarge), a gold progress bar toward the month target, the remaining
 * line, a days-left chip and the paid-count line. All numbers/amounts go through
 * lib/format (Arabic-Indic, BHD 3-dp) — never raw.
 *
 * Pure presentational: takes an already-fetched FundSummary so the route owns the
 * resource/Suspense/ErrorBoundary wrapping.
 */
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { ProgressBar } from '~/components/ui';
import type { FundSummary } from '~/features/fund/schema';
import { formatBHD, toArabicDigits } from '~/lib/format';

export interface FundPotCardProps {
  summary: FundSummary;
}

export const FundPotCard: Component<FundPotCardProps> = (props) => {
  const remaining = (): number => Math.max(0, props.summary.target - props.summary.collected);

  return (
    <section
      class="rounded-raised text-on-maroon relative overflow-hidden p-[18px_20px] shadow-[0_12px_30px_var(--shadow)]"
      style={{ background: 'linear-gradient(155deg,#6e1f2a,#8a2733)' }}
      aria-label="صندوق الشهر"
    >
      {/* ornamentCorner motif — matches RaisedCard, bleeds from the inline-end/top corner */}
      <span
        aria-hidden="true"
        class="pointer-events-none absolute end-0 top-0 h-28 w-28"
        style={{
          background:
            'repeating-linear-gradient(45deg,rgba(244,233,213,0.07) 0 8px,transparent 8px 16px)',
          'mask-image': 'radial-gradient(circle at 100% 0, #000, transparent 72%)',
          '-webkit-mask-image': 'radial-gradient(circle at 100% 0, #000, transparent 72%)',
        }}
      />

      <div class="relative flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-gold-soft text-[13px] font-bold">صندوق الشهر</span>
          <Show when={props.summary.daysLeft > 0}>
            <span class="rounded-pill text-on-maroon num inline-flex items-center bg-black/25 px-[11px] py-[5px] text-[11px] font-bold">
              باقي {toArabicDigits(props.summary.daysLeft)} يوم
            </span>
          </Show>
        </div>

        <span class="num text-[40px] leading-none font-bold">
          {formatBHD(props.summary.collected)}
        </span>

        <ProgressBar
          value={props.summary.collected}
          max={props.summary.target}
          onMaroon
          label="تقدّم صندوق الشهر"
        />

        <span class="text-gold-soft num text-[12px]">
          الهدف {formatBHD(props.summary.target)} · باقي {formatBHD(remaining())}
        </span>

        <span class="num text-on-maroon/85 text-[12px]">
          {toArabicDigits(props.summary.paidCount)} من {toArabicDigits(props.summary.memberCount)}{' '}
          دفعوا
        </span>
      </div>
    </section>
  );
};
