/**
 * MemberRow — one member as a design-system ListRow: Avatar + display name, with
 * subtitle tags (موظف · كبير هالشهر · أنت) and, for القايد only, an employment toggle.
 *
 * Tags carry meaning the client can actually know: employment is a profile column,
 * كبير comes from this month's draw, أنت is the signed-in user. Admin status is a
 * JWT claim and is NOT readable for other members — so there is deliberately no
 * admin badge here. The toggle calls the admin-gated `set_member_employed` RPC.
 */
import { useNavigate } from '@tanstack/solid-router';
import { Briefcase, Phone } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Button, ListRow } from '~/components/ui';
import { toArabicDigits } from '~/lib/format';
import type { Profile } from '../schema';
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
  return (
    <ListRow
      ariaLabel={`ملف ${props.member.display_name}`}
      onClick={() => {
        void navigate({ to: '/members/$id', params: { id: props.member.id } });
      }}
      leading={
        <MemberAvatar
          memberId={props.member.id}
          name={props.member.display_name}
          size="list"
          initials={initialsOf(props.member.display_name)}
          src={props.member.avatar_url ?? undefined}
          alt={props.member.display_name}
          ring={props.isMajor ? 'highlight' : props.isMe ? 'default' : false}
        />
      }
      title={
        <span class="inline-flex items-center gap-1.5">
          {props.member.display_name}
          <Show when={props.isMe}>
            <span class="text-maroon text-[11px] font-bold">· أنت</span>
          </Show>
        </span>
      }
      subtitle={
        <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <Show
            when={props.member.is_employed}
            fallback={<span class="text-ink-soft">مو موظف</span>}
          >
            <span class="inline-flex items-center gap-1">
              <Briefcase size="1em" aria-hidden="true" />
              موظف
            </span>
          </Show>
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
                aria-label={`اتصل بـ ${props.member.display_name}`}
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
        </Show>
      }
    />
  );
};
