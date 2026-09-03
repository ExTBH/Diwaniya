/**
 * RotationAdminSection — القايد view of دوران الكبار for the open month: the
 * members currently on the rotation (Avatar + name + gold "+extra" badge), the
 * month's real major total, and the ONE write path —
 * "رتّب/عدّل الكبار بيدك" (ComposeRotationSheet, lazily imported): pick any
 * members, type each one's own amount. It is also the EDIT path, opening seeded
 * from the current rotation, so adding somebody mid-month, raising or lowering a
 * cut, or dropping somebody are all the same flow.
 *
 * THERE IS NO RANDOM DRAW, and no configured count or cut behind it. The group
 * decided the composition is chosen fresh every month, per person, so a draw of
 * N members at one uniform amount could not express what they actually do — and
 * it was the last thing that needed `diwaniya.major_count` / `major_extra`, both
 * now dropped.
 *
 * The header badge and the total row read the ACTUAL rotation rows. There is no
 * longer any projection to fall back to: a month with no composition yet simply
 * has no الكبار portion.
 *
 * THE TARGET MISMATCH LINE. `set_major_rotation` normally carries
 * `fund_months.target` along with the composition, so the fund card's الهدف always
 * matches these rows. The one case it refuses is a target القايد hand-set — it will
 * not clobber that. This section therefore compares the month's STORED target
 * against `base_split × member_target + مجموع الكبار` and states the disagreement
 * when there is one, so a deliberately-custom goal stays visible rather than
 * looking like a bug. Admin-only on purpose: the group's fund card shows the target
 * the group actually owes, and doesn't need this bookkeeping.
 *
 * Owns its own resources + Suspense + ErrorBoundary; the parent passes the open
 * month (or null) and the group config.
 */
import { SlidersHorizontal } from 'lucide-solid';
import { For, Show, Suspense, createMemo, createSignal, lazy, type Component } from 'solid-js';
import { Badge, Button, Card, EmptyState, ListRow, SkeletonCard } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { fetchMonthRotation } from '~/features/rotation/queries';
import { fetchFundMonth } from '~/features/fund/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { createListResource, createRecordResource } from '~/lib/data';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { SectionRetry } from './SectionRetry';

/** Hand-composition flow — its own async chunk, off the admin route's initial load. */
const ComposeRotationSheet = lazy(
  () => import('~/features/rotation/components/ComposeRotationSheet'),
);

export interface RotationAdminSectionProps {
  /** The open fund month (first-of-month date string), or null if none is open. */
  month: string | null;
  config: Diwaniya;
}

function initialOf(name: string): string {
  return name.trim().charAt(0);
}

