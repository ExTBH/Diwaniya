import { z } from 'zod';
import { supabase } from '~/lib/supabase/client';
import { foodPlaceSchema } from '~/features/food/schema';
import {
  instantVoteBallotSchema,
  instantVoteDetailSchema,
  instantVoteInsertSchema,
  instantVoteListItemSchema,
  instantVoteSchema,
  type InstantVote,
  type InstantVoteBallot,
  type InstantVoteDetail,
  type InstantVoteInsert,
  type InstantVoteListItem,
} from './schema';

/**
 * Instant-vote feature data access (تصويت سريع — وين نطلب؟). Every row that
 * crosses the boundary is parsed through Zod before entering app state — the
 * client is untrusted of its own network/cache too.
 *
 * Security note: RLS is the boundary. Ballots are own-only (INSERT/UPDATE/DELETE
 * gated to member_id = auth.uid()); the vote's result_place_id can only be set
 * by the creator or an admin via UPDATE. Clients never set result_place_id at
 * insert time (the INSERT grant is column-scoped to title/mode/created_by/
 * closes_at). The poll's "options" are simply food_places rows the UI offers;
 * there is no separate options table — ballots reference food_places directly.
 */

/**
 * Embed the ballot's place name via instant_vote_ballots_place_id_fkey
 * (instant_vote_ballots.place_id → food_places.id), aliased as `place`.
 */
const BALLOT_PLACE_EMBED = '*, place:food_places!instant_vote_ballots_place_id_fkey(name)';

/** Raw ballot rows for one vote, with the embedded place name. */
const ballotWithPlaceSchema = instantVoteBallotSchema.extend({
  place: z.object({ name: z.string() }).nullable(),
});

/**
 * List of instant votes, newest first, each with its total ballot count and
 * whether the signed-in member has voted. Ballots are fetched once and reduced
 * per vote (the group is ~10 members, so this stays tiny).
 */
export async function fetchInstantVotes(currentUserId: string): Promise<InstantVoteListItem[]> {
  const [votesRes, ballotsRes] = await Promise.all([
    supabase.from('instant_votes').select('*').order('created_at', { ascending: false }),
    supabase.from('instant_vote_ballots').select('instant_vote_id, member_id'),
  ]);

  if (votesRes.error) throw votesRes.error;
  if (ballotsRes.error) throw ballotsRes.error;

  const votes = instantVoteSchema.array().parse(votesRes.data);
  const ballots = z
    .object({ instant_vote_id: z.uuid(), member_id: z.uuid() })
    .array()
    .parse(ballotsRes.data);

  const items = votes.map((vote) => {
    const forVote = ballots.filter((b) => b.instant_vote_id === vote.id);
    return {
      ...vote,
      ballotCount: forVote.length,
      myVoted: forVote.some((b) => b.member_id === currentUserId),
    } satisfies InstantVoteListItem;
  });

  return instantVoteListItemSchema.array().parse(items);
}

/**
 * Full detail for one instant vote: the vote row, per-place tallies (descending
 * by count), total ballots, the signed-in member's chosen place, and — if
 * resolved — the result food_place row joined in.
 */
export async function fetchInstantVoteDetail(
  ivId: string,
  currentUserId: string,
): Promise<InstantVoteDetail | null> {
  const voteRes = await supabase.from('instant_votes').select('*').eq('id', ivId).maybeSingle();
  if (voteRes.error) throw voteRes.error;
  if (!voteRes.data) return null;
  const vote = instantVoteSchema.parse(voteRes.data);

  const ballotsRes = await supabase
    .from('instant_vote_ballots')
    .select(BALLOT_PLACE_EMBED)
    .eq('instant_vote_id', ivId);
  if (ballotsRes.error) throw ballotsRes.error;
  const ballots = ballotWithPlaceSchema.array().parse(ballotsRes.data);

  // Reduce ballots into a per-place tally keyed by place_id.
  const tallyMap = new Map<string, { place_id: string; place_name: string; count: number }>();
  for (const b of ballots) {
    const existing = tallyMap.get(b.place_id);
    if (existing) {
      existing.count += 1;
    } else {
      tallyMap.set(b.place_id, {
        place_id: b.place_id,
        place_name: b.place?.name ?? '',
        count: 1,
      });
    }
  }
  const tallies = [...tallyMap.values()].sort((a, b) => b.count - a.count);

  const myBallot = ballots.find((b) => b.member_id === currentUserId)?.place_id ?? null;

  // Attach the resolved result place if one is set.
  let resultPlace = null;
  if (vote.result_place_id) {
    const placeRes = await supabase
      .from('food_places')
      .select('*')
      .eq('id', vote.result_place_id)
      .maybeSingle();
    if (placeRes.error) throw placeRes.error;
    resultPlace = placeRes.data ? foodPlaceSchema.parse(placeRes.data) : null;
  }

  return instantVoteDetailSchema.parse({
    ...vote,
    tallies,
    total: ballots.length,
    myBallot,
    resultPlace,
  });
}

/**
 * Create an instant vote. created_by defaults from auth.uid() server-side; the
 * INSERT grant is column-scoped so result_place_id can never be set here. Poll
 * options are food_places the UI offers — no options table is written.
 */
export async function createInstantVote(input: InstantVoteInsert): Promise<InstantVote> {
  const payload = instantVoteInsertSchema.parse(input);

  const { data, error } = await supabase.from('instant_votes').insert(payload).select().single();

  if (error) throw error;
  return instantVoteSchema.parse(data);
}

/**
 * Cast (or change) the signed-in member's ballot. Upserts on the
 * (instant_vote_id, member_id) unique constraint so re-voting overwrites the
 * prior choice. member_id defaults from auth.uid(); RLS gates this to own rows.
 */
export async function castInstantBallot(
  ivId: string,
  currentUserId: string,
  placeId: string,
): Promise<InstantVoteBallot> {
  const { data, error } = await supabase
    .from('instant_vote_ballots')
    .upsert(
      { instant_vote_id: ivId, member_id: currentUserId, place_id: placeId },
      { onConflict: 'instant_vote_id,member_id' },
    )
    .select()
    .single();

  if (error) throw error;
  return instantVoteBallotSchema.parse(data);
}

/**
 * Delete an instant vote (creator-or-admin only — gated by the
 * instant_votes_delete_own / instant_votes_delete_admin policies). Its ballots
 * go with it via `on delete cascade`; the food_places it pointed at are
 * untouched (the FK lives on the ballot/result side).
 *
 * `id` is a uuid that already came out of a Zod-parsed instant_votes row
 * (instantVoteSchema.id is z.uuid()), matching deleteEvent/deleteFoodPlace —
 * hence no re-parse here.
 */
export async function deleteInstantVote(id: string): Promise<void> {
  const { error } = await supabase.from('instant_votes').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Set the final result for a vote (creator or admin only — RLS enforced).
 *
 * For 'poll' mode the caller passes the winning place (e.g. the top tally).
 * For 'random' mode the CALLER (UI) draws a random place client-side first,
 * then calls this with the drawn place_id — randomness is a UX concern, not a
 * server one; the server only records the chosen result.
 */
export async function resolveInstantVote(ivId: string, placeId: string): Promise<InstantVote> {
  const { data, error } = await supabase
    .from('instant_votes')
    .update({ result_place_id: placeId })
    .eq('id', ivId)
    .select()
    .single();

  if (error) throw error;
  return instantVoteSchema.parse(data);
}
