/**
 * MemberAvatar — a tappable Avatar that opens the member's profile (/members/$id).
 *
 * A thin wrapper around the design-system <Avatar>: it renders the same circle but
 * wrapped in an accessible <button> that navigates to the viewed member's profile.
 * `stopPropagation` keeps it working when nested inside another tappable row (e.g.
 * a ListRow or an event hero card) — the avatar tap goes to the profile, not the row.
 *
 * Pass-through Avatar props (size/initials/src/ring/class) are forwarded as-is; only
 * `memberId` (where to navigate) and `name` (for the accessible label) are extra.
 */
import { useNavigate } from '@tanstack/solid-router';
import type { Component } from 'solid-js';
import { Avatar, type AvatarProps } from '~/components/ui';

export interface MemberAvatarProps extends AvatarProps {
  /** The member this avatar represents — tapping opens /members/$id. */
  memberId: string;
  /** Member name for the accessible label ("ملف {name}"); falls back to alt. */
  name?: string;
}

export const MemberAvatar: Component<MemberAvatarProps> = (props) => {
  const navigate = useNavigate();

  const label = (): string => {
    const who = props.name ?? props.alt;
    return who ? `ملف ${who}` : 'ملف العضو';
  };

  return (
    <button
      type="button"
      aria-label={label()}
      onClick={(e) => {
        e.stopPropagation();
        void navigate({ to: '/members/$id', params: { id: props.memberId } });
      }}
      class="inline-flex shrink-0 rounded-full transition-transform active:scale-[0.95]"
    >
      <Avatar
        size={props.size}
        initials={props.initials}
        src={props.src}
        alt={props.alt}
        ring={props.ring}
        class={props.class}
      />
    </button>
  );
};
