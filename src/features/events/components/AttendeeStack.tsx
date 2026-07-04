/**
 * AttendeeStack — an overlapping row of attendee avatars (منو جاي؟) followed by a
 * "{count} جايين" label. Shows up to `max` avatars; any overflow collapses into a
 * "+N" chip avatar. Presentational: takes the already-rolled-up goingMembers.
 *
 * `tone` switches the count label color for placement on the maroon hero
 * (`on-maroon`) vs. a light surface (`ink`).
 */
import type { Component } from 'solid-js';
import { For, Show, mergeProps, splitProps } from 'solid-js';
import { MemberAvatar } from '~/features/members/components/MemberAvatar';
import { toArabicDigits } from '~/lib/format';
import type { GoingMember } from '../schema';
import { nameInitial } from './eventDisplay';

export interface AttendeeStackProps {
  members: GoingMember[];
  count: number;
  /** Max avatars before collapsing into a +N chip. */
  max?: number;
  /** Color context for the count label. */
  tone?: 'onMaroon' | 'ink';
}

export const AttendeeStack: Component<AttendeeStackProps> = (props) => {
  const merged = mergeProps({ max: 5, tone: 'ink' as const }, props);
  const [local] = splitProps(merged, ['members', 'count', 'max', 'tone']);

  const shown = (): GoingMember[] => local.members.slice(0, local.max);
  const overflow = (): number => Math.max(0, local.count - shown().length);

  return (
    <div class="flex items-center gap-2.5">
      <Show
        when={local.members.length > 0}
        fallback={
          <span
            class="text-[12px] font-bold"
            style={{ color: local.tone === 'onMaroon' ? 'var(--gold-soft)' : 'var(--ink-soft)' }}
          >
            لسا ما أكّد أحد 👀
          </span>
        }
      >
        {/* Overlapping avatar row — RTL: each subsequent avatar tucks under the prior. */}
        <div class="flex flex-row-reverse items-center">
          <For each={shown()}>
            {(member, i) => (
              <span
                class="relative inline-flex"
                style={{ 'margin-inline-start': i() === 0 ? '0' : '-10px', 'z-index': i() }}
              >
                <MemberAvatar
                  memberId={member.member_id}
                  name={member.display_name}
                  size="list"
                  initials={nameInitial(member.display_name)}
                  src={member.avatar_url ?? undefined}
                  alt={member.display_name}
                  ring="default"
                />
              </span>
            )}
          </For>
          <Show when={overflow() > 0}>
            <span
              class="text-on-maroon font-heading relative inline-flex shrink-0 items-center justify-center rounded-full"
              style={{
                width: '38px',
                height: '38px',
                'font-size': '13px',
                'margin-inline-start': '-10px',
                'background-color': 'var(--maroon)',
                'box-shadow': '0 0 0 1.5px var(--gold)',
              }}
              aria-hidden="true"
            >
              +{toArabicDigits(overflow())}
            </span>
          </Show>
        </div>

        <span
          class="text-[12px] font-bold"
          style={{ color: local.tone === 'onMaroon' ? 'var(--gold-soft)' : 'var(--ink-soft)' }}
        >
          {toArabicDigits(local.count)} جايين
        </span>
      </Show>
    </div>
  );
};
