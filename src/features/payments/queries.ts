import { fetchCurrentFundMonth } from '~/features/fund/queries';
import { supabase } from '~/lib/supabase/client';
import { memberPaymentSchema, paymentSchema, type MemberPayment, type Payment } from './schema';

/**
 * Payments feature data access (صندوق الشهر · القسط). Every row that crosses the
 * boundary is parsed through Zod before entering app state — the client is
 * untrusted of its own network/cache too.
 *
 * Security note: money state is ADMIN-AUTHORITATIVE. RLS decides which rows a
 * caller may touch and a BEFORE UPDATE trigger decides what they may change, so
 * member mutations only ever send `{ status }`; the server stamps claimed_at /
 * confirmed_* and rejects anything else.
 */

/**
 * Embed the member profile via the payments_member_id_fkey relationship
 * (payments.member_id → profiles.id), aliased as `member`.
 */
const MEMBER_EMBED =
  '*, member:profiles!payments_member_id_fkey(display_name, avatar_url, is_employed)';

/**
 * The full status board for a month, joined to member profiles. Ordered by
 * status then member name so the board groups unpaid/claimed/paid together.
 */
export async function fetchMonthPayments(month: string): Promise<MemberPayment[]> {
  const { data, error } = await supabase
    .from('payments')
    .select(MEMBER_EMBED)
    .eq('month', month)
    .order('status', { ascending: true })
    .order('display_name', { ascending: true, referencedTable: 'profiles' });

  if (error) throw error;
  return memberPaymentSchema.array().parse(data);
}

/**
 * The members marked كبار for a month, with their own قسط, newest-composed
 * first. Feeds the «الكبار هالشهر» card on Home and the كبير badges on the
 * members list / a member's page — which used to read `major_rotation`, a table
 * that no longer exists: the mark lives on the payment row now (see the
 * 20260903120000 migration).
 */
export async function fetchMonthMajors(month: string): Promise<MemberPayment[]> {
  const { data, error } = await supabase
    .from('payments')
    .select(MEMBER_EMBED)
    .eq('month', month)
    .eq('is_major', true)
    .order('amount', { ascending: false })
    .order('display_name', { ascending: true, referencedTable: 'profiles' });

  if (error) throw error;
  return memberPaymentSchema.array().parse(data);
}

/**
 * الكبار of the current OPEN month, or none while no month is open.
 *
 * What every «كبير هالشهر» badge (profile, members list, a member's page) keys
 * off — NOT the calendar month: after an early close the calendar month is not
 * the month anyone is paying, and the next one may already be open.
 */
export async function fetchOpenMonthMajors(): Promise<MemberPayment[]> {
  const month = await fetchCurrentFundMonth();
  return month ? fetchMonthMajors(month.month) : [];
}

/** The signed-in member's own payment row for the month, or null if none. */
export async function fetchMyPayment(month: string, memberId: string): Promise<Payment | null> {
  const { data, error } = await supabase
    .from('payments')
    .select('*')
    .eq('month', month)
    .eq('member_id', memberId)
    .maybeSingle();

  if (error) throw error;
  return data ? paymentSchema.parse(data) : null;
}

/**
 * Member action "دفعت": advance their own row to 'claimed'. The server trigger
 * stamps claimed_at and rejects any other change.
 */
export async function claimPayment(paymentId: string): Promise<Payment> {
  const { data, error } = await supabase
    .from('payments')
    .update({ status: 'claimed' })
    .eq('id', paymentId)
    .select()
    .single();

  if (error) throw error;
  return paymentSchema.parse(data);
}

/**
 * Member reverts their claim back to 'unpaid' (changed their mind before القايد
 * confirms). The server trigger clears claimed_at.
 */
export async function unclaimPayment(paymentId: string): Promise<Payment> {
  const { data, error } = await supabase
    .from('payments')
    .update({ status: 'unpaid' })
    .eq('id', paymentId)
    .select()
    .single();

  if (error) throw error;
  return paymentSchema.parse(data);
}

/**
 * Admin (القايد) confirms a payment as 'paid'. The server stamps
 * confirmed_by/confirmed_at; RLS gates this to admins only.
 */
export async function adminConfirmPayment(paymentId: string): Promise<Payment> {
  const { data, error } = await supabase
    .from('payments')
    .update({ status: 'paid' })
    .eq('id', paymentId)
    .select()
    .single();

  if (error) throw error;
  return paymentSchema.parse(data);
}

/**
 * Admin (القايد) reverts a payment to 'unpaid'. The server clears
 * confirmed_by/confirmed_at; RLS gates this to admins only.
 */
export async function adminSetUnpaid(paymentId: string): Promise<Payment> {
  const { data, error } = await supabase
    .from('payments')
    .update({ status: 'unpaid' })
    .eq('id', paymentId)
    .select()
    .single();

  if (error) throw error;
  return paymentSchema.parse(data);
}

/**
 * متأخرات — every payment row still unpaid or claimed on a CLOSED month, joined
 * to its member, oldest month first (then by name within a month).
 *
 * Closing a month early leaves its outstanding rows as debt, and the payment
 * trigger lets a member claim / القايد confirm them regardless of month status —
 * this is the read that surfaces them. The month's status is filtered through an
 * INNER embed of fund_months (payments.month → fund_months.month), so rows of an
 * open month are dropped server-side rather than filtered here. RLS decides whose
 * rows come back; the screen's own-rows filter for members is UX only.
 *
 * The `fund_months` embed exists only to filter on — the Zod parse strips it.
 */
export async function fetchArrears(): Promise<MemberPayment[]> {
  const { data, error } = await supabase
    .from('payments')
    .select(`${MEMBER_EMBED}, fund_months!inner(status)`)
    .in('status', ['unpaid', 'claimed'])
    .eq('fund_months.status', 'closed')
    .order('month', { ascending: true });

  if (error) throw error;
  // Within a month, by name. PostgREST can't order PARENT rows by an embedded
  // column (a referencedTable order only sorts the embed itself), so it's here.
  return memberPaymentSchema
    .array()
    .parse(data)
    .sort(
      (a, b) =>
        a.month.localeCompare(b.month) ||
        a.member.display_name.localeCompare(b.member.display_name, 'ar'),
    );
}
