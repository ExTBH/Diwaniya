import { supabase } from '~/lib/supabase/client';
import {
  plannedSpendingSchema,
  spendingCategoryTotalSchema,
  spendingInsertSchema,
  spendingRowSchema,
  spendingSchema,
  type PlannedSpending,
  type PlannedStatus,
  type Spending,
  type SpendingCategoryTotal,
  type SpendingInsert,
  type SpendingRow,
} from './schema';

/**
 * Spending feature data access (مصروف · المخطط له). Every row that crosses the
 * boundary is parsed through Zod before entering app state — the client is
 * untrusted of its own network/cache too. RLS is the real boundary: members may
 * read; any member may log spending (`created_by` defaults to `auth.uid()`);
 * only the creator-or-admin may edit/delete a spending row; planned items are
 * admin-inserted/deleted and the planned → purchased transition is trigger-enforced.
 */

/**
 * Embed the payer profile via the spending_payer_id_fkey relationship
 * (spending.payer_id → profiles.id), aliased as `payer`. `payer_id` is nullable,
 * so `payer` may come back null.
 */
const PAYER_EMBED = '*, payer:profiles!spending_payer_id_fkey(display_name, avatar_url)';

/**
 * The half-open month range [month, nextMonth) for a `YYYY-MM` or `YYYY-MM-DD`
 * month key. Spending is filtered on `spent_on` (a date), so a date range is
 * correct regardless of day-of-month.
 */
function monthRange(month: string): { start: string; end: string } {
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const m = Number(monthStr); // 1-based
  const start = `${year.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-01`;
  const nextYear = m === 12 ? year + 1 : year;
  const nextM = m === 12 ? 1 : m + 1;
  const end = `${nextYear.toString().padStart(4, '0')}-${nextM.toString().padStart(2, '0')}-01`;
  return { start, end };
}

/**
 * All spending, joined to the (optional) payer profile, newest first. When
 * `opts.month` (`YYYY-MM`) is given, limited to expenses whose `spent_on` falls
 * in that calendar month.
 */
export async function fetchSpending(opts?: { month?: string }): Promise<SpendingRow[]> {
  let query = supabase.from('spending').select(PAYER_EMBED);

  if (opts?.month) {
    const { start, end } = monthRange(opts.month);
    query = query.gte('spent_on', start).lt('spent_on', end);
  }

  const { data, error } = await query.order('spent_on', { ascending: false });

  if (error) throw error;
  return spendingRowSchema.array().parse(data);
}

/**
 * Per-category spend totals for a month. Computed client-side: fetch the month's
 * rows and reduce by category (PostgREST aggregates are avoided to keep RLS-safe
 * shapes simple). The reduced result is parsed before it enters app state.
 */
export async function fetchSpendingByCategory(month: string): Promise<SpendingCategoryTotal[]> {
  const { start, end } = monthRange(month);

  const { data, error } = await supabase
    .from('spending')
    .select('category, amount')
    .gte('spent_on', start)
    .lt('spent_on', end);

  if (error) throw error;

  const totals = new Map<string, number>();
  for (const row of data ?? []) {
    const category = String(row.category);
    const amount = Number(row.amount);
    totals.set(category, (totals.get(category) ?? 0) + amount);
  }

  const result = Array.from(totals, ([category, total]) => ({ category, total }));
  return spendingCategoryTotalSchema.array().parse(result);
}

/**
 * Log an expense. Input is validated against the insert schema; `created_by` is
 * the server-side `auth.uid()` default and is never sent from the client.
 */
export async function logSpending(input: SpendingInsert): Promise<Spending> {
  const values = spendingInsertSchema.parse(input);

  const { data, error } = await supabase.from('spending').insert(values).select().single();

  if (error) throw error;
  return spendingSchema.parse(data);
}

/**
 * Edit an existing expense. RLS gates this to the creator-or-admin. The patch is
 * validated against the insert schema (all fields optional) so only client-
 * writable columns are ever sent.
 */
export async function updateSpending(
  id: string,
  patch: Partial<SpendingInsert>,
): Promise<Spending> {
  const values = spendingInsertSchema.partial().parse(patch);

  const { data, error } = await supabase
    .from('spending')
    .update(values)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return spendingSchema.parse(data);
}

/** Delete an expense. RLS gates this to the creator-or-admin. */
export async function deleteSpending(id: string): Promise<void> {
  const { error } = await supabase.from('spending').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Planned-spending items (المخطط له), newest first. Optionally filtered by
 * status ('planned' | 'purchased'). RLS: any member may read.
 */
export async function fetchPlannedSpending(status?: PlannedStatus): Promise<PlannedSpending[]> {
  let query = supabase.from('planned_spending').select('*');

  if (status) {
    query = query.eq('status', status);
  }

  const { data, error } = await query.order('created_at', { ascending: false });

  if (error) throw error;
  return plannedSpendingSchema.array().parse(data);
}

/**
 * The planned → purchased flow: (1) log the actual expense, then (2) mark the
 * planned item purchased and link it to the new spending row.
 *
 * CAVEAT — non-transactional: this is two separate PostgREST calls. If the
 * second fails, the spending row already exists. To make a retry safe, the
 * returned `spendingId` is passed back via `existingSpendingId` so logSpending
 * (the side-effectful step) runs at most once. Acceptable for this app's scale;
 * a fully atomic version would need an RPC. RLS gates each step (any member may
 * log spending; the planned-status update is trigger-enforced to planned →
 * purchased, and the linked spending must be one the caller logged).
 */
export async function markPlannedPurchased(
  plannedId: string,
  spending: SpendingInsert,
  existingSpendingId?: string,
): Promise<{ planned: PlannedSpending; spendingId: string }> {
  const spendingId = existingSpendingId ?? (await logSpending(spending)).id;

  const { data, error } = await supabase
    .from('planned_spending')
    .update({ status: 'purchased', purchased_spending_id: spendingId })
    .eq('id', plannedId)
    .select()
    .single();

  if (error) throw error;
  return { planned: plannedSpendingSchema.parse(data), spendingId };
}
