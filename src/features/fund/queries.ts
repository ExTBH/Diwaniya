import { z } from 'zod';
import { supabase } from '~/lib/supabase/client';
import {
  closeMonthResultSchema,
  diwaniyaSchema,
  diwaniyaUpdateSchema,
  fundMonthSchema,
  fundSummarySchema,
  monthCompositionInputSchema,
  monthCompositionResultSchema,
  pastPaymentInputSchema,
  pastPaymentResultSchema,
  type CloseMonthResult,
  type Diwaniya,
  type DiwaniyaUpdate,
  type FundMonth,
  type FundSummary,
  type MonthCompositionInput,
  type MonthCompositionResult,
  type PastPaymentInput,
  type PastPaymentResult,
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
 * The latest CLOSED fund month, or null if no month has ever been closed.
 *
 * Read by القايد's month card to work out which month comes NEXT when nothing is
 * open: after an early close the next month is the one after this, not whatever
 * the calendar says — so a group that closed September on the 20th opens October
 * on the 20th, instead of being pointed back at the September it just closed.
 */
export async function fetchLatestClosedFundMonth(): Promise<FundMonth | null> {
  const { data, error } = await supabase
    .from('fund_months')
    .select('*')
    .eq('status', 'closed')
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

/**
 * Close a month — early or on time. The ONE call that moves a month from open to
 * closed: it stamps `closed_at`, and the status trigger tells everyone
 * «سكّرنا الشهر». Closing is what lets القايد open the next month
 * (`setMonthComposition` refuses a new month while another is still open, and
 * never further ahead than next calendar month).
 *
 * Admin-only (the RPC raises otherwise). It raises too if the month was never
 * opened or is already closed — the row is locked first, so a double tap closes
 * once and the second call errors instead of notifying twice.
 *
 * `unpaid`/`claimed` in the result are the rows left outstanding. They stay
 * collectable — closing is not forgiving — and the caller should say so.
 */
export async function closeMonth(month: string): Promise<CloseMonthResult> {
  const p_month = z.string().min(1).parse(month);

  const { data, error } = await supabase.rpc('close_month', { p_month });

  if (error) throw error;

  // jsonb comes back as `Json`; Zod is what gives it a shape.
  return closeMonthResultSchema.parse(data);
}

/**
 * Back-fill one member's قسط for a month before this one (`add_past_payment`).
 * The month is created closed if it never existed; the row is never كبير and
 * nothing notifies. Admin-only (the RPC raises otherwise).
 */
export async function addPastPayment(input: PastPaymentInput): Promise<PastPaymentResult> {
  const { month, member_id, amount, paid } = pastPaymentInputSchema.parse(input);

  const { data, error } = await supabase.rpc('add_past_payment', {
    p_month: month,
    p_member_id: member_id,
    p_amount: amount,
    p_paid: paid,
  });

  if (error) throw error;
  return pastPaymentResultSchema.parse(data);
}

/** The `message` of a thrown PostgREST/JS error, or '' when there isn't one. */
function errorText(error: unknown): string {
  return error !== null && typeof error === 'object' && 'message' in error
    ? String(error.message)
    : '';
}

/**
 * `close_month` refused because the month is ALREADY closed — somebody closed it
 * from another phone while this sheet sat open. Not a failure to retry: the
 * caller should move on to the next month, not keep a dead sheet up.
 */
export function isMonthAlreadyClosedError(error: unknown): boolean {
  return errorText(error).includes('already closed');
}

/**
 * The friendly, Bahraini line for a failed month write (`close_month` or
 * `set_month_composition`).
 *
 * The RPCs raise in English on purpose — they are read in logs and by whoever
 * debugs them — so the words القايد sees are chosen HERE, by matching the one
 * clause of each message that says what went wrong. Anything unrecognised
 * (the network, a lost session) falls back to the house «ما زبطت». Keep these in
 * step with the `raise exception` lines in the close_month_early migration.
 */
export function monthErrorMessage(error: unknown): string {
  const message = errorText(error);

  if (message.includes('Another month is still open')) {
    return 'فيه شهر ثاني لسا مفتوح — سكّره أول وبعدين افتح الجديد.';
  }
  if (message.includes('next month at the most')) {
    return 'ما تقدر تفتح أبعد من الشهر الجاي — اصبر لين يدخل الشهر.';
  }
  if (message.includes('behind the last closed')) {
    return 'هالشهر قبل آخر شهر سكّرناه — الشهور تمشي لقدّام بس، افتح اللي بعده.';
  }
  if (message.includes('already closed')) {
    return 'الشهر متسكّر من قبل — حدّث الصفحة.';
  }
  if (message.includes('never opened')) {
    return 'هالشهر ما انفتح أصلاً، فما فيه شي نسكّره.';
  }
  if (message.includes('That month is closed')) {
    return 'الشهر متسكّر — ما تقدر تعدّل أقساطه.';
  }
  if (message.includes('Only القايد')) {
    return 'هذي بس للقايد.';
  }
  if (message.includes('already has a قسط') || message.includes('payments_month_member_unique')) {
    return 'هالعضو عليه قسط لهالشهر من قبل.';
  }
  if (message.includes('nothing comes after it')) {
    return 'هالشهر ما انفتح ولا بعده شي — افتحه من «افتح شهر» عشان تحط أقساط الكل.';
  }
  if (message.includes('Guests (ضيف)')) {
    return 'هالعضو ضيف — ما عليه قسط.';
  }
  if (message.includes('A past قسط needs')) {
    return 'اختار الشهر والعضو، والمبلغ لازم يكون أكثر من صفر.';
  }
  if (message.includes('Only months before the open one')) {
    return 'بس الشهور اللي قبل الشهر المفتوح — المفتوح من «عدّل أقساط الشهر».';
  }
  if (message.includes('Only months before this one')) {
    return 'بس الشهور اللي طافت — الشهر الحالي من «عدّل أقساط الشهر».';
  }
  if (message.includes('ضيف has no قسط')) {
    return 'واحد من اللي بالقائمة صار ضيف — سكّر الورقة وافتحها من جديد.';
  }
  return 'ما زبطت، حاول مرة ثانية.';
}
