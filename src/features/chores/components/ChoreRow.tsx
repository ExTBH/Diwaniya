/**
 * ChoreRow — one chore (مهمة) in the "كل المهام" list: ListRow with a
 * ClipboardList tile, the schedule + mode subtitle, and a trailing hint —
 * the next-up member's avatar for rotation chores (الدور عليه), the pool size
 * for fixed chores, or a paused badge when the chore is inactive.
 */
import { ClipboardList } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Avatar, Badge, IconTile, ListRow } from '~/components/ui';
import { toArabicDigits } from '~/lib/format';
import type { ChoreWithMembers } from '../schema';
import { choreSubtitleLabel, nameInitial } from './choreDisplay';

export interface ChoreRowProps {
  chore: ChoreWithMembers;
  onClick?: () => void;
}

export const ChoreRow: Component<ChoreRowProps> = (props) => {
  return (
    <ListRow
      leading={<IconTile icon={ClipboardList} />}
      title={props.chore.title}
      subtitle={choreSubtitleLabel(props.chore)}
      onClick={props.onClick ? () => props.onClick?.() : undefined}
      ariaLabel={props.onClick ? props.chore.title : undefined}
      trailing={
        <Show
          when={props.chore.active}
          fallback={<Badge variant="neutral">موقّفة حاليًا</Badge>}
        >
          <Show
            when={props.chore.nextUp}
            fallback={
              <Badge variant="neutral">{toArabicDigits(props.chore.members.length)} أعضاء</Badge>
            }
          >
            {(next) => (
              <span class="flex items-center gap-2">
                <span class="text-ink-soft text-[11px] font-medium">الدور على</span>
                <Avatar
                  size="list"
                  initials={nameInitial(next().display_name)}
                  src={next().avatar_url ?? undefined}
                  alt={next().display_name}
                />
              </span>
            )}
          </Show>
        </Show>
      }
    />
  );
};
