/**
 * SplitBreakdown — the القسط breakdown Card: the fixed base split plus the
 * دوران الكبار surcharge (major_count members × major_extra), summing to the
 * expected fund total for a full month. Numbers come from the diwaniya config;
 * all amounts/digits go through lib/format (Arabic-Indic, BHD 3-dp).
 *
 * Pure presentational — takes the already-fetched Diwaniya config.
 */
import type { Component } from 'solid-js';
import { Card } from '~/components/ui';
import type { Diwaniya } from '~/features/fund/schema';
import { formatBHD, toArabicDigits } from '~/lib/format';

export interface SplitBreakdownProps {
  diwaniya: Diwaniya;
}

export const SplitBreakdown: Component<SplitBreakdownProps> = (props) => {
  const majorTotal = (): number => props.diwaniya.major_count * props.diwaniya.major_extra;
  const expectedTotal = (): number =>
    props.diwaniya.member_target * props.diwaniya.base_split + majorTotal();

  return (
    <Card aria-label="تفاصيل القسط">
      <div class="flex flex-col gap-3">
        <span class="text-ink-soft text-[12px] font-bold">القسط</span>

        <div class="flex items-center justify-between gap-2">
          <span class="text-ink text-[13px] font-bold">القسط الأساسي</span>
          <span class="num text-ink text-[13px] font-bold">
            {formatBHD(props.diwaniya.base_split)}
          </span>
        </div>

        <div class="bg-line h-px" aria-hidden="true" />

        <div class="flex items-center justify-between gap-2">
          <span class="text-ink text-[13px] font-bold">
            الكبار {toArabicDigits(props.diwaniya.major_count)}×
            {formatBHD(props.diwaniya.major_extra)}
          </span>
          <span class="num text-ink text-[13px] font-bold">{formatBHD(majorTotal())}</span>
        </div>

        <div class="bg-line h-px" aria-hidden="true" />

        <div class="flex items-center justify-between gap-2">
          <span class="text-maroon text-[13px] font-bold">المتوقّع للصندوق</span>
          <span class="num text-maroon text-[15px] font-bold">{formatBHD(expectedTotal())}</span>
        </div>
      </div>
    </Card>
  );
};
