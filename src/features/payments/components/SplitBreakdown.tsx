/**
 * SplitBreakdown — the القسط breakdown Card: the fixed base split plus the
 * دوران الكبار surcharge, summing to the expected fund total for a full month.
 * All amounts/digits go through lib/format (Arabic-Indic, BHD 3-dp).
 *
 * THE الكبار LINE IS THE SUM OF THE ACTUAL ROTATION ROWS, and there is nothing
 * to fall back to when there are none. `diwaniya.major_count` / `major_extra` are
 * gone: the group composes دوران الكبار per month with each member's own amount
 * (see ComposeRotationSheet), so no product of a count and a cut could state what
 * is actually owed. A month with no composition yet shows «ما انرتّبوا بعد» and a
 * الكبار total of zero, rather than inventing a projection.
 *
 * Purely presentational: both the rotation rows and the Diwaniya config are
 * passed in. It used to open its own `fetchCurrentFundMonth` + `fetchMonthRotation`
 * resources, which duplicated the month fetch the payments route had already made
 * and left the card blind to that route's refetches. The caller supplies the
 * <Suspense>/<ErrorBoundary> around it, as it already did.
 */
import type { Component } from 'solid-js';
import { For, Show, createMemo } from 'solid-js';
import { Card } from '~/components/ui';
import type { Diwaniya } from '~/features/fund/schema';
import type { RotationMember } from '~/features/rotation/schema';
import { formatBHD, toArabicDigits } from '~/lib/format';

export interface SplitBreakdownProps {
  diwaniya: Diwaniya;
  /** The month's rotation rows; `[]` for a month القايد hasn't composed yet. */
  rotation: RotationMember[];
}

export const SplitBreakdown: Component<SplitBreakdownProps> = (props) => {
  const rows = createMemo(() => props.rotation);

  /** True while القايد hasn't composed this month's الكبار yet. */
  const isUncomposed = createMemo(() => rows().length === 0);

  const majorTotal = createMemo(() => rows().reduce((sum, r) => sum + r.extra_amount, 0));

  const expectedTotal = (): number =>
    props.diwaniya.member_target * props.diwaniya.base_split + majorTotal();

  /**
   * Distinct amounts on the rotation, so a uniform month reads as the familiar
   * "٣×٣٠٫٠٠٠" while a hand-composed one shows each distinct cut instead of
   * pretending there is a single one.
   */
  const amountGroups = createMemo(() => {
    const counts = new Map<number, number>();
    for (const row of rows()) counts.set(row.extra_amount, (counts.get(row.extra_amount) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([amount, count]) => ({ amount, count }));
  });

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

        <div class="flex items-start justify-between gap-2">
          <span class="text-ink flex min-w-0 flex-col gap-0.5 text-[13px] font-bold">
            <Show when={!isUncomposed()} fallback={<span>الكبار — ما انرتّبوا بعد</span>}>
              <span class="num">الكبار {toArabicDigits(rows().length)}</span>
              {/* One line per distinct cut — a uniform month collapses to one. */}
              <span class="text-ink-soft num text-[11px] font-medium">
                <For each={amountGroups()}>
                  {(group, i) => (
                    <>
                      <Show when={i() > 0}> · </Show>
                      {toArabicDigits(group.count)}×{formatBHD(group.amount)}
                    </>
                  )}
                </For>
              </span>
            </Show>
          </span>
          <span class="num text-ink shrink-0 text-[13px] font-bold">{formatBHD(majorTotal())}</span>
        </div>

        <div class="bg-line h-px" aria-hidden="true" />

        <div class="flex items-center justify-between gap-2">
          <span class="text-maroon text-[13px] font-bold">المتوقّع للصندوق</span>
          <span class="num text-maroon text-[15px] font-bold">{formatBHD(expectedTotal())}</span>
        </div>

        <Show when={isUncomposed()}>
          <p class="text-ink-soft text-[11px] leading-relaxed">
            القايد ما رتّب الكبار لهالشهر بعد — الهدف يزيد أول ما يرتّبهم.
          </p>
        </Show>
      </div>
    </Card>
  );
};
