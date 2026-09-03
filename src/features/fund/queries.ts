import { supabase } from '~/lib/supabase/client';
import {
  diwaniyaSchema,
  diwaniyaUpdateSchema,
  fundMonthSchema,
  fundSummarySchema,
  monthCompositionInputSchema,
  monthCompositionResultSchema,
  type Diwaniya,
  type DiwaniyaUpdate,
  type FundMonth,
  type FundSummary,
  type MonthCompositionInput,
  type MonthCompositionResult,
} from './schema';

/**
 * Fund feature data access (صندوق الشهر · الأقساط). Every row that crosses the
 * boundary is parsed through Zod before entering app state — the client is
 * untrusted of its own network/cache too. RLS is what actually enforces access:
 * all members may read; only القايد (public.is_admin()) may write the config,
 * months and payment rows. Mutations here assume an admin session and will be
 * rejected server-side otherwise.
 */

/**
 * The single group config row (diwaniya is a singleton), or null when the row
 * doesn't exist yet. A migration bootstraps the singleton, so null is a
 * shouldn't-happen state — but the app must degrade to an empty state rather
 * than crash on it (production once launched with an empty table).
 */
export async function fetchDiwaniya(): Promise<Diwaniya | null> {
  const { data, error } = await supabase.from('diwaniya').select('*').limit(1).maybeSingle();

  if (error) throw error;
  return data ? diwaniyaSchema.parse(data) : null;
}

/** The latest open fund month, or null if none is currently open. */
export async function fetchCurrentFundMonth(): Promise<FundMonth | null> {
  const { data, error } = await supabase
    .from('fund_months')
    .select('*')
    .eq('status', 'open')
    .order('month', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data ? fundMonthSchema.parse(data) : null;
}

/**
 * One month's row by its `month` key, or null when that month was never opened.
 * Its `target` is the sum of that month's أقساط, kept in step by
 * `set_month_composition` (the only writer) — so unlike before, it cannot
 * disagree with the rows behind it.
 */
export async function fetchFundMonth(month: string): Promise<FundMonth | null> {
  const { data, error } = await supabase
    .from('fund_months')
    .select('*')
    .eq('month', month)
    .maybeSingle();

  if (error) throw error;
  return data ? fundMonthSchema.parse(data) : null;
}

/**
 * Whole-number of days from "today" to the end of `month` (inclusive of the
 * last day). Pure date math on the month's first day; clamped at 0 once the
 * month has fully elapsed. The app's notion of "now" is whatever new Date() is.
 */
function daysLeftInMonth(month: string): number {
  const start = new Date(`${month}T00:00:00`);
  // First day of the following month, then step back one day → month's last day.
  const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0);
  const now = new Date();
  const msPerDay = 24 * 60 * 60 * 1000;
  const endOfLastDay = new Date(
    lastDay.getFullYear(),
    lastDay.getMonth(),
    lastDay.getDate(),
    23,
    59,
    59,
    999,
  );
  const diff = Math.ceil((endOfLastDay.getTime() - now.getTime()) / msPerDay);
  return diff > 0 ? diff : 0;
}

/**
 * Derived fund summary for a given month: target (from fund_months), amount
 * collected so far (the sum of what confirmed-paid members owed), how many
 * members have paid, the total member count, and days left in the month.
 * Assembled from a few reads and parsed before returning.
 */
export async function fetchFundSummary(month: string): Promise<FundSummary> {
  const [monthRes, paidRes, membersRes] = await Promise.all([
    supabase.from('fund_months').select('target').eq('month', month).single(),
    supabase.from('payments').select('amount').eq('month', month).eq('status', 'paid'),
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
  ]);

  if (monthRes.error) throw monthRes.error;
  if (paidRes.error) throw paidRes.error;
  if (membersRes.error) throw membersRes.error;

  const paid = paidRes.data ?? [];
  const collected = paid.reduce((sum, p) => sum + p.amount, 0);

  return fundSummarySchema.parse({
    month,
    target: monthRes.data.target,
    collected,
    paidCount: paid.length,
    memberCount: membersRes.count ?? 0,
    daysLeft: daysLeftInMonth(month),
  });
}

/**
 * Update the singleton diwaniya config (admin-only via RLS). Input is validated
 * against the client-writable column set; anything else is rejected server-side.
 */
export async function updateDiwaniya(patch: DiwaniyaUpdate): Promise<Diwaniya> {
  const input = diwaniyaUpdateSchema.parse(patch);

  const { data, error } = await supabase
    .from('diwaniya')
    .update(input)
    .eq('singleton', true)
    .select()
    .single();

  if (error) throw error;
  return diwaniyaSchema.parse(data);
}

/**
 * Compose a month — the ONE call that opens a month and the ONE call that edits
 * it. Each entry is a member with THEIR OWN قسط and their كبير mark; the RPC
 * upserts a payment row per entry, drops the unpaid rows of members left out,
 * and sets `fund_months.target` to the sum of the month's rows. One Postgres
 * transaction, so a half-composed month is not representable.
 *
 * THE INVARIANT this protects: `fund_months.target` must equal the sum of the
 * month's `payments.amount`, and each member must owe exactly what القايد typed.
 * Nothing is derived from `diwaniya.base_split` any more — that is only what the
 * sheet pre-fills a row with, which is why opening a month no longer has a
 * "defaults now, decide later" phase at all.
 *
 * Admin-only (the RPC raises otherwise, and RLS would refuse the writes anyway).
 * `kept_paid > 0` in the result means القايد left out a member whose row was
 * already claimed/paid: that row was KEPT (deleting it would delete money the
 * group has collected) and the caller must say so rather than pretend otherwise.
 */
export async function setMonthComposition(
  input: MonthCompositionInput,
): Promise<MonthCompositionResult> {
  const { month, entries } = monthCompositionInputSchema.parse(input);

  const { data, error } = await supabase.rpc('set_month_composition', {
    p_month: month,
    p_entries: entries,
  });

  if (error) throw error;

  // The RPC returns jsonb — typed only as `Json`, so Zod is what gives it a shape.
  return monthCompositionResultSchema.parse(data);
}
