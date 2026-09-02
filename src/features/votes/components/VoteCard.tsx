/**
 * VoteCard — a single vote (تصويت) in the list. Shows the title, a type chip
 * (خيارات / إيه-لا), how long is left («خلال ١٠ دقايق» / «غدًا» / a date), a status
 * badge (مفتوح / مقفّل), how many have voted, and a "صوّتت ✓" marker if the current
 * user already cast a ballot. Tapping the card navigates to the detail screen. All
 * numbers/dates route through lib/format.
 */
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Badge, Card, Chip } from '~/components/ui';
import { formatTimeUntil, isPast, toArabicDigits } from '~/lib/format';
import { useNow } from '~/lib/useNow';
import type { VoteListItem } from '../schema';

export interface VoteCardProps {
  vote: VoteListItem;
  onSelect: (id: string) => void;
}

/**
 * Human deadline copy at the granularity the deadline actually has: «خلال ١٠ دقايق»
 * while it's minutes away, «خلال ساعتين», «غدًا», a date once it's far off, and
 * «انتهى الوقت» once it has passed.
 *
 * This used to be `Math.ceil(diff / MS_PER_DAY)` + «باقي n يوم», which rounded
 * every sub-24h deadline up to «باقي ١ يوم» — a vote closing in ten minutes claimed
 * a day. formatTimeUntil picks the unit from the distance instead; see its docstring
 * for why Intl rather than a date package.
 */
function deadlineLabel(deadline: string | null, now: Date): string | null {
  if (!deadline) return null;
  const when = new Date(deadline);
  return isPast(when, now) ? 'انتهى الوقت' : formatTimeUntil(when, now);
}

const TYPE_LABEL: Record<VoteListItem['type'], string> = {
  options: 'خيارات',
  yes_no: 'إيه / لا',
};

export const VoteCard: Component<VoteCardProps> = (props) => {
  const now = useNow();
  const isOpen = (): boolean => props.vote.status === 'open';
  const deadline = (): string | null => deadlineLabel(props.vote.deadline, now());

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
