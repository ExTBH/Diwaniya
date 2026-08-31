/**
 * SplitBreakdown — the القسط breakdown Card: the fixed base split plus the
 * دوران الكبار surcharge, summing to the expected fund total for a full month.
 * All amounts/digits go through lib/format (Arabic-Indic, BHD 3-dp).
 *
 * THE الكبار LINE IS THE SUM OF THE ACTUAL ROTATION ROWS, not
 * `major_count × major_extra`. That product only holds while every كبير pays the
 * same configured cut; القايد can hand-compose a month with any number of members
 * at any per-member amount (see ComposeRotationSheet), and the product would then
 * misstate what the group actually owes. The configured pair is shown only as the
 * projection for a month that has no rotation yet, and is labelled as such.
 *
 * It owns the rotation read rather than taking it as a prop so the card stays
 * self-contained wherever it's composed; the base split and the projection
 * fallback still come from the passed-in Diwaniya config. The caller supplies the
 * <Suspense>/<ErrorBoundary> around it, as it already did.
 */
import type { Component } from 'solid-js';
import { For, Show, createMemo, createResource } from 'solid-js';
import { Card } from '~/components/ui';
import { fetchCurrentFundMonth } from '~/features/fund/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { formatBHD, toArabicDigits } from '~/lib/format';

export interface SplitBreakdownProps {
  diwaniya: Diwaniya;
}

export const SplitBreakdown: Component<SplitBreakdownProps> = (props) => {
  const [month] = createResource(fetchCurrentFundMonth);
  // Keyed off the open month; a null month leaves the rotation un-fetched.
  const monthKey = (): string | null => (month.state === 'ready' ? (month()?.month ?? null) : null);
  const [rotation] = createResource(monthKey, fetchMonthRotation);

  const rows = createMemo(() => (rotation.state === 'ready' ? (rotation() ?? []) : []));

  /** True while no rotation exists yet — the الكبار line is a projection. */
  const isProjected = createMemo(() => rows().length === 0);

  const majorTotal = createMemo(() =>
    isProjected()
      ? props.diwaniya.major_count * props.diwaniya.major_extra
      : rows().reduce((sum, r) => sum + r.extra_amount, 0),
  );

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
            <Show
              when={!isProjected()}
              fallback={
                <span class="num">
                  الكبار {toArabicDigits(props.diwaniya.major_count)}×
                  {formatBHD(props.diwaniya.major_extra)}
                </span>
              }
            >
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

        <Show when={isProjected()}>
          <p class="text-ink-soft text-[11px] leading-relaxed">
            الكبار ما انسحبوا لهالشهر بعد — الرقم على الإعدادات لين القايد يرتّبهم.
          </p>
        </Show>
      </div>
    </Card>
  );
};
