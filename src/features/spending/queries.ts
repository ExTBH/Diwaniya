import { z } from 'zod';
import { supabase } from '~/lib/supabase/client';
import {
  plannedSpendingInsertSchema,
  plannedSpendingSchema,
  recurringSpendingInsertSchema,
  recurringSpendingSchema,
  recurringSpendingUpdateSchema,
  spendingCategoryTotalSchema,
  spendingInsertSchema,
  spendingRowSchema,
  spendingSchema,
  spendingUpdateSchema,
  type PlannedSpending,
  type PlannedSpendingInsert,
  type PlannedStatus,
  type RecurringSpending,
  type RecurringSpendingInsert,
  type RecurringSpendingUpdate,
  type Spending,
  type SpendingCategoryTotal,
  type SpendingInsert,
  type SpendingRow,
  type SpendingUpdate,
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
 * The spending log also asks whether an electricity reading owns the row
 * (reverse embed on electricity_readings.spending_id) — such a row is edited
 * from the meter, not the spending sheet.
 */
const LOG_EMBED = `${PAYER_EMBED}, meter:electricity_readings!electricity_readings_spending_id_fkey(id)`;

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
  let query = supabase.from('spending').select(LOG_EMBED);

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
 * Log an expense (القايد only via RLS). Input is validated against the insert
 * schema; `created_by` is the server-side `auth.uid()` default and is never sent
 * from the client. `paid_from: 'pocket'` (with `payer_id`) logs it as the payer's
 * own money — the row comes back `reimbursement: 'owed'`, set by the DB.
 */
export async function logSpending(input: SpendingInsert): Promise<Spending> {
  const values = spendingInsertSchema.parse(input);

  const { data, error } = await supabase.from('spending').insert(values).select().single();

  if (error) throw error;
  return spendingSchema.parse(data);
}

/**
 * Edit an existing expense. RLS gates this to القايد. The patch is validated
 * against the update schema (every insert field optional) so only client-
 * writable columns are ever sent — never reimbursement/settled_*, which only
 * `settle_out_of_pocket()` writes. Switching `paid_from` re-derives the
 * reimbursement server-side; a row the fund already paid back refuses edits to
 * its amount, payer and source.
 */
export async function updateSpending(id: string, patch: SpendingUpdate): Promise<Spending> {
  const values = spendingUpdateSchema.parse(patch);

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

  // Dated items first and soonest-first — a bill due tomorrow outranks a coffee
  // machine somebody proposed this morning. `nullsFirst: false` keeps undated
  // طلب-promoted items below the calendar, where they belong; created_at breaks
  // ties and orders the undated tail newest-first, as it always did.
  const { data, error } = await query
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false });

  if (error) throw error;
  return plannedSpendingSchema.array().parse(data);
}

/**
 * Add a planned item by hand (القايد only via RLS) — the path that did not exist
 * until now, which is why the empty state used to say items appear only when a طلب
 * is approved.
 */
export async function addPlannedSpending(input: PlannedSpendingInsert): Promise<PlannedSpending> {
  const values = plannedSpendingInsertSchema.parse(input);

  const { data, error } = await supabase.from('planned_spending').insert(values).select().single();

  if (error) throw error;
  return plannedSpendingSchema.parse(data);
}

/** Edit a planned item (القايد only — enforce_planned_update() rejects anyone else). */
export async function updatePlannedSpending(
  id: string,
  patch: Partial<PlannedSpendingInsert>,
): Promise<PlannedSpending> {
  const values = plannedSpendingInsertSchema.partial().parse(patch);

  const { data, error } = await supabase
    .from('planned_spending')
    .update(values)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return plannedSpendingSchema.parse(data);
}

/** Remove a planned item. RLS gates this to القايد. */
export async function deletePlannedSpending(id: string): Promise<void> {
  const { error } = await supabase.from('planned_spending').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Recurring bill definitions (إيجار، إنترنت), newest first. Any member may read;
 * only القايد writes. These are DEFINITIONS — the occurrences they produce are
 * planned_spending rows.
 */
export async function fetchRecurringSpending(): Promise<RecurringSpending[]> {
  const { data, error } = await supabase
    .from('recurring_spending')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;
  return recurringSpendingSchema.array().parse(data);
}

/** Create a recurring definition (القايد). `created_by` is the server-side default. */
export async function createRecurringSpending(
  input: RecurringSpendingInsert,
): Promise<RecurringSpending> {
  const values = recurringSpendingInsertSchema.parse(input);

  const { data, error } = await supabase
    .from('recurring_spending')
    .insert(values)
    .select()
    .single();

  if (error) throw error;
  return recurringSpendingSchema.parse(data);
}

/**
 * Edit a recurring definition (القايد). Note this does NOT retro-edit occurrences
 * already generated: a rent rise applies from the next one, and past months keep
 * what they were actually billed.
 */
export async function updateRecurringSpending(
  id: string,
  patch: RecurringSpendingUpdate,
): Promise<RecurringSpending> {
  const values = recurringSpendingUpdateSchema.parse(patch);

  const { data, error } = await supabase
    .from('recurring_spending')
    .update(values)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return recurringSpendingSchema.parse(data);
}

/**
 * Delete a recurring definition (القايد). Prefer `active: false` — deleting sets
 * `source_recurring_id` to NULL on the occurrences it already produced, which keeps
 * the history but also means a re-created definition would regenerate those dates
 * (the unique index has nothing left to conflict with).
 */
export async function deleteRecurringSpending(id: string): Promise<void> {
  const { error } = await supabase.from('recurring_spending').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Run the occurrence generator now («ولّدها الحين»). Normally pg_cron's job at 10:05
 * Bahrain, exposed here so a definition created today produces its occurrence
 * immediately instead of appearing tomorrow morning.
 *
 * Safe to call at will: the generator is windowed and idempotent, and returns how
 * many occurrences it ACTUALLY created (0 on a no-op re-run). The admin gate lives
 * inside the function, not in this call.
 */
export async function generatePlannedSpending(): Promise<number> {
  const { data, error } = await supabase.rpc('generate_planned_spending');

  if (error) throw error;
  return z.number().parse(data);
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
