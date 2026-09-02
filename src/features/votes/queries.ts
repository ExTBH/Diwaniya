import { supabase } from '~/lib/supabase/client';
import {
  voteSchema,
  voteInsertSchema,
  voteOptionSchema,
  voteBallotSchema,
  voteDetailSchema,
  voteListItemSchema,
  type Vote,
  type VoteInsert,
  type VoteBallot,
  type VoteDetail,
  type VoteListItem,
  type VoteVoter,
} from './schema';

/**
 * Votes feature data access (تصويت). Every row that crosses the boundary is
 * parsed through Zod before entering app state — the client is untrusted of its
 * own network/cache too.
 *
 * Security note: vote status and winner are SERVER/creator-authoritative. The
 * INSERT on votes is column-scoped (title, type, deadline, created_by) so a
 * client cannot self-set status/winner; a BEFORE-INSERT/UPDATE trigger enforces
 * that ballots are only cast while the vote is open and have the correct shape
 * (options → option_id, yes_no → choice); and closing a vote / setting a winner
 * is a creator-or-admin UPDATE gated by RLS. The tallies/myBallot derived here
 * are UX-only.
 */

/** A vote_ballots row reduced to the columns needed for the tallies. */
interface BallotTally {
  vote_id: string;
  member_id: string;
  option_id: string | null;
  choice: boolean | null;
}

/**
 * Ballots joined to the voter's profile via the vote_ballots_member_id_fkey
 * relationship (vote_ballots.member_id → profiles.id), so a vote can name WHO
 * picked what rather than only how many did. `vote_ballots` is readable by every
 * member by policy, so this adds no disclosure — see voteVoterSchema.
 */
const VOTER_EMBED =
  'vote_id, member_id, option_id, choice, profiles!vote_ballots_member_id_fkey(display_name, avatar_url)';

/** Shape of one joined ballot row returned by the VOTER_EMBED select. */
interface BallotVoterJoinRow extends BallotTally {
  profiles: { display_name: string; avatar_url: string | null } | null;
}

/**
 * The display fields for one voter. A ballot whose profile embed came back null
 * (a member row deleted under us) still counts in the tally but has no name to
 * show, so it degrades to «؟» rather than dropping the vote.
 */
function toVoter(row: BallotVoterJoinRow): VoteVoter {
  return {
    member_id: row.member_id,
    display_name: row.profiles?.display_name ?? '؟',
    avatar_url: row.profiles?.avatar_url ?? null,
  };
}

/** Reduced per-vote ballot meta for the list view: total count + my-voted set. */
function reduceListMeta(rows: BallotTally[], currentUserId: string) {
  const counts = new Map<string, number>();
  const mine = new Set<string>();
  for (const row of rows) {
    counts.set(row.vote_id, (counts.get(row.vote_id) ?? 0) + 1);
    if (row.member_id === currentUserId) mine.add(row.vote_id);
  }
  return { counts, mine };
}

/**
 * All votes, ordered newest-first (the UI may surface open-first on top of this).
 * Each row is annotated with its total ballotCount and whether the current user
 * has voted, reduced in JS from a separate vote_ballots fetch before Zod parsing.
 */
export async function fetchVotes(currentUserId: string): Promise<VoteListItem[]> {
  const [{ data, error }, ballots] = await Promise.all([
    supabase.from('votes').select('*').order('created_at', { ascending: false }),
    supabase.from('vote_ballots').select('vote_id, member_id, option_id, choice'),
  ]);

  if (error) throw error;
  if (ballots.error) throw ballots.error;

  const { counts, mine } = reduceListMeta(ballots.data ?? [], currentUserId);

  return (data ?? []).map((row) =>
    voteListItemSchema.parse({
      ...row,
      ballotCount: counts.get((row as { id: string }).id) ?? 0,
      myVoted: mine.has((row as { id: string }).id),
    }),
  );
}

/**
 * A single vote assembled into its detail shape: the vote row, its options, the
 * per-option tallies, the total ballot count, the current user's ballot, and the
 * yes/no counts. Vote + options + all of this vote's ballots are fetched, then
 * the tallies and myBallot are reduced in JS. Returns null if the vote is gone.
 */
