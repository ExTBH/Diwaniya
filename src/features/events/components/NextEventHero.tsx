/**
 * NextEventHero — the soonest upcoming مناسبة on the majlis RaisedCard. Shows the
 * title, when (date · time), where (الديوانية or the place text with a pin), the
 * attendee avatar stack + "{count} جايين", and the RSVP controls. Tapping the card
 * body opens the full event.
 *
 * Pure presentational: takes the already-fetched event and emits intents
 * (onOpen / onChanged) so the route owns the resource + refetch.
 */
import { CalendarDays, MapPin, PartyPopper } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Show } from 'solid-js';
import { RaisedCard } from '~/components/ui';
import type { EventWithRsvps } from '../schema';
import { AttendeeStack } from './AttendeeStack';
import { RsvpButtons } from './RsvpButtons';
import { eventTimeLabel, eventDateLabel, eventPlaceLabel } from './eventDisplay';

export interface NextEventHeroProps {
  event: EventWithRsvps;
  /** Open the full event detail. */
  onOpen: () => void;
  /** Refetch after an RSVP change. */
  onChanged: () => void | Promise<void>;
}

export const NextEventHero: Component<NextEventHeroProps> = (props) => {
  return (
    <RaisedCard aria-label="أقرب مناسبة">
      <div class="flex flex-col gap-3.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-gold-soft inline-flex items-center gap-1.5 text-[13px] font-bold">
            <PartyPopper size="1em" aria-hidden="true" />
            أقرب مناسبة
          </span>
        </div>

        {/* Title + when/where — tapping opens detail. */}
        <button
          type="button"
          onClick={() => props.onOpen()}
          class="flex min-h-[44px] flex-col gap-2 text-start transition-transform active:scale-[0.99]"
        >
          <span class="font-heading text-[24px] leading-tight font-bold">{props.event.title}</span>
          <span class="text-gold-soft inline-flex items-center gap-1.5 text-[12.5px] font-bold">
            <CalendarDays size="1em" aria-hidden="true" />
            {eventDateLabel(props.event)} · {eventTimeLabel(props.event)}
          </span>
          <span class="text-gold-soft inline-flex items-center gap-1.5 text-[12.5px] font-bold">
            <Show when={!props.event.place_from_diwaniya}>
              <MapPin size="1em" aria-hidden="true" />
            </Show>
            {eventPlaceLabel(props.event)}
          </span>
        </button>

        {/* Attendees */}
        <AttendeeStack
          members={props.event.goingMembers}
          count={props.event.goingCount}
          tone="onMaroon"
        />

        {/* RSVP */}
        <RsvpButtons
          eventId={props.event.id}
          myRsvp={props.event.myRsvp}
          onChanged={props.onChanged}
          tone="onMaroon"
        />
      </div>
    </RaisedCard>
  );
};
