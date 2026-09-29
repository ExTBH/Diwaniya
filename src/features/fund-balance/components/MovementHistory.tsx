/**
 * MovementHistory — «وين راحت الفلوس»: every movement behind the balance, newest
 * first, under a heading per month. Each row is a ListRow with the kind's icon,
 * the line's label (the قسط's month, the صرف's title, the adjustment's note), who
 * and when, and the SIGNED amount in the success (in) or danger (out) tone.
 *
 * Grouping is by month-key STRING (see movementDisplay.monthKeyOf): the outer
 * `<For>` sees the same strings across a refresh, so months and the reconciled
 * rows inside them stay put rather than being rebuilt.
 *
 * القايد gets a delete control on adjustment rows — the only movement that is
 * its own record here (the rest are deleted where they live: the payment, the
 * صرف). The row only asks; the screen confirms and deletes.
 */
import { Trash2 } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For, Show, createMemo } from 'solid-js';
import { IconTile, ListRow } from '~/components/ui';
import { formatDayMonth, formatMonthYear, formatSignedBHD } from '~/lib/format';
import type { FundMovement } from '../schema';
import {
  MOVEMENT_ICON,
  MOVEMENT_KIND_LABEL,
  isAdjustment,
  monthKeyOf,
  monthStart,
} from './movementDisplay';

export interface MovementHistoryProps {
  movements: readonly FundMovement[];
  /** Display name for a member id, if known. */
  memberName: (id: string) => string | undefined;
  isAdmin: boolean;
  onDeleteAdjustment: (movement: FundMovement) => void;
}

export const MovementHistory: Component<MovementHistoryProps> = (props) => {
  const months = createMemo(() => [...new Set(props.movements.map(monthKeyOf))]);
  const inMonth = (key: string): FundMovement[] =>
    props.movements.filter((movement) => monthKeyOf(movement) === key);

  return (
    <div class="flex flex-col gap-4">
      <For each={months()}>
        {(key) => (
          <section class="flex flex-col gap-2" aria-label={formatMonthYear(monthStart(key))}>
            <h3 class="text-ink-soft ps-1.5 text-[12px] font-bold">
              {formatMonthYear(monthStart(key))}
            </h3>
            <div class="flex flex-col gap-2">
              <For each={inMonth(key)}>
                {(movement) => (
                  <MovementRow
                    movement={movement}
                    memberName={props.memberName}
                    canDelete={props.isAdmin && isAdjustment(movement.kind)}
                    onDelete={() => props.onDeleteAdjustment(movement)}
                  />
                )}
              </For>
            </div>
          </section>
        )}
      </For>
    </div>
  );
};

const MovementRow: Component<{
  movement: FundMovement;
  memberName: (id: string) => string | undefined;
  canDelete: boolean;
  onDelete: () => void;
}> = (props) => {
  const who = (): string | undefined =>
    props.movement.member_id ? props.memberName(props.movement.member_id) : undefined;
  const incoming = (): boolean => props.movement.amount >= 0;

  return (
    <ListRow
      leading={<IconTile icon={MOVEMENT_ICON[props.movement.kind]} />}
      title={props.movement.label}
      subtitle={
        <>
          {MOVEMENT_KIND_LABEL[props.movement.kind]}
          <Show when={who()}>{(name) => <> · {name()}</>}</Show> ·{' '}
          {formatDayMonth(new Date(props.movement.occurred_at))}
        </>
      }
      trailing={
        <span class="flex items-center gap-1">
          <span
            class="num text-[14px] font-bold"
            classList={{ 'text-success': incoming(), 'text-danger': !incoming() }}
          >
            {formatSignedBHD(props.movement.amount)}
          </span>
          <Show when={props.canDelete}>
            <button
              type="button"
              aria-label={`امسح «${props.movement.label}»`}
              onClick={() => props.onDelete()}
              class="text-ink-mute inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[18px]"
            >
              <Trash2 size="1em" aria-hidden="true" />
            </button>
          </Show>
        </span>
      }
    />
  );
};
