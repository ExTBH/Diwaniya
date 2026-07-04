/**
 * VoteCard — a single vote (تصويت) in the list. Shows the title, a type chip
 * (خيارات / إيه-لا), the deadline ("باقي n يوم" if still ahead, else the formatted
 * date), a status badge (مفتوح / مقفّل), how many have voted, and a "صوّتت ✓"
 * marker if the current user already cast a ballot. Tapping the card navigates to
 * the detail screen. All numbers/dates route through lib/format.
 */
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Badge, Card, Chip } from '~/components/ui';
import { formatDate, toArabicDigits } from '~/lib/format';
import type { VoteListItem } from '../schema';

export interface VoteCardProps {
  vote: VoteListItem;
  onSelect: (id: string) => void;
}

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** Human deadline copy: "باقي n يوم" while ahead, else the formatted date. */
function deadlineLabel(deadline: string | null): string | null {
  if (!deadline) return null;
  const when = new Date(deadline);
  const daysLeft = Math.ceil((when.getTime() - Date.now()) / MS_PER_DAY);
  if (daysLeft > 0) return `باقي ${toArabicDigits(daysLeft)} يوم`;
  return formatDate(when);
}

const TYPE_LABEL: Record<VoteListItem['type'], string> = {
  options: 'خيارات',
  yes_no: 'إيه / لا',
};

export const VoteCard: Component<VoteCardProps> = (props) => {
  const isOpen = (): boolean => props.vote.status === 'open';
  const deadline = (): string | null => deadlineLabel(props.vote.deadline);

  return (
    <Card
      class="flex cursor-pointer flex-col gap-3 transition-transform active:scale-[0.99]"
      role="button"
      tabindex={0}
      onClick={() => props.onSelect(props.vote.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          props.onSelect(props.vote.id);
        }
      }}
    >
      {/* Header: title + status badge */}
      <div class="flex items-start gap-3">
        <span class="text-ink flex-1 text-[15px] leading-snug font-bold">{props.vote.title}</span>
        <Show when={isOpen()} fallback={<Badge variant="neutral">مقفّل</Badge>}>
          <Badge variant="warning">مفتوح</Badge>
        </Show>
      </div>

      {/* Type + deadline */}
      <div class="flex flex-wrap items-center gap-2">
        <Chip>{TYPE_LABEL[props.vote.type]}</Chip>
        <Show when={deadline()}>
          {(label) => <span class="text-ink-soft text-[11.5px] font-bold">{label()}</span>}
        </Show>
      </div>

      {/* Footer: ballot count + my-voted marker */}
      <div class="flex items-center justify-between">
        <span class="text-ink-soft text-[11.5px] font-bold">
          {toArabicDigits(props.vote.ballotCount)} صوّتوا
        </span>
        <Show when={props.vote.myVoted}>
          <span class="text-[11.5px] font-bold" style={{ color: '#1f7a4d' }}>
            صوّتت ✓
          </span>
        </Show>
      </div>
    </Card>
  );
};