export async function fetchVoteDetail(
  voteId: string,
  currentUserId: string,
): Promise<VoteDetail | null> {
  const [voteRes, optionsRes, ballotsRes] = await Promise.all([
    supabase.from('votes').select('*').eq('id', voteId).maybeSingle(),
    supabase
      .from('vote_options')
      .select('*')
      .eq('vote_id', voteId)
      .order('created_at', { ascending: true }),
    // Ordered so the voter rows read in the order people actually voted.
    supabase
      .from('vote_ballots')
      .select(VOTER_EMBED)
      .eq('vote_id', voteId)
      .order('created_at', { ascending: true }),
  ]);

  if (voteRes.error) throw voteRes.error;
  if (optionsRes.error) throw optionsRes.error;
  if (ballotsRes.error) throw ballotsRes.error;
  if (!voteRes.data) return null;

  const ballots = (ballotsRes.data ?? []) as unknown as BallotVoterJoinRow[];

  // Per-option tallies (options votes) and yes/no counts (yes_no votes), each
  // carrying WHO voted that way — one pass, since the voter list and the count are
  // the same data and deriving them separately is how they drift apart.
  const optionVoters = new Map<string, VoteVoter[]>();
  const yesVoters: VoteVoter[] = [];
  const noVoters: VoteVoter[] = [];
  let myBallot: VoteDetail['myBallot'] = null;

  for (const b of ballots) {
    const voter = toVoter(b);

    if (b.option_id !== null) {
      const list = optionVoters.get(b.option_id);
      if (list) list.push(voter);
      else optionVoters.set(b.option_id, [voter]);
    }
    if (b.choice === true) yesVoters.push(voter);
    else if (b.choice === false) noVoters.push(voter);

    if (b.member_id === currentUserId) {
      myBallot = { option_id: b.option_id, choice: b.choice };
    }
  }

  const options = voteOptionSchema.array().parse(optionsRes.data ?? []);
  const tallies = options.map((o) => {
    const voters = optionVoters.get(o.id) ?? [];
    // count IS voters.length by construction — kept as its own field because the
    // ballot cards read the number and the voter rows read the list.
    return { option_id: o.id, count: voters.length, voters };
  });

  return voteDetailSchema.parse({
    ...voteRes.data,
    options,
    tallies,
    ballotCount: ballots.length,
    myBallot,
    yesCount: yesVoters.length,
    noCount: noVoters.length,
    yesVoters,
    noVoters,
  });
}

/**
 * The ONE open vote Home should surface: unvoted ones first, then — and this is
 * the part that changed — a vote the member HAS already answered, for as long as it
 * is still running.
 *
 * It used to drop a vote the moment you cast a ballot, which read as the vote
 * having been dealt with and vanishing. But an open vote is not finished business:
 * the tally is still moving, the ballot is still changeable (`castBallot` upserts),
 * and «٣ من ١٠ صوّتوا» is exactly the thing you want on Home while a decision is
 * live. So voting now UPDATES the card in place instead of removing it. It leaves
 * Home when the vote stops being live — the deadline passes, or somebody closes it
 * — which is the moment there is genuinely nothing left to do.
 *
 * Ordering: soonest deadline first, then no-deadline votes, then oldest first so
 * the longest-waiting one surfaces. An unvoted vote always outranks a voted one,
 * because an unanswered ballot is the only thing here that needs the member.
 *
 * A PAST deadline is excluded even while `status` is still 'open': nothing
 * auto-closes a vote at its deadline server-side (deliberately — closing records a
 * winner and stays a human act), so "open" and "still running" are not the same
 * thing, and a stale vote sitting on Home forever is the visible cost of confusing
 * them.
 *
 * Shape: two narrow reads against existing policies — no new SQL, no new index. The
 * chosen vote is assembled through fetchVoteDetail so Home gets the exact same
 * Zod-parsed shape the detail screen casts against.
 */
export async function fetchPendingVote(currentUserId: string): Promise<VoteDetail | null> {
  if (!currentUserId) return null;

  const [openRes, mineRes] = await Promise.all([
    supabase
      .from('votes')
      .select('id, deadline, created_at')
      .eq('status', 'open')
      .order('deadline', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true }),
    supabase.from('vote_ballots').select('vote_id').eq('member_id', currentUserId),
  ]);

  if (openRes.error) throw openRes.error;
  if (mineRes.error) throw mineRes.error;

  const voted = new Set((mineRes.data ?? []).map((row) => row.vote_id));
  const nowMs = Date.now();

  // Still running: no deadline at all, or one that hasn't passed.
  const live = (openRes.data ?? []).filter(
    (row) => row.deadline === null || new Date(row.deadline).getTime() > nowMs,
  );

  // The query already sorted by urgency; picking the first unvoted one preserves
  // that order, and only falls through to an already-answered vote when there is
  // nothing left waiting on the member.
  const next = live.find((row) => !voted.has(row.id)) ?? live[0];
  if (!next) return null;

  return fetchVoteDetail(next.id, currentUserId);
}

/**
 * The options insert of a two-step createVote failed AFTER the vote row was
 * created. Carries the created vote so the caller can still reconcile its list
 * (the vote EXISTS server-side — silently dropping it made a created vote seem
 * to vanish) while surfacing the underlying failure.
 */
