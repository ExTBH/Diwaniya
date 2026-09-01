import { supabase } from '~/lib/supabase/client';
import {
  requestSchema,
  requestInsertSchema,
  requestWithMetaSchema,
  type Request,
  type RequestInsert,
  type RequestWithMeta,
} from './schema';

/**
 * Requests feature data access (طلب). Every row that crosses the boundary is
 * parsed through Zod before entering app state — the client is untrusted of its
 * own network/cache too.
 *
 * Security note: the approval COUNT and the promotion to 'approved' (+ creation
 * of planned_spending) are SERVER-AUTHORITATIVE. Clients only insert/delete
 * their own request_approvals row; a trigger flips status when the snapshotted
 * threshold is reached. The single client-set status is 'rejected', gated to
 * admins by RLS. approvalCount/myApproval here are UX-only derivations.
 *
 * Deletes are admins-only too (`requests_delete_admin` + the delete grant); a
 * member cannot remove even their own طلب. See `deleteRequest`.
 */

/**
 * Embed the proposer profile via the requests_proposer_id_fkey relationship
 * (requests.proposer_id → profiles.id), aliased as `proposer`.
 */
const PROPOSER_EMBED = '*, proposer:profiles!requests_proposer_id_fkey(display_name, avatar_url)';

/** A request_approvals row reduced to the columns needed for the meta tallies. */
interface ApprovalTally {
  request_id: string;
  member_id: string;
}

/**
 * Fetch every request_approvals row and reduce it to per-request meta:
 * a count and the set of request_ids the given user has approved.
 */
async function fetchApprovalMeta(
  currentUserId: string,
): Promise<{ counts: Map<string, number>; mine: Set<string> }> {
  const { data, error } = await supabase.from('request_approvals').select('request_id, member_id');

  if (error) throw error;

  const counts = new Map<string, number>();
  const mine = new Set<string>();
  for (const row of (data ?? []) as ApprovalTally[]) {
    counts.set(row.request_id, (counts.get(row.request_id) ?? 0) + 1);
    if (row.member_id === currentUserId) mine.add(row.request_id);
  }
  return { counts, mine };
}

/**
 * All requests joined to their proposer, ordered open-first then newest-first,
 * each annotated with approvalCount and whether the current user has approved.
 * The count + myApproval come from a separate request_approvals fetch reduced
 * in JS, then merged onto each row before Zod parsing.
 */
export async function fetchRequests(currentUserId: string): Promise<RequestWithMeta[]> {
  const [{ data, error }, { counts, mine }] = await Promise.all([
    supabase
      .from('requests')
      .select(PROPOSER_EMBED)
      // 'open' sorts before 'approved'/'rejected' alphabetically — open first.
      .order('status', { ascending: true })
      .order('created_at', { ascending: false }),
    fetchApprovalMeta(currentUserId),
  ]);

  if (error) throw error;

  return (data ?? []).map((row) =>
    requestWithMetaSchema.parse({
      ...row,
      approvalCount: counts.get((row as { id: string }).id) ?? 0,
      myApproval: mine.has((row as { id: string }).id),
    }),
  );
}

/** A single request with proposer + approval meta, or null if not found. */
export async function fetchRequest(
  id: string,
  currentUserId: string,
): Promise<RequestWithMeta | null> {
  const [{ data, error }, { counts, mine }] = await Promise.all([
    supabase.from('requests').select(PROPOSER_EMBED).eq('id', id).maybeSingle(),
    fetchApprovalMeta(currentUserId),
  ]);

  if (error) throw error;
  if (!data) return null;

  return requestWithMetaSchema.parse({
    ...data,
    approvalCount: counts.get(id) ?? 0,
    myApproval: mine.has(id),
  });
}

/**
 * Propose a new request. proposer_id (auth.uid()) and threshold (snapshotted
 * from diwaniya.approval_threshold) are server defaults; status starts 'open'.
 */
export async function createRequest(input: RequestInsert): Promise<Request> {
  const payload = requestInsertSchema.parse(input);

  const { data, error } = await supabase
    .from('requests')
    .insert({
      title: payload.title,
      reason: payload.reason ?? null,
      est_cost: payload.est_cost,
    })
    .select()
    .single();

  if (error) throw error;
  return requestSchema.parse(data);
}

/**
 * Cast the current user's approval on a request: insert a request_approvals row
 * (member_id defaults to auth.uid()). The server may promote the request as a
 * side effect once the threshold is reached. A duplicate approval (unique
 * violation, 23505) is treated as a no-op rather than an error.
 */
export async function approveRequest(requestId: string): Promise<void> {
  const { error } = await supabase.from('request_approvals').insert({ request_id: requestId });

  if (error && error.code !== '23505') throw error;
}

/** Withdraw the user's own approval (RLS allows delete of own rows only). */
export async function withdrawApproval(requestId: string, memberId: string): Promise<void> {
  const { error } = await supabase
    .from('request_approvals')
    .delete()
    .eq('request_id', requestId)
    .eq('member_id', memberId);

  if (error) throw error;
}

/**
 * Admin (القايد) rejects a request. RLS gates this update to admins only.
 *
 * Reversible — see `reopenRequest`. `enforce_request_update` has always allowed
 * القايد to move a request off 'rejected'; only ENTERING 'approved' by hand is
 * refused, because that has to come from the approval threshold.
 */
export async function rejectRequest(requestId: string): Promise<Request> {
  const { data, error } = await supabase
    .from('requests')
    .update({ status: 'rejected' })
    .eq('id', requestId)
    .select()
    .single();

  if (error) throw error;
  return requestSchema.parse(data);
}

/**
 * Admin (القايد) takes a rejection back: 'rejected' → 'open', so the طلب is
 * collecting approvals again. Whatever approvals it already had are untouched —
 * they were never deleted on rejection — so a request that was one short of the
 * threshold picks up exactly where it was.
 *
 * `.eq('status', 'rejected')` is not a UX filter, it is the guard: it makes the
 * call a no-op on anything else, so this can never be used to drag an APPROVED
 * request back to open and strand the `planned_spending` row its promotion
 * created. `maybeSingle` therefore returns null when someone else got there
 * first, which the caller treats as "already handled" rather than an error.
 */
export async function reopenRequest(requestId: string): Promise<Request | null> {
  const { data, error } = await supabase
    .from('requests')
    .update({ status: 'open' })
    .eq('id', requestId)
    .eq('status', 'rejected')
    .select()
    .maybeSingle();

  if (error) throw error;
  return data ? requestSchema.parse(data) : null;
}

/**
 * Admin (القايد) deletes a request outright — allowed at ANY status (open,
 * rejected, approved), gated to admins by the `requests_delete_admin` policy.
 * This is the escape hatch رفض is not: a rejected طلب still sits on the list,
 * and some طلبات don't deserve the space.
 *
 * The request_approvals rows go with it via `on delete cascade`. What does NOT
 * go with it is the `planned_spending` row an approved request's promotion
 * created — that FK is `on delete set null`, so the purchase stays in الخطة,
 * merely detached from the طلب that proposed it. DeleteRequestSheet says so out
 * loud for an approved طلب; the alternative (cascading the spend away) would let
 * one tap silently rewrite the fund's plan.
 *
 * `id` is a uuid that already came out of a Zod-parsed request row
 * (requestSchema.id is z.uuid()), matching deleteVote/deleteEvent — hence no
 * re-parse here.
 */
export async function deleteRequest(id: string): Promise<void> {
  const { error } = await supabase.from('requests').delete().eq('id', id);

  if (error) throw error;
}
