/**
 * ComposeMonthSheet — القايد composes the month: every member, their own قسط,
 * and who is a كبير. This is the ONLY way a month comes into existence, and the
 * same sheet edits a month already open.
 *
 * It replaces a two-step flow that opened the month at `base_split` for everyone
 * and asked القايد to fix it afterwards — so between the two steps the board
 * stated amounts nobody had chosen. There are no default amounts now: the sheet
 * PRE-FILLS each row with `base_split` (a suggestion, nothing more, and each row
 * is a plain editable field) and nothing is written until «افتح الشهر».
 *
 * كبير is a MARK, not arithmetic: the amount next to it already says what that
 * member pays. Marking somebody does not add anything to their قسط — القايد
 * types the bigger number himself, which is the whole point of composing.
 *
 * الصفر يعني «ما عليه هالشهر»: a member left at 0 gets no payment row (and an
 * existing UNPAID row of theirs is removed). A row that is already claimed or
 * confirmed is never deleted — the RPC keeps it and reports it, and the toast
 * says so, because deleting it would delete money the group has collected.
 *
 * الضيوف are not on the sheet at all. A ضيف (profiles.is_guest) does not pay, so
 * he has no row to type an amount into — the roster is filtered before it is
 * seeded, and `set_month_composition` REFUSES an entry for one, so a sheet left
 * open while somebody was marked ضيف fails loudly instead of quietly re-opening
 * a قسط the mark just removed.
 *
 * The whole thing lands in one transaction (`setMonthComposition` →
 * `set_month_composition`), including `fund_months.target`, which is the sum of
 * the rows and is never typed by hand.
 *
 * Default-exported so callers can `lazy(() => import(...))` it and keep the
 * composition flow out of the admin route's initial chunk.
 */
import { CalendarPlus, Users } from 'lucide-solid';
import {
  For,
  Show,
  createComputed,
  createMemo,
  createSignal,
  on,
  untrack,
  type Component,
} from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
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
import type { Profile } from '~/features/members/schema';
import { monthErrorMessage, setMonthComposition } from '~/features/fund/queries';
import type { MonthCompositionEntry } from '~/features/fund/schema';
import type { MemberPayment } from '~/features/payments/schema';
import { createListResource } from '~/lib/data';
import { formatBHD, formatMonthYear, toArabicDigits, toLatinDigits } from '~/lib/format';
import { toast } from '~/lib/toast';

export interface ComposeMonthSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The month being composed — a first-of-month date string (`YYYY-MM-01`). */
  month: string;
  /**
   * What a member's field is PRE-FILLED with when they have no row for this
   * month yet — `diwaniya.base_split`. A suggestion for the typing hand, not a
   * default that means anything: nothing is written until القايد submits.
   */
  prefill: number;
  /**
   * The month's CURRENT payment rows, when it is already open. The sheet opens
   * seeded from them, which is what makes "open" and "edit" the same flow. `[]`
   * for a month that doesn't exist yet.
   */
  current: readonly MemberPayment[];
  /** Called after a successful compose so the caller can refresh. */
  onSaved: () => void;
}

/** One row of the draft: the raw amount text being edited + the كبير mark. */
interface DraftRow {
  amount: string;
  isMajor: boolean;
}

type Draft = Record<string, DraftRow>;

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

