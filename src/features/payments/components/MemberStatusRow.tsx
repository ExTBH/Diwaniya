/**
 * MemberStatusRow — one member's row on the month status board: avatar + name,
 * their OWN قسط for the month with its tags (·كبير for a marked member, ·أنت for
 * the current user), and a trailing status badge (دفع / باقي / بانتظار).
 *
 * The amount is on the row because every member's قسط is now their own number,
 * composed per month: a board that showed only who had paid could not answer
 * «paid how much؟» without opening each profile. For القايد it also surfaces the
 * admin controls inline — "أكّد" to confirm an unpaid/claimed row, and "تراجع",
 * which does NOT write: it asks the route to open its confirm sheet, because
 * taking a confirmation back tells a member who already paid that he hasn't.
 * أكّد is async (the route reconciles via refetch); a per-row busy signal
 * disables the buttons while that mutation is open.
 *
 * Pure presentational beyond its own local busy state — emits intents the route
 * fulfils against the queries.
 */
import { useNavigate } from '@tanstack/solid-router';
import { BadgeCheck, RotateCcw } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Match, Show, Switch, createSignal } from 'solid-js';
import { Badge, ListRow } from '~/components/ui';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import type { MemberPayment } from '~/features/payments/schema';
import { formatBHD } from '~/lib/format';

export interface MemberStatusRowProps {
  payment: MemberPayment;
  /** True when this row is the signed-in member (adds the ·أنت tag). */
  isMe: boolean;
  /** True when the signed-in member is القايد (reveals the admin controls). */
  isAdmin: boolean;
  /** Confirm this member's payment as paid (admin). Resolves once done. */
  onConfirm: () => Promise<void>;
  /**
   * Ask to revert this member's payment to unpaid (admin). Opens the route's
   * confirm sheet — this row never writes it itself.
   */
  onSetUnpaid: () => void;
}

/** First two-word initials for the avatar fallback. */
function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('');
}

export const MemberStatusRow: Component<MemberStatusRowProps> = (props) => {
  const navigate = useNavigate();
  const [busy, setBusy] = createSignal(false);

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy()) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  const tags = (): string => {
    const parts: string[] = [];
    if (props.payment.is_major) parts.push('كبير');
    if (props.isMe) parts.push('أنت');
    return parts.join(' · ');
  };

  return (
    <ListRow
      ariaLabel={`ملف ${props.payment.member.display_name}`}
      onClick={() => {
        void navigate({
          to: '/members/$id',
          params: { id: props.payment.member_id },
        });
      }}
      leading={
        <MemberAvatar
          memberId={props.payment.member_id}
          name={props.payment.member.display_name}
          size="list"
          src={props.payment.member.avatar_url ?? undefined}
          initials={initials(props.payment.member.display_name)}
          alt={props.payment.member.display_name}
          ring={props.payment.is_major ? 'highlight' : props.isMe ? 'default' : false}
        />
      }
      title={props.payment.member.display_name}
      subtitle={
        <span class="num">
          {formatBHD(props.payment.amount)}
          <Show when={tags()}>{(t) => <> · {t()}</>}</Show>
        </span>
      }
      trailing={
        <div class="flex items-center gap-2">
          {/* Status badge */}
          <Switch>
            <Match when={props.payment.status === 'paid'}>
              <Badge variant="success">دفع ✓</Badge>
            </Match>
            <Match when={props.payment.status === 'claimed'}>
              <Badge variant="neutral">بانتظار</Badge>
            </Match>
            <Match when={props.payment.status === 'unpaid'}>
              <Badge variant="warning">باقي</Badge>
            </Match>
          </Switch>

          {/* Admin controls */}
          <Show when={props.isAdmin}>
            <Switch>
              <Match when={props.payment.status !== 'paid'}>
                <button
                  type="button"
                  disabled={busy()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void run(props.onConfirm);
                  }}
                  aria-label={`أكّد دفعة ${props.payment.member.display_name}`}
                  class="text-on-maroon bg-maroon rounded-pill inline-flex min-h-[44px] items-center gap-1.5 px-3 text-[11px] font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                >
                  <BadgeCheck size="1.1em" aria-hidden="true" />
                  أكّد
                </button>
              </Match>
              <Match when={props.payment.status === 'paid'}>
                <button
                  type="button"
                  disabled={busy()}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onSetUnpaid();
                  }}
                  aria-label={`تراجع عن تأكيد ${props.payment.member.display_name}`}
                  class="text-maroon border-line2 rounded-pill inline-flex min-h-[44px] items-center gap-1.5 border px-3 text-[11px] font-bold transition-transform active:scale-[0.97] disabled:opacity-50"
                >
                  <RotateCcw size="1.1em" aria-hidden="true" />
                  تراجع
                </button>
              </Match>
            </Switch>
          </Show>
        </div>
      }
    />
  );
};
