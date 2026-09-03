/**
 * ComposeRotationSheet — القايد composes a month's دوران الكبار: pick ANY number
 * of members and type EACH one's own amount. This is the only way a rotation is
 * ever set; there is no configured default count or cut, and no random draw.
 *
 * It is equally the EDIT path — the sheet opens seeded from the month's CURRENT
 * rotation, so adding somebody mid-month, raising or lowering one member's cut,
 * or dropping somebody are the same flow as composing from scratch. A newly
 * ticked member starts BLANK rather than pre-filled, because there is no longer
 * a default amount to pre-fill with, and a silent default is worse than an empty
 * box when every number is chosen deliberately.
 *
 * EVERY member is offered, موظف or not: the employed-only DB trigger
 * (`major_rotation_enforce_employed`) was dropped, so employment is no longer an
 * eligibility rule — only the RANDOM draw still prefers الموظفين. Each row is
 * therefore tagged with the shared <EmployedTag> (the same Briefcase treatment the
 * members list uses) so القايد isn't picking blind.
 *
 * Saving calls `applyRotation`, which is one atomic RPC — the rotation rows, every
 * member's `payments.major_extra`, and the month's `fund_months.target` land
 * together or not at all. The one thing it won't do is overwrite a target القايد
 * hand-set; when that happens the save still succeeds and we say so, rather than
 * pretending the goal moved.
 *
 * Default-exported so callers can `lazy(() => import(...))` it and keep the
 * composition flow out of the admin route's initial chunk.
 */
import { Check, Dices, Trash2, UserRoundPlus, Users } from 'lucide-solid';
import {
  ErrorBoundary,
  For,
  Show,
  Suspense,
  createMemo,
  createResource,
  createSignal,
  untrack,
  type Component,
} from 'solid-js';
import { createStore, unwrap } from 'solid-js/store';
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  InputGroup,
  ListRow,
  Sheet,
  SkeletonCard,
} from '~/components/ui';
import { EmployedTag } from '~/features/members/components/EmployedTag';
import { fetchMembers } from '~/features/members/queries';
import { applyRotation } from '~/features/rotation/queries';
import type { RotationEntryInput, RotationMember } from '~/features/rotation/schema';
import { formatBHD, toArabicDigits, toLatinDigits } from '~/lib/format';
import { toast } from '~/lib/toast';

export interface ComposeRotationSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The open fund month (first-of-month date string) being composed. */
  month: string;
  /** The month's current rotation; the picker opens seeded from it. */
  current: readonly RotationMember[];
  /** Called after a successful save so the caller can refetch. */
  onSaved: () => void;
}

/** Selected members as memberId → the raw amount text being edited. */
type Draft = Record<string, string>;

/** First grapheme of a display name, for the avatar fallback initials. */
function initialOf(name: string): string {
  return name.trim().charAt(0);
}

/**
 * Keep only what can be part of a BHD amount, at the column's 3-decimal
 * precision: Arabic-Indic digits are folded to Latin first (an Arabic keypad is
 * the likely input here), then everything but digits and a single decimal point
 * is dropped and the fraction is clipped to 3 places.
 */
function sanitizeAmount(raw: string): string {
  const latin = toLatinDigits(raw).replace(/[٫،]/g, '.');
  const cleaned = latin.replace(/[^0-9.]/g, '');
  const [whole = '', ...rest] = cleaned.split('.');
  if (rest.length === 0) return whole;
  return `${whole}.${rest.join('').slice(0, 3)}`;
}

