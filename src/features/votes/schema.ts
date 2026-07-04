import { z } from 'zod';

/**
 * Vote kinds (تصويت):
 *   - 'options': pick one of several labelled options (vote_options rows).
 *   - 'yes_no': a simple yes/no decision (boolean ballots).
 */
export const voteTypeSchema = z.enum(['options', 'yes_no']);

export type VoteType = z.infer<typeof voteTypeSchema>;

/**
 * Vote lifecycle:
 *   open → closed.
 * Status (and winner) are SERVER/creator-authoritative — clients can't set them
 * on insert (column-scoped INSERT), only the creator/admin closes a vote.
 */
export const voteStatusSchema = z.enum(['open', 'closed']);

export type VoteStatus = z.infer<typeof voteStatusSchema>;

/**
 * Runtime mirror of public.votes — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const voteSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  type: voteTypeSchema,
  deadline: z.string().nullable(),
  status: voteStatusSchema,
  created_by: z.uuid(),
  winner_option_id: z.uuid().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Vote = z.infer<typeof voteSchema>;

/**
 * Client-writable columns for creating a vote. The DB INSERT is column-scoped to
 * (title, type, deadline, created_by); created_by defaults to auth.uid() and
 * status/winner_option_id/id/timestamps are server-managed, so all are omitted.
 */
export const voteInsertSchema = z.object({
  title: z.string().trim().min(1).max(120),
  type: voteTypeSchema,
  deadline: z.string().nullable().optional(),
});

export type VoteInsert = z.infer<typeof voteInsertSchema>;

/**
 * Runtime mirror of public.vote_options — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts).
 */
export const voteOptionSchema = z.object({
  id: z.uuid(),
  vote_id: z.uuid(),
  label: z.string(),
  icon: z.string().nullable(),
  created_at: z.string(),
});

export type VoteOption = z.infer<typeof voteOptionSchema>;

/**
 * Client-writable columns for adding an option to an 'options' vote. id and
 * created_at are server-managed and omitted.
 */
export const voteOptionInsertSchema = z.object({
  vote_id: z.uuid(),
  label: z.string().trim().min(1).max(120),
  icon: z.string().trim().max(60).nullable().optional(),
});

export type VoteOptionInsert = z.infer<typeof voteOptionInsertSchema>;

/**
 * Runtime mirror of public.vote_ballots — one row per (vote, member), unique on
 * that pair. Shape is server-validated: 'options' votes set option_id, 'yes_no'
 * votes set choice. Members upsert only their own row while the vote is open.
 */
export const voteBallotSchema = z.object({
  id: z.uuid(),
  vote_id: z.uuid(),
  member_id: z.uuid(),
  option_id: z.uuid().nullable(),
  choice: z.boolean().nullable(),
  created_at: z.string(),
});

export type VoteBallot = z.infer<typeof voteBallotSchema>;

/**
 * Per-option tally for an 'options' vote: the option_id and how many ballots
 * picked it. Computed in the query from the vote's ballots, not stored.
 */
export const voteOptionTallySchema = z.object({
  option_id: z.uuid(),
  count: z.number().int().nonnegative(),
});

export type VoteOptionTally = z.infer<typeof voteOptionTallySchema>;

/**
 * The current user's ballot reduced to just the choice they made (or null if
 * they haven't voted): option_id for 'options' votes, choice for 'yes_no'.
 */
export const myBallotSchema = z
  .object({
    option_id: z.uuid().nullable(),
    choice: z.boolean().nullable(),
  })
  .nullable();

export type MyBallot = z.infer<typeof myBallotSchema>;

/**
 * Composed detail view for a single vote screen: the vote row plus its options,
 * per-option tallies, total ballot count, the current user's ballot, and (for
 * 'yes_no' votes) the yes/no counts. Everything beyond the base vote row is
 * computed in the query from a separate ballots fetch — see queries.ts — passed
 * in here and validated, so the parsed object is the exact UI shape.
 */
export const voteDetailSchema = voteSchema.extend({
  options: voteOptionSchema.array(),
  tallies: voteOptionTallySchema.array(),
  ballotCount: z.number().int().nonnegative(),
  myBallot: myBallotSchema,
  yesCount: z.number().int().nonnegative(),
  noCount: z.number().int().nonnegative(),
});

export type VoteDetail = z.infer<typeof voteDetailSchema>;

/**
 * Lighter joined view for the votes list/cards: the vote row plus the total
 * ballot count and whether the current user has voted. Avoids the heavier
 * options/tallies joins the detail view needs. ballotCount/myVoted are computed
 * in the query from a separate ballots fetch and validated here.
 */
export const voteListItemSchema = voteSchema.extend({
  ballotCount: z.number().int().nonnegative(),
  myVoted: z.boolean(),
});

export type VoteListItem = z.infer<typeof voteListItemSchema>;
