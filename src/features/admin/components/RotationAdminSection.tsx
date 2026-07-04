/**
 * RotationAdminSection — القايد view of دوران الكبار for the open month: the
 * currently-drawn members (Avatar + name + gold "+extra" badge) and a destructive
 * "اسحب الكبار / أعد السحب" action confirmed through a bottom Sheet. Running the
 * draw refetches the rotation list. Shows the configured major_count / major_extra.
 *
 * Owns its own resource + Suspense + ErrorBoundary; the parent passes the open
 * month (or null) and the group config.
 */
import { Dices } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createResource,
  createSignal,
  type Component,
} from 'solid-js';
import { Badge, Button, Card, EmptyState, ListRow, Sheet, SkeletonCard } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { fetchMonthRotation, runDraw } from '~/features/rotation/queries';
import type { Diwaniya } from '~/features/fund/schema';
import { formatBHD, toArabicDigits } from '~/lib/format';
import { toast } from '~/lib/toast';
import { SectionRetry } from './SectionRetry';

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

  const [confirmOpen, setConfirmOpen] = createSignal(false);
  const [drawing, setDrawing] = createSignal(false);

  async function onConfirmDraw() {
    const month = props.month;
    if (!month) return;
    setDrawing(true);
    try {
      await runDraw(month);
      await refetch();
      setConfirmOpen(false);
      toast.success('سحبنا الكبار لهالشهر');
    } catch {
      toast.error('ما قدرنا نسحب الكبار. جرّب مرة ثانية.');
    } finally {
      setDrawing(false);
    }
  }

  const hasDraw = (): boolean => (rotation()?.length ?? 0) > 0;

  return (
    <Card>
      <section class="flex flex-col gap-3">
        <header class="flex items-center justify-between gap-2">
          <h2 class="text-ink font-heading text-[18px] font-bold">دوران الكبار</h2>
          <Badge variant="neutral">
            <span class="num">
              {toArabicDigits(props.config.major_count)} × {formatBHD(props.config.major_extra)}
            </span>
          </Badge>
        </header>

        <Show
          when={props.month}
          fallback={
            <p class="text-ink-soft text-[13px] leading-relaxed">
              افتح صندوق الشهر أول، وبعدها تقدر تسحب الكبار.
            </p>
          }
        >
          <ErrorBoundary fallback={(_e, reset) => <SectionRetry reset={reset} />}>
            <Suspense fallback={<SkeletonCard lines={3} />}>
              <Show
                when={hasDraw()}
                fallback={
                  <EmptyState
                    icon={Dices}
                    title="ما انسحبوا الكبار بعد"
                    description="اضغط اسحب الكبار وبنختار العدد بشكل عشوائي من الموظفين."
                  />
                }
              >
                <div class="flex flex-col gap-2">
                  <For each={rotation()}>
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
                </div>
              </Show>

              <Button
                variant={hasDraw() ? 'secondary' : 'gold'}
                fullWidth
                leadingIcon={Dices}
                class="mt-1"
                onClick={() => setConfirmOpen(true)}
              >
                {hasDraw() ? 'أعد السحب' : 'اسحب الكبار'}
              </Button>
            </Suspense>
          </ErrorBoundary>
        </Show>
      </section>

      {/* Destructive confirm — re-drawing replaces this month's draw. */}
      <Sheet open={confirmOpen()} onOpenChange={setConfirmOpen} title="تأكيد السحب">
        <div class="flex flex-col gap-4">
          <p class="text-ink-soft text-[13px] leading-relaxed">
            {hasDraw()
              ? 'بنلغي السحبة الحالية ونسحب كبار جداد لهالشهر. أكيد؟'
              : `بنختار ${toArabicDigits(props.config.major_count)} من الموظفين عشوائياً لهالشهر. أكيد؟`}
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
