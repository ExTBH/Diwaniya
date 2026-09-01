import { supabase } from '~/lib/supabase/client';
import {
  eventInsertSchema,
  eventRsvpSchema,
  eventSchema,
  eventUpdateSchema,
  eventWithRsvpsSchema,
  type Event,
  type EventInsert,
  type EventRsvp,
  type EventUpdate,
  type EventWithRsvps,
  type RsvpMember,
  type RsvpStatus,
} from './schema';

/**
 * Events feature data access (مناسبة). Every row that crosses the boundary is
 * parsed through Zod before entering app state — the client is untrusted of its
 * own network/cache too. RLS is the real access boundary:
 *   - events:      SELECT all members · INSERT member with created_by = self ·
 *                  UPDATE/DELETE creator-or-admin
 *   - event_rsvps: SELECT all members · INSERT/UPDATE/DELETE own (member_id self)
 */

/**
 * RSVP rows joined to the member profile via the event_rsvps_member_id_fkey
 * relationship (event_rsvps.member_id → profiles.id). Pulled across the events
 * in scope and reduced per event in JS to build the roll-up.
 */
const RSVP_EMBED =
  'event_id, member_id, status, profiles!event_rsvps_member_id_fkey(display_name, avatar_url)';

/** Shape of one joined RSVP row returned by the RSVP_EMBED select. */
interface RsvpJoinRow {
  event_id: string;
  member_id: string;
  status: string;
  profiles: { display_name: string; avatar_url: string | null } | null;
}

/** Per-event RSVP accumulator built while reducing the joined rows. */
interface RsvpRollup {
  goingCount: number;
  decliningCount: number;
  myRsvp: RsvpStatus | null;
  goingMembers: RsvpMember[];
  decliningMembers: RsvpMember[];
}

/**
 * Reduce the flat joined RSVP rows into a per-event roll-up keyed by event_id.
 * `myRsvp` is the current user's status for that event, if any.
 */
function rollupRsvps(rows: RsvpJoinRow[], currentUserId: string): Map<string, RsvpRollup> {
  const byEvent = new Map<string, RsvpRollup>();

  for (const row of rows) {
    let rollup = byEvent.get(row.event_id);
    if (!rollup) {
      rollup = {
        goingCount: 0,
        decliningCount: 0,
        myRsvp: null,
        goingMembers: [],
        decliningMembers: [],
      };
      byEvent.set(row.event_id, rollup);
    }

    // Both groups keep their joined profile: the embed already fetched it, so
    // naming the معتذرين costs nothing beyond not throwing the rows away.
    if (row.status === 'going' || row.status === 'declined') {
      const going = row.status === 'going';
      if (going) rollup.goingCount += 1;
      else rollup.decliningCount += 1;

      if (row.profiles) {
        (going ? rollup.goingMembers : rollup.decliningMembers).push({
          member_id: row.member_id,
          display_name: row.profiles.display_name,
          avatar_url: row.profiles.avatar_url,
        });
      }
    }

    if (row.member_id === currentUserId && (row.status === 'going' || row.status === 'declined')) {
      rollup.myRsvp = row.status;
    }
  }

  return byEvent;
}

/** Merge a base event with its (possibly absent) roll-up and parse to the UI shape. */
function composeEvent(event: Event, rollup: RsvpRollup | undefined): EventWithRsvps {
  return eventWithRsvpsSchema.parse({
    ...event,
    goingCount: rollup?.goingCount ?? 0,
    decliningCount: rollup?.decliningCount ?? 0,
    myRsvp: rollup?.myRsvp ?? null,
    goingMembers: rollup?.goingMembers ?? [],
    decliningMembers: rollup?.decliningMembers ?? [],
  });
}

/**
 * All events with their RSVP roll-up, ordered by start time ascending
 * (upcoming first; the UI may split upcoming/past). Events and their RSVPs are
 * fetched separately and joined in JS to keep one row per event.
 */