export const RotationAdminSection: Component<RotationAdminSectionProps> = (props) => {
  const rotation = createListResource(
    () => props.month,
    (month: string) => fetchMonthRotation(month),
    { key: 'member_id' },
  );

  // The month's STORED target, to compare against what the rotation implies.
  const fundMonth = createRecordResource(
    () => props.month,
    (month: string) => fetchFundMonth(month),
    { key: 'month' },
  );

  /**
   * Refresh both halves of the comparison after any write. Reconciled in place,
   * so re-composing الكبار updates the rows and the total where they are instead
   * of flashing this card back to a skeleton.
   */
  async function refreshAll(): Promise<void> {
    await Promise.all([rotation.refresh(), fundMonth.refresh()]);
  }

  const [composeOpen, setComposeOpen] = createSignal(false);
  // Latches once the compose sheet has been opened so the lazy chunk is fetched on
  // demand (not on route load) but the sheet stays mounted for its close animation.
  const [composeMounted, setComposeMounted] = createSignal(false);

  function openCompose(): void {
    setComposeMounted(true);
    setComposeOpen(true);
  }

  const rows = createMemo(() => rotation.rows());
  const hasDraw = (): boolean => rows().length > 0;
  /** The month's real major total — the sum of the actual rows, not a product. */
  const majorTotal = createMemo(() => rows().reduce((sum, r) => sum + r.extra_amount, 0));

  /**
   * The target this composition implies: base split × member target + the REAL
   * major total. Same formula `set_major_rotation` uses server-side.
   */
  const expectedTarget = createMemo(
    () => props.config.base_split * props.config.member_target + majorTotal(),
  );

  /**
   * The month's stored target when it disagrees with `expectedTarget`, else null.
   * Compared at the columns' 3-decimal precision so float arithmetic on
   * `base_split × member_target` can't invent a mismatch out of 0.0000001.
   */
  const storedTargetMismatch = createMemo(() => {
    const stored = fundMonth.value()?.target ?? null;
    if (stored === null) return null;
    const round3 = (n: number): number => Math.round(n * 1000) / 1000;
    return round3(stored) === round3(expectedTarget()) ? null : stored;
  });

  return (
    <Card>
      <section class="flex flex-col gap-3">
        <header class="flex items-center justify-between gap-2">
          <h2 class="text-ink font-heading text-[18px] font-bold">دوران الكبار</h2>
          {/* The real composition, or nothing — there is no projection now. */}
          <Show when={hasDraw()}>
            <Badge variant="neutral">
              <span class="num">
                {toArabicDigits(rows().length)} · {formatBHD(majorTotal())}
              </span>
            </Badge>
          </Show>
        </header>

        <Show
          when={props.month}
          fallback={
            <p class="text-ink-soft text-[13px] leading-relaxed">
              افتح صندوق الشهر أول، وبعدها رتّب الكبار وحدّد حصة كل واحد.
            </p>
          }
        >
          {(month) => (
            <>
              <rotation.Section
                skeleton={<SkeletonCard lines={3} />}
                error={(retry) => <SectionRetry retry={retry} />}
              >
                <Show
                  when={hasDraw()}
                  fallback={
                    <EmptyState
                      icon={SlidersHorizontal}
                      title="ما ترتّب الكبار بعد"
                      description="اختر مين يدفع هالشهر وحدّد حصة كل واحد — تقدر تعدّلها بأي وقت."
                    />
                  }
                >
                  <div class="flex flex-col gap-2">
                    <For each={rows()}>
                      {(member) => {
                        const name = (): string => member.profiles?.display_name ?? 'عضو';
                        return (
                          <ListRow
                            leading={
                              <MemberAvatar
                                memberId={member.member_id}
                                name={name()}
                                size="list"
                                initials={initialOf(name())}
                                src={member.profiles?.avatar_url ?? undefined}
                                alt={name()}
                                ring="highlight"
                              />
                            }
                            title={name()}
                            trailing={
                              <Badge variant="warning">
                                <span class="num">+{formatBHD(member.extra_amount)}</span>
                              </Badge>
                            }
                          />
                        );
                      }}
                    </For>

                    {/* The month's real major total — sums the rows above. */}
                    <div class="flex items-center justify-between gap-2 px-[13px] pt-1">
                      <span class="text-ink-soft text-[12px] font-bold">مجموع الكبار</span>
                      <span class="num text-maroon text-[14px] font-bold">
                        {formatBHD(majorTotal())}
                      </span>
                    </div>
                  </div>
                </Show>

                {/* The stored fund target normally follows the rows above (one
                    transaction). It only lags when القايد hand-set it, which we
                    refuse to overwrite — so state the disagreement plainly. */}
                <Show when={storedTargetMismatch()}>
                  {(stored) => (
                    <p class="text-ink-soft text-[11px] leading-relaxed">
                      {/* No trailing period after an amount — formatBHD already
                          ends in "د.ب." and a second dot reads as a typo. */}
                      هدف الشهر المسجّل <span class="num">{formatBHD(stored())}</span> — مضبوط بيدك،
                      وما نغيّره. حساب الكبار الحالي يطلّع{' '}
                      <span class="num">{formatBHD(expectedTarget())}</span>
                    </p>
                  )}
                </Show>

                <div class="mt-1 flex flex-col gap-2">
                  <Button
                    variant={hasDraw() ? 'secondary' : 'gold'}
                    fullWidth
                    leadingIcon={SlidersHorizontal}
                    onClick={openCompose}
                  >
                    {hasDraw() ? 'عدّل الكبار' : 'رتّب الكبار'}
                  </Button>
                </div>
              </rotation.Section>

              {/* Hand-composition — mounted only once opened (lazy chunk). */}
              <Show when={composeMounted()}>
                <Suspense fallback={null}>
                  <ComposeRotationSheet
                    open={composeOpen()}
                    onOpenChange={setComposeOpen}
                    month={month()}
                    current={rows()}
                    onSaved={() => {
                      void refreshAll();
                    }}
                  />
                </Suspense>
              </Show>
            </>
          )}
        </Show>
      </section>
    </Card>
  );
};
