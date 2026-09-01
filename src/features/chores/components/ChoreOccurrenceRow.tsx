/**
 * ChoreOccurrenceRow — one member's turn (دور) in today's board: the assignee's
 * avatar, the chore title, and a trailing state control.
 *
 * When the occurrence belongs to the current user it's actionable: a gold
 * "خلصتها" button while pending, and a tappable "تم ✓" while done — the toggle
 * is reversible (the DB trigger stamps/clears done_at server-side). Other
 * members' turns are read-only: a "تم ✓" / "باقي" badge.
 */
import { Check } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show, createSignal } from 'solid-js';
import { Avatar, Badge, Button, ListRow } from '~/components/ui';
import { formatDayMonth, parseDateOnly, todayDateOnly } from '~/lib/format';
import { toast } from '~/lib/toast';
import { markOccurrence } from '../queries';
import type { OccurrenceWithChore } from '../schema';
import { nameInitial } from './choreDisplay';

export interface ChoreOccurrenceRowProps {
  occurrence: OccurrenceWithChore;
  /** True when this turn belongs to the signed-in member (enables the toggle). */
  mine: boolean;
  /** Called after a successful toggle so the host can refetch the board. */
  onChanged?: () => void;
}

export const ChoreOccurrenceRow: Component<ChoreOccurrenceRowProps> = (props) => {
  const [busy, setBusy] = createSignal(false);

  const done = (): boolean => props.occurrence.status === 'done';

  /**
   * A one-time chore whose date has slipped is carried forward onto the board (see
   * fetchOpenOccurrences), so the row must not keep claiming it is «دورك اليوم».
   * Derived from the date rather than stored — there is no overdue status.
   */
  const overdue = (): boolean =>
    props.occurrence.status === 'pending' && props.occurrence.due_date < todayDateOnly();

  async function toggle(): Promise<void> {
    setBusy(true);
    try {
      await markOccurrence(props.occurrence.id, done() ? 'pending' : 'done');
      toast.success(done() ? 'رجّعناها لك' : 'عفية عليك 👏');
      props.onChanged?.();
    } catch {
      toast.error('ما زبطت، حاول مرة ثانية.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ListRow
      leading={
        <Avatar
          size="list"
          initials={nameInitial(props.occurrence.assignee.display_name)}
          src={props.occurrence.assignee.avatar_url ?? undefined}
          alt={props.occurrence.assignee.display_name}
        />
      }
      title={props.occurrence.choreTitle}
      subtitle={
        <Show
          when={overdue()}
          fallback={props.mine ? 'دورك اليوم' : props.occurrence.assignee.display_name}
        >
          <span class="text-danger">
            {props.mine ? 'عليك من' : props.occurrence.assignee.display_name + ' · من'}{' '}
            <span class="num">{formatDayMonth(parseDateOnly(props.occurrence.due_date))}</span>
          </span>
        </Show>
      }
      trailing={
        <Show
          when={props.mine}
          fallback={
            <Show
              when={done()}
              fallback={
                <Badge variant={overdue() ? 'danger' : 'neutral'}>
                  {overdue() ? 'متأخرة' : 'باقي'}
                </Badge>
              }
            >
              <Badge variant="success">تم ✓</Badge>
            </Show>
          }
        >
          <Show
            when={!done()}
            fallback={
              <Button
                variant="secondary"
                leadingIcon={Check}
                disabled={busy()}
                class="min-h-[36px] px-4 py-2 text-[12px]"
                onClick={() => void toggle()}
              >
                تم
              </Button>
            }
          >
            <Button
              variant="gold"
              disabled={busy()}
              class="min-h-[36px] px-4 py-2 text-[12px]"
              onClick={() => void toggle()}
            >
              خلصتها
            </Button>
          </Show>
        </Show>
      }
    />
  );
};