export async function fetchEvents(currentUserId: string): Promise<EventWithRsvps[]> {
  const { data: eventRows, error: eventsError } = await supabase
    .from('events')
    .select('*')
    .order('starts_at', { ascending: true });

  if (eventsError) throw eventsError;
  const events = eventSchema.array().parse(eventRows);
  if (events.length === 0) return [];

  const { data: rsvpRows, error: rsvpsError } = await supabase
    .from('event_rsvps')
    .select(RSVP_EMBED)
    .in(
      'event_id',
      events.map((e) => e.id),
    );

  if (rsvpsError) throw rsvpsError;
  const byEvent = rollupRsvps(rsvpRows ?? [], currentUserId);

  return events.map((event) => composeEvent(event, byEvent.get(event.id)));
}

/** A single event with its RSVP roll-up, or null if not found / not visible. */
export async function fetchEvent(
  id: string,
  currentUserId: string,
): Promise<EventWithRsvps | null> {
  const { data: eventRow, error: eventError } = await supabase
    .from('events')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (eventError) throw eventError;
  if (!eventRow) return null;
  const event = eventSchema.parse(eventRow);

  const { data: rsvpRows, error: rsvpsError } = await supabase
    .from('event_rsvps')
    .select(RSVP_EMBED)
    .eq('event_id', id);

  if (rsvpsError) throw rsvpsError;
  const byEvent = rollupRsvps(rsvpRows ?? [], currentUserId);

  return composeEvent(event, byEvent.get(event.id));
}

/**
 * The soonest event whose start time is now or later, for the Home hero.
 * Returns null when there's nothing upcoming.
 */
export async function fetchNextEvent(currentUserId: string): Promise<EventWithRsvps | null> {
  const { data: eventRow, error: eventError } = await supabase
    .from('events')
    .select('*')
    .gte('starts_at', new Date().toISOString())
    .order('starts_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (eventError) throw eventError;
  if (!eventRow) return null;
  const event = eventSchema.parse(eventRow);

  const { data: rsvpRows, error: rsvpsError } = await supabase
    .from('event_rsvps')
    .select(RSVP_EMBED)
    .eq('event_id', event.id);

  if (rsvpsError) throw rsvpsError;
  const byEvent = rollupRsvps(rsvpRows ?? [], currentUserId);

  return composeEvent(event, byEvent.get(event.id));
}

/**
 * Create an event. `created_by` is stamped server-side from auth.uid() (DB
 * default + RLS), so it's never sent from the client. Input is validated against
 * the client-writable column set.
 */
export async function createEvent(input: EventInsert): Promise<Event> {
  const payload = eventInsertSchema.parse(input);

  const { data, error } = await supabase.from('events').insert(payload).select().single();

  if (error) throw error;
  return eventSchema.parse(data);
}

/**
 * Set (or change) the signed-in member's RSVP for an event. Upserts on the
 * (event_id, member_id) unique constraint; member_id is sent explicitly to
 * resolve the conflict target but RLS still enforces it must be self.
 */
export async function setRsvp(
  eventId: string,
  currentUserId: string,
  status: RsvpStatus,
): Promise<EventRsvp> {
  const { data, error } = await supabase
    .from('event_rsvps')
    .upsert(
      { event_id: eventId, member_id: currentUserId, status },
      { onConflict: 'event_id,member_id' },
    )
    .select()
    .single();

  if (error) throw error;
  return eventRsvpSchema.parse(data);
}

/**
 * Edit an event (creator-or-admin via RLS). Input is validated against the
 * client-writable column set; the server rejects anything else.
 */
export async function updateEvent(id: string, patch: EventUpdate): Promise<Event> {
  const input = eventUpdateSchema.parse(patch);

  const { data, error } = await supabase
    .from('events')
    .update(input)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return eventSchema.parse(data);
}

/** Delete an event (creator-or-admin via RLS). */
export async function deleteEvent(id: string): Promise<void> {
  const { error } = await supabase.from('events').delete().eq('id', id);

  if (error) throw error;
}
