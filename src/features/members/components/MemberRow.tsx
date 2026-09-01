/**
 * MemberRow — one member as a design-system ListRow: Avatar + display name, with
 * subtitle tags (موظف · كبير هالشهر · أنت) and, for القايد only, an employment toggle.
 *
 * Tags carry meaning the client can actually know: employment is a profile column,
 * كبير comes from this month's draw, أنت is the signed-in user, and قايد comes from
 * profiles.is_admin — a server-managed DISPLAY mirror of the JWT admin claim
 * (authorization itself always reads the JWT, never this column). The toggle
 * calls the admin-gated `set_member_employed` RPC.
 */
import { useNavigate } from '@tanstack/solid-router';
import { Crown, Phone, UserMinus } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Badge, Button, ListRow } from '~/components/ui';
import { toArabicDigits } from '~/lib/format';
import type { Profile } from '../schema';
import { EmployedTag } from './EmployedTag';
import { MemberAvatar } from './MemberAvatar';

export interface MemberRowProps {
  member: Profile;
  /** True when this row is the signed-in user. */
  isMe: boolean;
  /** True when this member is in the current month's major-split draw (كبير). */
  isMajor: boolean;
  /** القايد sees an employment toggle; everyone else sees read-only tags. */
  isAdmin: boolean;
  /** True while this member's employment toggle is awaiting the server. */
  pending: boolean;
  /** Fired when القايد flips employment — caller does optimistic update + refetch. */
  onToggleEmployed: (member: Profile) => void;
  /** Fired when القايد taps remove — caller opens the confirmation sheet. Hidden for self. */
  onRemove?: (member: Profile) => void;
}

/**
 * Never render a blank name: fall back to a placeholder when display_name is ''.
 * (New invites can't be nameless anymore — the invite form requires a name and
 * handle_new_user falls back to the email local part — this covers legacy rows.)
 */
export function memberNameOf(member: Pick<Profile, 'display_name'>): string {
  return member.display_name.trim() || 'عضو معزوم';
}

/** First-letter(s) initials for the avatar fallback. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '؟';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 1);
  return `${(parts[0] ?? '').slice(0, 1)}${(parts[1] ?? '').slice(0, 1)}`;
}

export const MemberRow: Component<MemberRowProps> = (props) => {
  const navigate = useNavigate();
  const name = () => memberNameOf(props.member);
  return (
    <ListRow
      ariaLabel={`ملف ${name()}`}
      onClick={() => {
        void navigate({ to: '/members/$id', params: { id: props.member.id } });
      }}
      leading={
        <MemberAvatar
          memberId={props.member.id}
          name={name()}
          size="list"
          initials={initialsOf(name())}
          src={props.member.avatar_url ?? undefined}
          alt={name()}
          ring={props.isMajor ? 'highlight' : props.isMe ? 'default' : false}
        />
      }
      title={
        <span class="inline-flex flex-wrap items-center gap-1.5">
          {name()}
          <Show when={props.isMe}>
            <span class="text-maroon text-[11px] font-bold">· أنت</span>
          </Show>
          {/* قايد — profiles.is_admin, the display mirror of the JWT claim. */}
          <Show when={props.member.is_admin}>
            <span class="text-gold inline-flex items-center gap-1 text-[11px] font-bold">
              <Crown size="1em" aria-hidden="true" />
              قايد
            </span>
          </Show>
          <Show when={!props.member.has_entered}>
            <Badge variant="warning">معزوم — ما دش بعد</Badge>
          </Show>
        </span>
      }
      subtitle={
        <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <EmployedTag employed={props.member.is_employed} />
          <Show when={props.isMajor}>
            <span class="text-gold-bright font-bold">· كبير هالشهر</span>
          </Show>
          <Show when={props.member.phone}>
            {(phone) => (
              <a
                href={`tel:${phone()}`}
                onClick={(e) => {
                  e.stopPropagation();
                }}
                class="text-maroon inline-flex min-h-[44px] items-center gap-1"
                aria-label={`اتصل بـ ${name()}`}
              >
                <Phone size="1em" aria-hidden="true" />
                {toArabicDigits(phone())}
              </a>
            )}
          </Show>
        </span>
      }
      trailing={
        <Show when={props.isAdmin}>
          <span class="inline-flex items-center gap-1.5">
            <Button
              variant={props.member.is_employed ? 'secondary' : 'gold'}
              disabled={props.pending}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleEmployed(props.member);
              }}
              class="!min-h-[44px] !px-[14px] !py-[8px] !text-[12px]"
            >
              <Show when={props.member.is_employed} fallback="موظف؟">
                موظف ✓
              </Show>
            </Button>
            {/* Remove (شيله) — القايد only, never on themselves. Destructive per
                semantic.danger; the caller opens a confirmation sheet first.
                For somebody who has never entered this is a REVOKE, not a
                removal — same call, but the label has to say what it does or
                القايد goes looking for a revoke button that does not exist. */}
            <Show when={!props.isMe && props.onRemove}>
              {(onRemove) => (
                <button
                  type="button"
                  aria-label={
                    props.member.has_entered ? `شيل ${name()} من الديوانية` : `ألغِ دعوة ${name()}`
                  }
                  disabled={props.pending}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove()(props.member);
                  }}
                  class="rounded-pill inline-flex min-h-[44px] min-w-[44px] items-center justify-center transition-transform active:scale-[0.95] disabled:opacity-50"
                  style={{
                    color: '#a8331f',
                    'background-color': 'rgba(168,51,31,0.10)',
                    'box-shadow': 'inset 0 0 0 1px rgba(168,51,31,0.30)',
                  }}
                >
                  <UserMinus size="1.2em" aria-hidden="true" />
                </button>
              )}
            </Show>
          </span>
        </Show>
      }
    />
  );
};