export class VoteOptionsInsertError extends Error {
  constructor(
    readonly vote: Vote,
    cause: unknown,
  ) {
    super(
      `Vote ${vote.id} was created but inserting its options failed: ${
        cause instanceof Error
          ? cause.message
          : typeof cause === 'object' && cause !== null && 'message' in cause
            ? String(cause.message)
            : String(cause)
      }`,
      { cause },
    );
    this.name = 'VoteOptionsInsertError';
  }
}

/**
 * Create a vote, then (for 'options' votes) insert its options.
 *
 * NOTE: this is a TWO-STEP, NON-TRANSACTIONAL flow — there is no runtime server
 * to wrap it in a transaction. The vote is inserted first; if the follow-up
 * option insert fails, the vote already exists without options — that case is
 * thrown as VoteOptionsInsertError (carrying the created vote) so the caller can
 * refetch/reconcile instead of pretending nothing was created. created_by
 * defaults to auth.uid(); status starts 'open' server-side.
 */
export async function createVote(
  input: VoteInsert,
  options?: { label: string; icon?: string | null }[],
): Promise<Vote> {
  const payload = voteInsertSchema.parse(input);

  const { data, error } = await supabase
    .from('votes')
    .insert({
      title: payload.title,
      type: payload.type,
      deadline: payload.deadline ?? null,
    })
    .select()
    .single();

  if (error) throw error;
  const vote = voteSchema.parse(data);

  if (vote.type === 'options' && options && options.length > 0) {
    const { error: optError } = await supabase.from('vote_options').insert(
      options.map((o) => ({
        vote_id: vote.id,
        label: o.label,
        icon: o.icon ?? null,
      })),
    );
    if (optError) throw new VoteOptionsInsertError(vote, optError);
  }

  return vote;
}

/**
 * Cast (or change) the current user's ballot on a vote. Upserts on the unique
 * (vote_id, member_id) pair so a re-vote replaces the previous ballot. The
 * payload carries option_id for 'options' votes OR choice for 'yes_no' votes;
 * member_id defaults to auth.uid(). The server trigger validates the shape and
 * that the vote is still open, and RLS gates the row to the caller.
 */
export async function castBallot(
  voteId: string,
  currentUserId: string,
  selection: { optionId?: string; choice?: boolean },
): Promise<VoteBallot> {
  const { data, error } = await supabase
    .from('vote_ballots')
    .upsert(
      {
        vote_id: voteId,
        member_id: currentUserId,
        option_id: selection.optionId ?? null,
        choice: selection.choice ?? null,
      },
      { onConflict: 'vote_id,member_id' },
    )
    .select()
    .single();

  if (error) throw error;
  return voteBallotSchema.parse(data);
}

/**
 * Delete a vote (creator-or-admin only — gated by the votes_delete_own /
 * votes_delete_admin policies). The vote's options and every ballot cast on it
 * go with it via `on delete cascade`, and the winner_option_id back-link is
 * `on delete set null`, so nothing is orphaned.
 *
 * `id` is a uuid that already came out of a Zod-parsed vote row (voteSchema.id
 * is z.uuid()), matching deleteEvent/deleteSpending/deleteChore — hence no
 * re-parse here.
 */
export async function deleteVote(id: string): Promise<void> {
  const { error } = await supabase.from('votes').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Close a vote (creator/admin only — gated by RLS). For 'options' votes a winner
 * is recorded: either the explicitly passed winnerOptionId, or the top option by
 * ballot count computed from the vote's current detail. Returns the updated vote.
 */
export async function closeVote(voteId: string, winnerOptionId?: string): Promise<Vote> {
  let winner = winnerOptionId ?? null;

  // For options votes with no explicit winner, compute the top option.
  if (winner === null) {
    const { data: vote, error: voteErr } = await supabase
      .from('votes')
      .select('type')
      .eq('id', voteId)
      .single();
    if (voteErr) throw voteErr;

    if (vote.type === 'options') {
      const { data: ballots, error: ballotErr } = await supabase
        .from('vote_ballots')
        .select('option_id')
        .eq('vote_id', voteId);
      if (ballotErr) throw ballotErr;

      const counts = new Map<string, number>();
      for (const b of (ballots ?? []) as { option_id: string | null }[]) {
        if (b.option_id !== null) counts.set(b.option_id, (counts.get(b.option_id) ?? 0) + 1);
      }
      let top: string | null = null;
      let topCount = -1;
      for (const [optionId, count] of counts) {
        if (count > topCount) {
          top = optionId;
          topCount = count;
        }
      }
      winner = top;
    }
  }

  const { data, error } = await supabase
    .from('votes')
    .update({ status: 'closed', winner_option_id: winner })
    .eq('id', voteId)
    .select()
    .single();

  if (error) throw error;
  return voteSchema.parse(data);
}
