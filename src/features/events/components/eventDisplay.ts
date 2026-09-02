/**
 * Display helpers for events (مناسبة) — date/time + place formatting that route
 * through ar-BH locale and Arabic-Indic numerals. Kept separate from queries so
 * UI modules stay side-effect-free and tree-shakeable.
 */
import { formatDate } from '~/lib/format';
import type { EventWithRsvps } from '../schema';

/** Time-of-day in ar-BH (e.g. ٨٫٣٠ م) with Arabic-Indic numerals via Intl. */
const timeFormatter = new Intl.DateTimeFormat('ar-BH', {
  hour: 'numeric',
  minute: '2-digit',
});

/** Parse the ISO `starts_at` into a Date once, for the display helpers. */
export function startsAtDate(event: Pick<EventWithRsvps, 'starts_at'>): Date {
  return new Date(event.starts_at);
}

/** Long ar-BH date for an event's start (Arabic-Indic numerals). */
export function eventDateLabel(event: Pick<EventWithRsvps, 'starts_at'>): string {
  return formatDate(startsAtDate(event));
}

/** ar-BH time-of-day for an event's start (Arabic-Indic numerals). */
export function eventTimeLabel(event: Pick<EventWithRsvps, 'starts_at'>): string {
  return timeFormatter.format(startsAtDate(event));
}

/** Combined "<date> · <time>" label. */
export function eventWhenLabel(event: Pick<EventWithRsvps, 'starts_at'>): string {
  return `${eventDateLabel(event)} · ${eventTimeLabel(event)}`;
}

/**
 * Human place label: "الديوانية" when it's at the diwaniya, else the free-text
 * place, else a gentle "مكان لسا ما تحدد" placeholder.
 */
export function eventPlaceLabel(
  event: Pick<EventWithRsvps, 'place_from_diwaniya' | 'place_text'>,
): string {
  if (event.place_from_diwaniya) return 'الديوانية';
  const text = event.place_text?.trim();
  return text && text.length > 0 ? text : 'مكان لسا ما تحدد';
}

/**
 * Re-exported from lib/format, which is now its only implementation — this was a
 * byte-identical copy of the one in the sibling feature.
 */
export { nameInitial } from '~/lib/format';
