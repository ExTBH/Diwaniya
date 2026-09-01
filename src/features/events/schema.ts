import { z } from 'zod';

/**
 * RSVP status for an event (مناسبة): a member is either going (جاي) or
 * declined (معتذر). No "maybe" — keep the attendee count honest.
 */
export const rsvpStatusSchema = z.enum(['going', 'declined']);

export type RsvpStatus = z.infer<typeof rsvpStatusSchema>;

/**
 * Runtime mirror of public.events — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const eventSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  starts_at: z.string(),
  place_text: z.string().nullable(),
  place_from_diwaniya: z.boolean(),
  note: z.string().nullable(),
  created_by: z.uuid(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Event = z.infer<typeof eventSchema>;

/**
 * Client-writable columns for creating an event. id/created_by/timestamps are
 * server-managed (created_by is stamped from auth.uid() and gated by RLS) and
 * therefore omitted. RLS requires the inserter to be a member with
 * created_by = self.
 */
export const eventInsertSchema = z.object({
  title: z.string().trim().min(1).max(120),
  starts_at: z.string(),
  place_text: z.string().trim().max(200).nullable().optional(),
  place_from_diwaniya: z.boolean().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export type EventInsert = z.infer<typeof eventInsertSchema>;

/**
 * Client-writable columns for editing an event (creator-or-admin via RLS).
 * Same shape as insert, all optional.
 */
export const eventUpdateSchema = eventInsertSchema.partial();

export type EventUpdate = z.infer<typeof eventUpdateSchema>;

/**
 * Runtime mirror of public.event_rsvps — 1:1 with the migration / DB types.
 */
export const eventRsvpSchema = z.object({
  id: z.uuid(),
  event_id: z.uuid(),
  member_id: z.uuid(),
  status: rsvpStatusSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

export type EventRsvp = z.infer<typeof eventRsvpSchema>;

/**
 * Minimal member display fields for an attendee avatar row (joined from
 * profiles via event_rsvps_member_id_fkey). `member_id` is the attendee's
 * profile id so the avatar can link to their member profile (/members/$id).
 *
 * Not going-specific — the معتذرين row renders the same shape — hence the
 * neutral name.
 */
export const rsvpMemberSchema = z.object({
  member_id: z.uuid(),
  display_name: z.string(),
  avatar_url: z.string().nullable(),
});

export type RsvpMember = z.infer<typeof rsvpMemberSchema>;

/**
 * Composed UI shape for the events list / detail / Home hero: the event row
 * plus its RSVP roll-up.
 *
 * These derived fields are computed in queries.ts (the rsvps are fetched
 * separately and reduced per event in JS), then validated here so the parsed
 * object is the exact shape screens consume:
 *   - goingCount / decliningCount — attendee tallies
 *   - myRsvp — the signed-in member's own status, or null if they haven't RSVP'd
 *   - goingMembers / decliningMembers — display fields for each group, so the
 *     detail screen can name WHO is coming and who begged off, not just how
 *     many. Both come free with the same joined query.
 */
export const eventWithRsvpsSchema = eventSchema.extend({
  goingCount: z.number().int().nonnegative(),
  decliningCount: z.number().int().nonnegative(),
  myRsvp: rsvpStatusSchema.nullable(),
  goingMembers: rsvpMemberSchema.array(),
  decliningMembers: rsvpMemberSchema.array(),
});

export type EventWithRsvps = z.infer<typeof eventWithRsvpsSchema>;
