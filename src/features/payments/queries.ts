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
