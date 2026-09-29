/**
 * ArrearsCard — «متأخرات»: أقساط still unpaid or claimed on months القايد has
 * already closed. Closing a month early leaves those rows standing as debt; this
 * is where they are settled.
 *
 *  - A member sees his OWN rows, one per month: the month, his قسط, its status,
 *    and the same actions the dues hero gives the open month — «سدّد» opens the
 *    route's PaySheet (Benefit details → «دفعت» = claim), a claimed row can be
 *    taken back with «تراجع».
 *  - القايد sees everyone's, grouped under each month's name, as the same
 *    MemberStatusRow the month board uses — so «أكّد» is the same control. A
 *    closed month has no paid rows here (a confirmed row leaves the list), so the
 *    row's «تراجع عن التأكيد» never shows.
 *
 * Presentational: the route owns the resource, its Section, and the mutations;
 * this only renders the rows it is handed (already filtered to the member's own
 * for a member — UX only, RLS decides what came back). Lazily imported, so the
 * card stays out of the payments route's initial chunk: most months nobody is in
 * arrears and it never loads.
 */
import { CalendarClock, RotateCcw, Wallet } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Match, Show, Switch, createMemo, createSignal } from 'solid-js';
import { Badge, IconTile, ListRow } from '~/components/ui';
import type { MemberPayment } from '~/features/payments/schema';
import { formatBHD, formatMonthYear, parseDateOnly } from '~/lib/format';
import { MemberStatusRow } from './MemberStatusRow';

export interface ArrearsCardProps {
  /** Outstanding rows on closed months, oldest month first. Never empty. */
  rows: readonly MemberPayment[];
  /** القايد: everyone's rows, grouped by month, with أكّد. */
  isAdmin: boolean;
  /** The signed-in member's id — tags his own rows ·أنت on القايد's view. */
  memberId: string | null;
  /** Member: open the PaySheet for this row. */
  onPay: (row: MemberPayment) => void;
  /** Member: take a claim back to unpaid. Resolves once done. */
  onUnclaim: (row: MemberPayment) => Promise<void>;
  /** القايد: confirm this row as paid. Resolves once done. */
  onConfirm: (row: MemberPayment) => Promise<void>;
}

/** `2026-06-01` → «يونيو ٢٠٢٦». */
function monthLabel(month: string): string {
  return formatMonthYear(parseDateOnly(month));
}

export const ArrearsCard: Component<ArrearsCardProps> = (props) => {
  // The distinct months, in the (oldest-first) order the rows arrive. Strings, so
  // <For> keys them by value and a row changing doesn't rebuild a month's group.
  const months = createMemo<string[]>(() => [...new Set(props.rows.map((r) => r.month))]);
  const rowsOf = (month: string): MemberPayment[] => props.rows.filter((r) => r.month === month);
  const total = (): number => props.rows.reduce((sum, r) => sum + r.amount, 0);

  return (
    <section class="flex flex-col gap-2.5" aria-label="متأخرات">
      <div class="flex items-baseline justify-between gap-2">
        <h2 class="text-ink-soft text-[12px] font-bold">متأخرات</h2>
        <span class="num text-danger text-[13px] font-bold">{formatBHD(total())}</span>
      </div>
      <p class="text-ink-soft text-[12px] leading-relaxed">
        <Show
          when={props.isAdmin}
          fallback="باقي عليك من شهور قبل — سدّدها على راحتك، والقايد يأكّدها."
        >
          أقساط باقية من شهور سكّرناها — أكّد اللي يوصلك منها.
        </Show>
      </p>

      <Show
        when={props.isAdmin}
        fallback={
          <div class="flex flex-col gap-2.5">
            <For each={props.rows}>
              {(row) => (
                <MyArrearRow
                  row={row}
                  onPay={() => props.onPay(row)}
                  onUnclaim={() => props.onUnclaim(row)}
                />
              )}
            </For>
          </div>
        }
      >
        <For each={months()}>
          {(month) => (
            <div class="flex flex-col gap-2.5">
              <h3 class="text-ink-mute pt-1 text-[11px] font-bold">{monthLabel(month)}</h3>
              <For each={rowsOf(month)}>
                {(row) => (
                  <MemberStatusRow
                    payment={row}
                    isMe={row.member_id === props.memberId}
                    isAdmin
                    onConfirm={() => props.onConfirm(row)}
                    // Never reachable: a paid row has already left the list.
                    onSetUnpaid={() => undefined}
                  />
                )}
              </For>
            </div>
          )}
        </For>
      </Show>
    </section>
  );
};

/** One of MY outstanding months: month, قسط, status, and the action for it. */
function MyArrearRow(props: {
  row: MemberPayment;
  onPay: () => void;
  onUnclaim: () => Promise<void>;
}) {
  const [busy, setBusy] = createSignal(false);

  async function unclaim(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await props.onUnclaim();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ListRow
      leading={<IconTile icon={CalendarClock} />}
      title={monthLabel(props.row.month)}
      subtitle={<span class="num">{formatBHD(props.row.amount)}</span>}
      trailing={
        <div class="flex items-center gap-2">
          <Switch>
            <Match when={props.row.status === 'unpaid'}>
              <Badge variant="warning">باقي</Badge>
              <button
                type="button"
                onClick={() => props.onPay()}
                aria-label={`سدّد قسط ${monthLabel(props.row.month)}`}
                class="text-on-maroon bg-maroon rounded-pill inline-flex min-h-[44px] items-center gap-1.5 px-3 text-[11px] font-bold transition-transform active:scale-[0.97]"
              >
                <Wallet size="1.1em" aria-hidden="true" />
                سدّد
              </button>
            </Match>
            <Match when={props.row.status === 'claimed'}>
              <Badge variant="neutral">بانتظار</Badge>
              <button
                type="button"
                disabled={busy()}
                onClick={() => void unclaim()}
                aria-label={`تراجع عن دفعة ${monthLabel(props.row.month)}`}
                class="text-maroon border-line2 rounded-pill inline-flex min-h-[44px] items-center gap-1.5 border px-3 text-[11px] font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
              >
                <RotateCcw size="1.1em" aria-hidden="true" />
                تراجع
              </button>
            </Match>
          </Switch>
        </div>
      }
    />
  );
}
