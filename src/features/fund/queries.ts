import { supabase } from '~/lib/supabase/client';
import {
  diwaniyaSchema,
  diwaniyaUpdateSchema,
  fundMonthInsertSchema,
  fundMonthSchema,
  fundSummarySchema,
  type Diwaniya,
  type DiwaniyaUpdate,
  type FundMonth,
  type FundMonthInsert,
  type FundSummary,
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
 *
 * Exists so a screen can read the month's STORED `target` — the number the group
 * actually sees on the fund card — separately from the target a composition
 * IMPLIES. `set_major_rotation` keeps the two in step, except when القايد has
 * hand-set a custom target, which it refuses to clobber; the admin rotation section
 * compares them to surface exactly that case.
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
 * collected so far (sum of base + major extra over confirmed-paid payments),
 * how many members have paid, the total member count, and days left in the
 * month. Assembled from a few reads and parsed before returning.
 */
export async function fetchFundSummary(month: string): Promise<FundSummary> {
  const [monthRes, paidRes, membersRes] = await Promise.all([
    supabase.from('fund_months').select('target').eq('month', month).single(),
    supabase
      .from('payments')
      .select('base_amount, major_extra')
      .eq('month', month)
      .eq('status', 'paid'),
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
  ]);

  if (monthRes.error) throw monthRes.error;
  if (paidRes.error) throw paidRes.error;
  if (membersRes.error) throw membersRes.error;

  const paid = paidRes.data ?? [];
  const collected = paid.reduce((sum, p) => sum + p.base_amount + p.major_extra, 0);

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

/** Open a new fund month (admin-only via RLS). */
export async function createFundMonth(input: FundMonthInsert): Promise<FundMonth> {
  const payload = fundMonthInsertSchema.parse(input);

  const { data, error } = await supabase.from('fund_months').insert(payload).select().single();

  if (error) throw error;
  return fundMonthSchema.parse(data);
}

/**
 * Provision the month's payment rows: insert an 'unpaid' payment (base_amount =
 * diwaniya.base_split, major_extra = 0) for every member who doesn't already
 * have one for `month`. This is how القايد opens a new month's board. Idempotent
 * — re-running only fills gaps. Admin-only via RLS. Returns the count inserted.
 */
export async function provisionMonthPayments(month: string): Promise<number> {
  const diwaniya = await fetchDiwaniya();
  if (!diwaniya) {
    throw new Error('إعدادات الديوانية ما هي موجودة بعد — ما نقدر نفتح الشهر بدونها.');
  }

  const [profilesRes, existingRes] = await Promise.all([
    supabase.from('profiles').select('id'),
    supabase.from('payments').select('member_id').eq('month', month),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (existingRes.error) throw existingRes.error;

  const existing = new Set((existingRes.data ?? []).map((row) => row.member_id));
  const missing = (profilesRes.data ?? []).filter((p) => !existing.has(p.id));

  if (missing.length === 0) return 0;

  const rows = missing.map((p) => ({
    month,
    member_id: p.id,
    base_amount: diwaniya.base_split,
    major_extra: 0,
    status: 'unpaid' as const,
  }));

  const { error } = await supabase.from('payments').insert(rows);

  if (error) throw error;
  return rows.length;
}