/** The typed amount as a number, or null when it isn't a usable amount yet. */
function parseAmount(text: string): number | null {
  if (text.trim() === '') return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Render an amount the way the DB will store it, for the pre-filled input. */
function amountText(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

const ComposeRotationSheet: Component<ComposeRotationSheetProps> = (props) => {
  // EVERY member is composable — not just الموظفين. See the header.
  const [eligible] = createResource(fetchMembers);
  const [saving, setSaving] = createSignal(false);

  // The draft is seeded from the month's current rotation each time the sheet
  // opens, so "edit" and "compose from scratch" are the same code path. Re-seeding
  // on open (rather than once at mount) means a cancelled edit is discarded.
  // The initial read is deliberately UNTRACKED: the draft is edit state, so a
  // background refetch of the rotation must not clobber what القايد is typing —
  // handleOpenChange is the one place that re-seeds it.
  const [draft, setDraft] = createStore<Draft>(untrack(() => seedFrom(props.current)));

  function seedFrom(rows: readonly RotationMember[]): Draft {
    const next: Draft = {};
    for (const row of rows) next[row.member_id] = amountText(row.extra_amount);
    return next;
  }

  function handleOpenChange(open: boolean): void {
    if (open) setDraft(seedFrom(props.current));
    props.onOpenChange(open);
  }

  const selectedIds = createMemo(() => Object.keys(draft));

  function isSelected(memberId: string): boolean {
    return draft[memberId] !== undefined;
  }

  function toggle(memberId: string): void {
    if (isSelected(memberId)) {
      setDraft(memberId, undefined as unknown as string);
    } else {
      // Blank, not pre-filled: there is no configured default cut any more, and
      // every amount is chosen per person. An empty box is honest about that;
      // a silent default would be a number nobody typed.
      setDraft(memberId, '');
    }
  }

  /** Every selected member has a usable amount → the composition is savable. */
  const invalidCount = createMemo(
    () => selectedIds().filter((id) => parseAmount(draft[id] ?? '') === null).length,
  );

  /** The live total of the composition — the real sum, never count × amount. */
  const total = createMemo(() => {
    let sum = 0;
    for (const id of selectedIds()) sum += parseAmount(draft[id] ?? '') ?? 0;
    return sum;
  });

  const isClearing = createMemo(() => selectedIds().length === 0 && props.current.length > 0);

  async function onSave(): Promise<void> {
    if (saving() || invalidCount() > 0) return;

    // The composition to send — each member with THEIR OWN amount. A plain
    // non-reactive snapshot taken here at save time (untrack + unwrap), so the
    // payload can't shift underneath the in-flight request.
    const entries: RotationEntryInput[] = untrack(() => {
      const snapshot = unwrap(draft);
      return Object.keys(snapshot).flatMap((memberId) => {
        const amount = parseAmount(snapshot[memberId] ?? '');
        return amount === null ? [] : [{ member_id: memberId, extra_amount: amount }];
      });
    });

    const clearing = isClearing();

    setSaving(true);
    try {
      const { result } = await applyRotation({ month: props.month, entries });
      props.onSaved();
      props.onOpenChange(false);
      toast.success(clearing ? 'مسحنا دوران الكبار لهالشهر' : 'ضبطنا الكبار وأقساطهم لهالشهر');

      // The composition landed either way — but if القايد had hand-set the month's
      // target, the server refused to overwrite it. Say so instead of leaving the
      // fund card quietly disagreeing with the rows we just wrote.
      if (!result.target_synced && result.target !== result.target_expected) {
        toast.show(
          'خلّينا هدف الشهر مثل ما هو',
          'info',
          `مضبوط بيدك على ${formatBHD(result.target ?? 0)}، وحساب الكبار يطلّع ${formatBHD(result.target_expected ?? 0)}`,
        );
      }
    } catch {
      toast.error('ما قدرنا نحفظ الترتيب. جرّب مرة ثانية.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange} title="رتّب الكبار بيدك">
      <div class="flex flex-col gap-4">
        <p class="text-ink-soft text-[13px] leading-relaxed">
          اختر اللي عليهم زيادة هالشهر — أي عدد تبي، موظف ولا لا — وحدّد مبلغ كل واحد لحاله. اللي ما
          تختاره ما عليه زيادة. وهدف الشهر يتحدّث معاك.
        </p>

        <ErrorBoundary
          fallback={
            <p class="text-ink-soft text-[13px]">
              ما قدرنا نجيب أسماء الأعضاء. سدّ وافتح مرة ثانية.
            </p>
          }
        >
          <Suspense fallback={<SkeletonCard lines={4} />}>
            <Show
              when={(eligible()?.length ?? 0) > 0}
              fallback={
                <EmptyState
                  icon={Users}
                  title="ما فيه أعضاء"
                  description="عزّم أعضاء الديوانية أول، وبعدها رتّب الكبار بينهم."
                />
              }
            >
              <div class="flex flex-col gap-2">
                <For each={eligible()}>
                  {(member) => (
                    <ListRow
                      ariaLabel={`${isSelected(member.id) ? 'استبعد' : 'اختر'} ${member.display_name}`}
                      onClick={() => toggle(member.id)}
                      leading={
                        <Avatar
                          size="list"
                          initials={initialOf(member.display_name)}
                          src={member.avatar_url ?? undefined}
                          alt={member.display_name}
                          ring={isSelected(member.id) ? 'highlight' : false}
                        />
                      }
                      title={member.display_name}
                      subtitle={
                        // موظف / مو موظف is now advisory, not eligibility — anyone
                        // can be picked, so say which is which. Same treatment as
                        // the members list (shared <EmployedTag>).
                        <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <EmployedTag employed={member.is_employed} />
                          <Show when={!isSelected(member.id)}>
                            <span class="text-ink-soft">· ما عليه زيادة</span>
                          </Show>
                        </span>
                      }
                      trailing={
                        <Show
                          when={isSelected(member.id)}
                          fallback={
                            <span
                              class="border-line2 text-ink-soft inline-flex items-center justify-center rounded-full border"
                              style={{ width: '28px', height: '28px', 'font-size': '14px' }}
                              aria-hidden="true"
                            >
                              <UserRoundPlus size="1em" />
                            </span>
                          }
                        >
                          {/* The amount box lives inside a tappable row — typing in
                              it must not also toggle the member off.
                              The width is set on this WRAPPER, not passed to
                              InputGroup as a class: InputGroup's own `w-full`
                              would win the Tailwind conflict and stretch the box
                              across the row, swallowing the row's tap target so
                              the member could no longer be removed by tapping. */}
                          <span
                            class="inline-flex w-[112px] shrink-0 items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <span class="text-gold-bright shrink-0" aria-hidden="true">
                              <Check size="1em" />
                            </span>
                            <InputGroup
                              class="!px-2.5"
                              dir="ltr"
                              inputmode="decimal"
                              value={draft[member.id] ?? ''}
                              sanitize={sanitizeAmount}
                              onInput={(v) => setDraft(member.id, v)}
                              placeholder="0.000"
                              suffix={<span class="text-[12px]">د.ب</span>}
                              aria-label={`مبلغ ${member.display_name}`}
                            />
                          </span>
                        </Show>
                      }
                    />
                  )}
                </For>
              </div>
            </Show>
          </Suspense>
        </ErrorBoundary>

        {/* Live composition summary — the real count and the real sum, never a
            count × uniform-amount projection. */}
        <div class="border-line bg-chip rounded-card flex items-center justify-between gap-2 border p-[11px_13px]">
          <span class="text-ink text-[13px] font-bold">
            الكبار: <span class="num">{toArabicDigits(selectedIds().length)}</span>
          </span>
          <Badge variant="warning">
            <span class="num">{formatBHD(total())}</span>
          </Badge>
        </div>

        <Show when={invalidCount() > 0}>
          <p class="text-ink-soft text-[12px] leading-relaxed">
            فيه <span class="num">{toArabicDigits(invalidCount())}</span> بدون مبلغ — حدّد مبلغهم أو
            استبعدهم.
          </p>
        </Show>

        <div class="flex flex-col gap-2">
          <Button
            variant={isClearing() ? 'secondary' : 'gold'}
            fullWidth
            leadingIcon={isClearing() ? Trash2 : Dices}
            disabled={saving() || invalidCount() > 0}
            onClick={() => void onSave()}
          >
            <Show when={!saving()} fallback="نحفظ…">
              {isClearing() ? 'امسح الدوران' : 'احفظ الترتيب'}
            </Show>
          </Button>
          <Button
            variant="secondary"
            fullWidth
            disabled={saving()}
            onClick={() => handleOpenChange(false)}
          >
            رجوع
          </Button>
        </div>
      </div>
    </Sheet>
  );
};

export default ComposeRotationSheet;
