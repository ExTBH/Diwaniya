/**
 * InstantVoteCard — a single instant vote (تصويت سريع) in the list. Shows the
 * title, a mode badge (استطلاع / عشوائي), the ballot count, a "صوّتت ✓" marker
 * when the signed-in member has already voted, and — once resolved — the winning
 * place ("الفايز: …"). The whole card is a link into the detail screen.
 *
 * Counts route through lib/format; icons are Lucide line/currentColor. Read-only
 * presentational card — no mutations live here.
 */
import { Link } from '@tanstack/solid-router';
import { Check, Dice5, Vote } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { Badge, Card, IconTile } from '~/components/ui';
import { toArabicDigits } from '~/lib/format';
import type { InstantVoteListItem } from '../schema';

export interface InstantVoteCardProps {
  vote: InstantVoteListItem;
  /** Resolved winning place name, if the query carried one through the list. */
  resultName?: string | null;
}

export const InstantVoteCard: Component<InstantVoteCardProps> = (props) => {
  const isRandom = (): boolean => props.vote.mode === 'random';
  const resolved = (): boolean => props.vote.result_place_id !== null;

  return (
    <Link
      to="/instant-vote/$id"
      params={{ id: props.vote.id }}
      class="block no-underline transition-transform active:scale-[0.99]"
    >
      <Card class="flex flex-col gap-3">
        {/* Header: icon + title + mode badge */}
        <div class="flex items-center gap-3">
          <IconTile icon={isRandom() ? Dice5 : Vote} />
          <span class="text-ink min-w-0 flex-1 truncate text-[14px] font-bold">
            {props.vote.title}
          </span>
          <Badge variant="neutral">
            <Show when={isRandom()} fallback="استطلاع">
              عشوائي
            </Show>
          </Badge>
        </div>

        {/* Meta row: ballot count + voted marker */}
        <div class="flex items-center justify-between">
          <span class="text-ink-soft text-[11.5px] font-bold">
            {toArabicDigits(props.vote.ballotCount)} صوت
          </span>
          <Show when={props.vote.myVoted}>
            <span
              class="inline-flex items-center gap-1 text-[11.5px] font-bold"
              style={{ color: '#1f7a4d' }}
            >
              <Check size="1em" aria-hidden="true" />
              صوّتت
            </span>
          </Show>
        </div>

        {/* Resolved winner */}
        <Show when={resolved()}>
          <p class="text-maroon text-[12.5px] font-bold">
            الفايز:{' '}
            <Show when={props.resultName} fallback="تم الاختيار">
              {(name) => <span>{name()}</span>}
            </Show>
          </p>
        </Show>
      </Card>
    </Link>
  );
};
