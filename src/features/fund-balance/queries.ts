import { supabase } from '~/lib/supabase/client';
import { spendingRowSchema, type SpendingRow } from '~/features/spending/schema';
import {
  fundAdjustmentInsertSchema,
  fundAdjustmentSchema,
  fundBalanceSchema,
  fundMovementSchema,
  settleOutOfPocketInputSchema,
  settleOutOfPocketResultSchema,
  type FundAdjustment,
  type FundAdjustmentInsert,
  type FundBalance,
  type FundMovement,
  type SettleOutcome,
  type SettleOutOfPocketResult,
} from './schema';

/**
 * Fund-balance data access (كم في الصندوق). Every row that crosses the boundary
 * is parsed through Zod before entering app state — the client is untrusted of
 * its own network/cache too.
 *
 * RLS / the functions are the boundary, not this file: every member reads the
 * balance, the history and the owed list; only القايد writes adjustments or
 * marks a pocket صرف repaid; the payer (or القايد) may let it go as a gift. The
 * balance itself is DERIVED by `fund_balance()` on every read — after any
 * mutation here, `refresh()` the balance resource (it is server-derived state).
 */

/**
 * The same payer embed the spending log uses (spending.payer_id → profiles.id).
 * Named by FK because spending now has THREE profile FKs (payer_id, created_by,
 * settled_by) and an unqualified embed would be ambiguous.
 */
const PAYER_EMBED = '*, payer:profiles!spending_payer_id_fkey(display_name, avatar_url)';

/** How much the diwaniya holds, what it owes members, and the two sides of it. */
export async function fetchFundBalance(): Promise<FundBalance> {
  const { data, error } = await supabase.rpc('fund_balance');

  if (error) throw error;

  // jsonb comes back as `Json`; Zod is what gives it a shape.
  return fundBalanceSchema.parse(data);
}

/**
 * Every movement behind the balance, newest first (signed: + in, − out).
 * `ref_id` breaks ties so rows landing on the same instant (two date-only
 * movements on one day) keep a stable order across refreshes — which is what
 * lets a keyed list reconcile in place instead of reshuffling.
 */
export async function fetchFundMovements(opts?: { limit?: number }): Promise<FundMovement[]> {
  let query = supabase
    .from('fund_movements')
    .select('*')
    .order('occurred_at', { ascending: false })
    .order('ref_id', { ascending: true });

  if (opts?.limit !== undefined) {
    query = query.limit(opts.limit);
  }

  const { data, error } = await query;

  if (error) throw error;
  return fundMovementSchema.array().parse(data);
}

/**
 * «الصندوق عليه» — out-of-pocket spending still owed to whoever paid it, newest
 * first, with the payer's display fields. These are exactly the rows summed into
 * `owed_to_members`, and the ones `settleOutOfPocket` accepts.
 */
export async function fetchOwedToMembers(): Promise<SpendingRow[]> {
  const { data, error } = await supabase
    .from('spending')
    .select(PAYER_EMBED)
    .eq('paid_from', 'pocket')
    .eq('reimbursement', 'owed')
    .order('spent_on', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) throw error;
  return spendingRowSchema.array().parse(data);
}

/**
 * End an owed out-of-pocket صرف: `repaid` (القايد only — the money leaves the fund
 * now, and the payer is notified) or `gift` (القايد or the payer himself — it
 * never touches the fund). Only from `owed`; a second settle raises. The rules
 * live in the function, not here.
 *
 * Returns exactly the columns it wrote — `patch(id, result)` the spending row,
 * `remove(id)` it from the owed list, and `refresh()` the balance.
 */
export async function settleOutOfPocket(
  spendingId: string,
  outcome: SettleOutcome,
): Promise<SettleOutOfPocketResult> {
  const input = settleOutOfPocketInputSchema.parse({ spendingId, outcome });

  const { data, error } = await supabase.rpc('settle_out_of_pocket', {
    p_spending_id: input.spendingId,
    p_outcome: input.outcome,
  });

  if (error) throw error;
  return settleOutOfPocketResultSchema.parse(data);
}

/**
 * Record money in or out of the fund that is not a قسط or a صرف (القايد only via
 * RLS). `created_by` is never sent — the DB sets it to `auth.uid()`.
 */
export async function addAdjustment(input: FundAdjustmentInsert): Promise<FundAdjustment> {
  const values = fundAdjustmentInsertSchema.parse(input);

  const { data, error } = await supabase.from('fund_adjustments').insert(values).select().single();

  if (error) throw error;
  return fundAdjustmentSchema.parse(data);
}

/**
 * Delete an adjustment (القايد only via RLS). Takes the adjustment's id — for a
 * history row, that is the movement's `ref_id` when its kind is
 * `adjustment_in` / `adjustment_out`.
 */
export async function deleteAdjustment(id: string): Promise<void> {
  const { error } = await supabase.from('fund_adjustments').delete().eq('id', id);

  if (error) throw error;
}