/** Render an amount the way the DB will store it, for a pre-filled input. */
function amountText(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

const ComposeMonthSheet: Component<ComposeMonthSheetProps> = (props) => {
  const members = createListResource(fetchMembers);
  const [saving, setSaving] = createSignal(false);

  /**
   * Who the month is composed OF. الضيوف are excluded here, once, and everything
   * downstream (the seed, the draft, the rows, the total, the payload) reads
   * THIS instead of the roster — a ضيف that reaches any of them is a قسط nobody
   * meant to charge.
   */
  const payingMembers = createMemo(() => members.rows().filter((m) => !m.is_guest));

  /** How many members are sitting this out as ضيوف — said, not silently omitted. */
  const guestCount = createMemo(() => members.rows().length - payingMembers().length);

  const [draft, setDraft] = createStore<Draft>({});

  /**
   * What a member's row starts at.
   *
   * Their own قسط when they have one. When they DON'T, it depends on whether the
   * month exists yet, and the difference matters: on a fresh month nothing has
   * been decided, so the field opens at the prefill; on a month already composed
   * a missing row means القايد LEFT THEM OUT, so it opens at 0 — seeding those
   * at the prefill would silently put an excluded member back on the board the
   * next time anybody saved the sheet. (A member who joined mid-month also opens
   * at 0, which reads correctly: they owe nothing until القايد types an amount.)
   */
  function seedRow(memberId: string): DraftRow {
    const row = props.current.find((r) => r.member_id === memberId);
    if (row) return { amount: amountText(row.amount), isMajor: row.is_major };
    return { amount: props.current.length > 0 ? '0' : amountText(props.prefill), isMajor: false };
  }

  /**
   * Give every member a draft row as soon as the roster lands. ADDITIVE on
   * purpose, and this is the subtle part: the roster resolves AFTER the sheet
   * mounts, so seeding once at mount left the draft empty (and writing to a path
   * that isn't there throws), while re-seeding on every roster change would
   * clobber what القايد is typing. Only missing rows are filled.
   */
  createComputed(() => {
    for (const member of payingMembers()) {
      if (draft[member.id] === undefined) setDraft(member.id, seedRow(member.id));
    }
  });

  /**
   * Re-seed from server truth on every OPEN, so a cancelled edit is discarded and
   * the sheet always starts from what the month actually says.
   *
   * Driven off `props.open`, NOT the Sheet's onOpenChange: the parent opens the
   * sheet by flipping the prop, and Kobalte only calls onOpenChange for its OWN
   * dismissals — so a re-seed hung there never ran, and a second open showed the
   * last session's draft. Deferred: the first open is the mount itself, where
   * the draft is empty and the additive seed above fills it as the roster lands.
   * A computed (not an effect) so the fresh draft is in place before the sheet
   * paints. `on` leaves the body untracked — `props.current` / the roster are
   * read, not subscribed to.
   */
  createComputed(
    on(
      () => props.open,
      (open) => {
        if (!open) return;
        const next: Draft = {};
        for (const member of payingMembers()) next[member.id] = seedRow(member.id);
        setDraft(reconcile(next));
      },
      { defer: true },
    ),
  );

  const rowFor = (memberId: string): DraftRow => draft[memberId] ?? seedRow(memberId);

  /**
   * Write one field of a member's row, creating the row if the roster hadn't
   * landed when it was first touched. Store paths must exist before you write
   * through them, and a tap can always beat a fetch.
   */
  function setRow(memberId: string, patch: Partial<DraftRow>): void {
    if (draft[memberId] === undefined) {
      setDraft(memberId, { ...seedRow(memberId), ...patch });
      return;
    }
    setDraft(memberId, patch);
  }

  /**
   * The draft resolved once, into exactly what a save would write: one plain
   * object per member with the typed text, its parsed amount (null when it isn't
   * a usable number yet) and the mark. Everything below derives from THIS, so
   * the store is read in one place and each total is a plain array pass.
   */
  const resolved = createMemo(() =>
    payingMembers().map((member) => {
      const row = rowFor(member.id);
      return {
        member_id: member.id,
        text: row.amount,
        amount: parseAmount(row.amount),
        is_major: row.isMajor,
      };
    }),
  );

  /** Members with a usable, non-zero قسط — the ones who will get a payment row. */
  const participating = createMemo(() => resolved().filter((r) => (r.amount ?? 0) > 0));

  /** How many rows are typed but unusable (a stray letter, a half-typed number). */
  const invalidCount = createMemo(
    () => resolved().filter((r) => r.text.trim() !== '' && r.amount === null).length,
  );

  const majorCount = createMemo(() => participating().filter((r) => r.is_major).length);

  /** The month's target, live — the sum of the rows, never a typed number. */
  const total = createMemo(() => participating().reduce((sum, r) => sum + (r.amount ?? 0), 0));

  const isEditing = (): boolean => props.current.length > 0;

  /**
   * Members the save is about to DROP: they have an unpaid row on this month and
   * the draft now puts them at zero, so `set_month_composition` deletes it.
   *
   * The sheet is a form, so its submit is its own confirmation — but a save that
   * removes somebody's قسط is not what «احفظ الأقساط» says it does, and القايد
   * had no way to see it before the board came back short. A claimed or confirmed
   * row is never dropped (the RPC keeps it and reports `kept_paid`), so those are
   * deliberately not counted here.
   */
  const droppedNames = createMemo<string[]>(() => {
    if (!isEditing()) return [];
    const keep = new Set(participating().map((r) => r.member_id));
    return props.current
      .filter((row) => row.status === 'unpaid' && !keep.has(row.member_id))
      .map((row) => row.member.display_name);
  });

  async function onSave(): Promise<void> {
    if (saving() || invalidCount() > 0) return;

    // A plain non-reactive snapshot taken at save time, so the payload can't
    // shift underneath the in-flight request.
    const entries: MonthCompositionEntry[] = untrack(() =>
      participating().map((r) => ({
        member_id: r.member_id,
        amount: r.amount ?? 0,
        is_major: r.is_major,
      })),
    );

    if (entries.length === 0) {
      toast.error('حدّد قسط عضو واحد على الأقل عشان نفتح الشهر.');
      return;
    }

    setSaving(true);
    try {
      const result = await setMonthComposition({ month: props.month, entries });
      props.onSaved();
      props.onOpenChange(false);
      toast.success(
        isEditing() ? 'حدّثنا أقساط الشهر' : 'فتحنا الشهر وجهّزنا الأقساط',
        `${toArabicDigits(result.written)} عضو · الهدف ${formatBHD(result.target)}`,
      );

      // القايد left somebody out whose قسط is already claimed/confirmed. The RPC
      // kept that row on purpose — say so instead of letting the board quietly
      // disagree with the composition he just submitted.
      if (result.kept_paid > 0) {
        toast.show(
          'خلّينا أقساط دفعوها',
          'info',
          `${toArabicDigits(result.kept_paid)} عضو شلتهم من التوزيع بس قسطهم واصل — ما نمسح فلوس واصلة.`,
        );
      }
    } catch (error) {
      // The RPC's guards (another month still open, too far ahead, a closed
      // month) each get their own line — «ما زبطت» would hide what to do next.
      toast.error(monthErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={isEditing() ? 'عدّل أقساط الشهر' : 'افتح شهر جديد'}
    >
      <div class="flex flex-col gap-4">
        <p class="text-ink-soft text-[12.5px] leading-relaxed">
          <span class="num font-bold">{formatMonthYear(new Date(`${props.month}T00:00:00`))}</span>{' '}
          — حدّد قسط كل واحد، وعلّم مين من الكبار هالشهر. اللي تخلّيه صفر ما عليه شي هالشهر.
        </p>

        <members.Section
          skeleton={<SkeletonCard lines={6} />}
          error={(retry) => (
            <EmptyState
              icon={Users}
              title="ما قدرنا نجيب الأعضاء"
              description="بدون الأعضاء ما نقدر نوزّع الأقساط — جرّب مرة ثانية."
              action={
                <Button variant="secondary" onClick={() => retry()}>
                  حاول مرة ثانية
                </Button>
              }
            />
          )}
        >
          <Show
            when={payingMembers().length > 0}
            fallback={
              <EmptyState
                icon={Users}
                title={members.rows().length > 0 ? 'كلهم ضيوف' : 'ما في أعضاء بعد'}
                description={
                  members.rows().length > 0
                    ? 'ما في أحد عليه قسط هالشهر — شيل علامة الضيف عن أحد من صفحته.'
                    : 'ادعُ الربع أول، وبعدها افتح الشهر.'
                }
              />
            }
          >
            <div class="flex flex-col gap-2">
              <For each={payingMembers()}>
                {(member: Profile) => (
                  <ListRow
                    leading={
                      <Avatar
                        size="list"
                        initials={initialOf(member.display_name)}
                        src={member.avatar_url ?? undefined}
                        alt={member.display_name}
                        ring={rowFor(member.id).isMajor ? 'highlight' : false}
                      />
                    }
                    title={
                      <span class="flex items-center gap-1.5">
                        {member.display_name}
                        <EmployedTag employed={member.is_employed} />
                      </span>
                    }
                    subtitle={
                      <button
                        type="button"
                        aria-pressed={rowFor(member.id).isMajor}
                        onClick={() => setRow(member.id, { isMajor: !rowFor(member.id).isMajor })}
                        class="inline-flex min-h-[44px] items-center"
                      >
                        <Show
                          when={rowFor(member.id).isMajor}
                          fallback={
                            <span class="text-ink-mute text-[11px] font-bold">علّمه كبير</span>
                          }
                        >
                          <Badge variant="warning">من الكبار ✓</Badge>
                        </Show>
                      </button>
                    }
                    trailing={
                      // The width lives on this wrapper, never on InputGroup as a
                      // class: InputGroup's own `w-full` wins the Tailwind
                      // conflict and would stretch the box across the row.
                      <span class="inline-flex w-[112px] shrink-0 items-center">
                        <InputGroup
                          class="!px-2.5"
                          dir="ltr"
                          inputmode="decimal"
                          value={rowFor(member.id).amount}
                          sanitize={sanitizeAmount}
                          onInput={(v) => setRow(member.id, { amount: v })}
                          placeholder="0.000"
                          suffix={<span class="text-[12px]">د.ب</span>}
                          aria-label={`قسط ${member.display_name}`}
                        />
                      </span>
                    }
                  />
                )}
              </For>
            </div>
          </Show>
        </members.Section>

        {/* The live total — this IS the month's target once saved. */}
        <div class="border-line flex items-center justify-between gap-2 border-t pt-3">
          <span class="text-ink-soft text-[12px] font-bold">
            هدف الشهر
            <Show when={majorCount() > 0}>
              <span class="text-ink-mute num font-medium">
                {' '}
                · {toArabicDigits(majorCount())} من الكبار
              </span>
            </Show>
          </span>
          <span class="num text-maroon text-[17px] font-bold">{formatBHD(total())}</span>
        </div>

        <Show when={invalidCount() > 0}>
          <p class="text-danger text-[11.5px] leading-relaxed font-bold">
            فيه <span class="num">{toArabicDigits(invalidCount())}</span> مبلغ ما هو واضح — صلّحه
            عشان نكمل.
          </p>
        </Show>

        {/* The one destructive thing a save can do, said before it happens. */}
        <Show when={droppedNames().length > 0}>
          <p class="bg-danger-fill border-danger-border text-ink rounded-card border px-3 py-2.5 text-[12px] leading-relaxed">
            بتشيل قسط <span class="font-bold">{droppedNames().join(' و')}</span> من هالشهر — قسطه
            بينمسح من اللوح. اللي دفع أو مأكّد يبقى مكانه.
          </p>
        </Show>

        <Button
          variant="primary"
          fullWidth
          leadingIcon={CalendarPlus}
          disabled={saving() || invalidCount() > 0 || participating().length === 0}
          onClick={() => void onSave()}
        >
          <Show when={!saving()} fallback={isEditing() ? 'نحدّث…' : 'نفتح…'}>
            {isEditing() ? 'احفظ الأقساط' : 'افتح الشهر'}
          </Show>
        </Button>

        <Show when={guestCount() > 0}>
          <p class="text-ink-soft text-[11px] leading-relaxed">
            <span class="num font-bold">{toArabicDigits(guestCount())}</span> من الربع ضيوف — ما
            عليهم قسط، وما يطلعون بهالقائمة.
          </p>
        </Show>

        <p class="text-ink-soft text-[11px] leading-relaxed">
          هدف الشهر يطلع من مجموع الأقساط اللي فوق — ما يتكتب بيدك. تقدر تعدّل أي قسط بعدين، واللي
          دفع قسطه يبقى واصل.
        </p>
      </div>
    </Sheet>
  );
};

export default ComposeMonthSheet;
