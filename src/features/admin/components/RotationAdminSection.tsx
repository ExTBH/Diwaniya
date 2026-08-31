/**
 * RotationAdminSection — القايد view of دوران الكبار for the open month: the
 * members currently on the rotation (Avatar + name + gold "+extra" badge), the
 * month's REAL major total, and two write paths:
 *
 *   * "اسحب الكبار / أعد السحب" — the random draw (the fast path most months):
 *     `diwaniya.major_count` employed members at the configured `major_extra`.
 *     Destructive, so it is confirmed through a bottom Sheet.
 *   * "رتّب بيدك" — hand-composition (ComposeRotationSheet, lazily imported):
 *     any number of eligible members, each at their own amount. Also the edit
 *     path — it opens seeded from the current rotation.
 *
 * The header badge and the total row read the ACTUAL rotation rows, never
 * `major_count × major_extra` — once amounts vary per member that product is
 * simply wrong. The configured pair is shown only as the draw's default, and only
 * while no rotation exists for the month.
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
import { Dices, SlidersHorizontal } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
  lazy,
  type Component,
} from 'solid-js';
import { Badge, Button, Card, EmptyState, ListRow, Sheet, SkeletonCard } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { fetchMonthRotation, runDraw } from '~/features/rotation/queries';
import { fetchFundMonth } from '~/features/fund/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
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
  const [rotation, { refetch }] = createResource(
    () => props.month,
    (month) => fetchMonthRotation(month),
  );

  // The month's STORED target, to compare against what the rotation implies.
  const [fundMonth, { refetch: refetchFundMonth }] = createResource(
    () => props.month,
    (month) => fetchFundMonth(month),
  );

  /** Refetch both halves of the comparison after any write. */
  async function refetchAll(): Promise<void> {
    await Promise.all([refetch(), refetchFundMonth()]);
  }

  const [confirmOpen, setConfirmOpen] = createSignal(false);
  const [drawing, setDrawing] = createSignal(false);
  const [composeOpen, setComposeOpen] = createSignal(false);
  // Latches once the compose sheet has been opened so the lazy chunk is fetched on
  // demand (not on route load) but the sheet stays mounted for its close animation.
  const [composeMounted, setComposeMounted] = createSignal(false);

  async function onConfirmDraw() {
    const month = props.month;
    if (!month) return;
    setDrawing(true);
    try {
      const { result } = await runDraw(month);
      await refetchAll();
      setConfirmOpen(false);
      toast.success('سحبنا الكبار لهالشهر');

      // Same no-clobber story as the compose sheet: the draw landed, but a
      // hand-set month target was left untouched. Say it out loud.
      if (!result.target_synced && result.target !== result.target_expected) {
        toast.show(
          'خلّينا هدف الشهر مثل ما هو',
          'info',
          `مضبوط بيدك على ${formatBHD(result.target ?? 0)}، وحساب الكبار يطلّع ${formatBHD(result.target_expected ?? 0)}`,
        );
      }
    } catch {
      toast.error('ما قدرنا نسحب الكبار. جرّب مرة ثانية.');
    } finally {
      setDrawing(false);
    }
  }

  function openCompose(): void {
    setComposeMounted(true);
    setComposeOpen(true);
  }

  const rows = createMemo(() => rotation() ?? []);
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
    const stored = fundMonth.state === 'ready' ? (fundMonth()?.target ?? null) : null;
    if (stored === null) return null;
    const round3 = (n: number): number => Math.round(n * 1000) / 1000;
    return round3(stored) === round3(expectedTarget()) ? null : stored;
  });

  return (
    <Card>
      <section class="flex flex-col gap-3">
        <header class="flex items-center justify-between gap-2">
          <h2 class="text-ink font-heading text-[18px] font-bold">دوران الكبار</h2>
          {/* Real composition once one exists; otherwise the draw's defaults. */}
          <Badge variant="neutral">
            <Show
              when={hasDraw()}
              fallback={
                <span class="num">
                  {toArabicDigits(props.config.major_count)} × {formatBHD(props.config.major_extra)}
                </span>
              }
            >
              <span class="num">
                {toArabicDigits(rows().length)} · {formatBHD(majorTotal())}
              </span>
            </Show>
          </Badge>
        </header>

        <Show
          when={props.month}
          fallback={
            <p class="text-ink-soft text-[13px] leading-relaxed">
              افتح صندوق الشهر أول، وبعدها تقدر تسحب الكبار أو ترتّبهم بيدك.
            </p>
          }
        >
          {(month) => (
            <ErrorBoundary fallback={(_e, reset) => <SectionRetry reset={reset} />}>
              <Suspense fallback={<SkeletonCard lines={3} />}>
                <Show
                  when={hasDraw()}
                  fallback={
                    <EmptyState
                      icon={Dices}
                      title="ما انسحبوا الكبار بعد"
                      description="اسحبهم عشوائياً من الموظفين، أو رتّبهم بيدك وحدّد مبلغ كل واحد."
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
                    leadingIcon={Dices}
                    onClick={() => setConfirmOpen(true)}
                  >
                    {hasDraw() ? 'أعد السحب' : 'اسحب الكبار'}
                  </Button>
                  <Button
                    variant="secondary"
                    fullWidth
                    leadingIcon={SlidersHorizontal}
                    onClick={openCompose}
                  >
                    {hasDraw() ? 'عدّل الكبار بيدك' : 'رتّب الكبار بيدك'}
                  </Button>
                </div>
              </Suspense>

              {/* Hand-composition — mounted only once opened (lazy chunk). */}
              <Show when={composeMounted()}>
                <Suspense fallback={null}>
                  <ComposeRotationSheet
                    open={composeOpen()}
                    onOpenChange={setComposeOpen}
                    month={month()}
                    defaultExtra={props.config.major_extra}
                    current={rows()}
                    onSaved={() => {
                      void refetchAll();
                    }}
                  />
                </Suspense>
              </Show>
            </ErrorBoundary>
          )}
        </Show>
      </section>

      {/* Destructive confirm — re-drawing replaces this month's rotation. */}
      <Sheet open={confirmOpen()} onOpenChange={setConfirmOpen} title="تأكيد السحب">
        <div class="flex flex-col gap-4">
          <p class="text-ink-soft text-[13px] leading-relaxed">
            {hasDraw()
              ? 'بنلغي الترتيب الحالي ونسحب كبار جداد عشوائياً بالمبلغ المضبوط بالإعدادات. أكيد؟'
              : `بنختار ${toArabicDigits(props.config.major_count)} من الموظفين عشوائياً، كل واحد ${formatBHD(props.config.major_extra)}. أكيد؟`}
          </p>

          <div class="flex flex-col gap-2">
            <Button
              variant="gold"
              fullWidth
              leadingIcon={Dices}
              disabled={drawing()}
              onClick={() => void onConfirmDraw()}
            >
              {drawing() ? 'نسحب…' : 'اسحب الحين'}
            </Button>
            <Button
              variant="secondary"
              fullWidth
              disabled={drawing()}
              onClick={() => setConfirmOpen(false)}
            >
              رجوع
            </Button>
          </div>
        </div>
      </Sheet>
    </Card>
  );
};
