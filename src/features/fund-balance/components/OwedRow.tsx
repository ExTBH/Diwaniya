/**
 * OwedRow — one out-of-pocket صرف the fund still owes its payer («الصندوق عليه»):
 * who paid, for what, how much, and when, plus what the viewer may do about it.
 *
 *  - القايد: «رجّعنا له» (the fund pays him back — money leaves the fund) and
 *    «خلّها هدية» (he let it go — the fund never pays).
 *  - the payer himself: «خلّها عليّ» — the same gift, from his side.
 *  - everyone else: read-only.
 *
 * The row only ASKS: `onSettle` hands the choice up to the screen, which gates it
 * behind a ConfirmSheet (both outcomes are final) and runs the mutation. Who may
 * do what is enforced by `settle_out_of_pocket`; the buttons are UX, not security.
 */
import { Gift, HandCoins, HandHeart } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Button, Card } from '~/components/ui';
import type { SpendingRow } from '~/features/spending/schema';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { formatBHD, formatDayMonth, nameInitial, parseDateOnly } from '~/lib/format';
import type { SettleOutcome } from '../schema';

export interface OwedRowProps {
  row: SpendingRow;
  isAdmin: boolean;
  /** The signed-in member's id — the payer sees «خلّها عليّ». */
  viewerId: string | undefined;
  onSettle: (row: SpendingRow, outcome: SettleOutcome) => void;
}

/** The payer's name, never blank. */
export function payerNameOf(row: Pick<SpendingRow, 'payer'>): string {
  return row.payer?.display_name.trim() || 'واحد من الجماعة';
}

export const OwedRow: Component<OwedRowProps> = (props) => {
  const name = (): string => payerNameOf(props.row);
  const isPayer = (): boolean =>
    props.viewerId !== undefined && props.row.payer_id === props.viewerId;

  return (
    <Card class="flex flex-col gap-3">
      <div class="flex items-center gap-3">
        <Show when={props.row.payer_id}>
          {(payerId) => (
            <MemberAvatar
              memberId={payerId()}
              name={name()}
              size="list"
              initials={nameInitial(name())}
              src={props.row.payer?.avatar_url ?? undefined}
              alt={name()}
            />
          )}
        </Show>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-ink truncate text-[13px] font-bold">{props.row.title}</span>
          <span class="text-ink-soft truncate text-[11px] font-medium">
            من جيب {name()} · {formatDayMonth(parseDateOnly(props.row.spent_on))}
          </span>
        </span>
        <span class="num text-maroon shrink-0 text-[14px] font-bold">
          {formatBHD(props.row.amount)}
        </span>
      </div>

      <Show
        when={props.isAdmin}
        fallback={
          <Show when={isPayer()}>
            <Button
              variant="secondary"
              fullWidth
              leadingIcon={HandHeart}
              onClick={() => props.onSettle(props.row, 'gift')}
            >
              خلّها عليّ
            </Button>
          </Show>
        }
      >
        <div class="flex items-center gap-2">
          <Button
            variant="primary"
            class="flex-1"
            leadingIcon={HandCoins}
            onClick={() => props.onSettle(props.row, 'repaid')}
          >
            رجّعنا له
          </Button>
          <Button
            variant="secondary"
            class="flex-1"
            leadingIcon={Gift}
            onClick={() => props.onSettle(props.row, 'gift')}
          >
            خلّها هدية
          </Button>
        </div>
      </Show>
    </Card>
  );
};
