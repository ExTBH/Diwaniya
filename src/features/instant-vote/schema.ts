import { z } from 'zod';
import { foodPlaceSchema, type FoodPlace } from '~/features/food/schema';

/**
 * Instant-vote mode (تصويت سريع):
 *   'poll'   → members vote for a food place; tally decides.
 *   'random' → a place is drawn at random (the UI picks client-side, then
 *              calls resolveInstantVote with the chosen place).
 */
export const instantVoteModeSchema = z.enum(['poll', 'random']);

export type InstantVoteMode = z.infer<typeof instantVoteModeSchema>;

/**
 * Runtime mirror of public.instant_votes — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const instantVoteSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  mode: instantVoteModeSchema,
  created_by: z.uuid(),
  closes_at: z.string().nullable(),
  result_place_id: z.uuid().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type InstantVote = z.infer<typeof instantVoteSchema>;

/**
 * Client insert payload. Column-scoped to match the migration's INSERT grant
 * (title, mode, created_by, closes_at) — clients cannot set result_place_id.
 * created_by is server-defaulted from auth.uid(), so it is omitted here too.
 */
export const instantVoteInsertSchema = z.object({
  title: z.string().trim().min(1).max(120),
  mode: instantVoteModeSchema,
  closes_at: z.string().nullable().optional(),
});

export type InstantVoteInsert = z.infer<typeof instantVoteInsertSchema>;

/**
 * Runtime mirror of public.instant_vote_ballots — kept 1:1 with the migration
 * and the generated DB types. One ballot per (instant_vote_id, member_id).
 */
export const instantVoteBallotSchema = z.object({
  id: z.uuid(),
  instant_vote_id: z.uuid(),
  member_id: z.uuid(),
  place_id: z.uuid(),
  created_at: z.string(),
});

export type InstantVoteBallot = z.infer<typeof instantVoteBallotSchema>;

/**
 * One row of the per-place tally for a vote: a food place plus how many ballots
 * point at it. Computed in the query transform, not stored.
 */
export const instantVoteTallySchema = z.object({
  place_id: z.uuid(),
  place_name: z.string(),
  count: z.number(),
});

export type InstantVoteTally = z.infer<typeof instantVoteTallySchema>;

/**
 * List-row shape: an instant vote plus the total ballot count and whether the
 * signed-in member has voted. Reduced/derived in the query, not a DB shape.
 */
export const instantVoteListItemSchema = instantVoteSchema.extend({
  ballotCount: z.number(),
  myVoted: z.boolean(),
});

export type InstantVoteListItem = z.infer<typeof instantVoteListItemSchema>;

/**
 * Composed detail view for one instant vote:
 *   - the vote row itself
 *   - `tallies`: per-place counts, descending by count
 *   - `total`: total ballots cast
 *   - `myBallot`: the signed-in member's chosen place_id, or null
 *   - `resultPlace`: the resolved food_place row if result_place_id is set
 *
 * Everything but the base vote row is derived in the query and assembled here;
 * the parsed object is the exact UI shape.
 */
export const instantVoteDetailSchema = instantVoteSchema.extend({
  tallies: instantVoteTallySchema.array(),
  total: z.number(),
  myBallot: z.uuid().nullable(),
  resultPlace: foodPlaceSchema.nullable(),
});

export type InstantVoteDetail = z.infer<typeof instantVoteDetailSchema>;

/** Re-export for callers assembling detail views from joined place data. */
export type { FoodPlace };
