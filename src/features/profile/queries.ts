import { z } from 'zod';
import { supabase } from '~/lib/supabase/client';

/**
 * Profile feature data access — the signed-in member's own roll-up stats for
 * the profile screen. Every aggregate crosses the trust boundary, so each shape
 * is parsed through Zod before it enters app state (the client is untrusted of
 * its own network/cache too). RLS is what actually enforces access: a member may
 * only read their own payment rows / RSVPs; these queries assume a session.
 *
 * `createResource`-ready: a single async fetcher you hand the reactive user id.
 */

/** The roll-up the profile hero stat cards display. */
const myStatsSchema = z.object({
  /** How many months this member has fully paid (status = 'paid'). */
  paidMonths: z.number().int().nonnegative(),
  /** Total BHD this member has actually paid (base + major, paid months only). */
  totalPaid: z.number().nonnegative(),
  /** How many upcoming/past events this member RSVP'd "going" to. */
  eventsAttending: z.number().int().nonnegative(),
});

export type MyStats = z.infer<typeof myStatsSchema>;

/** Just the amount columns we sum for the "total paid" tile. */
const paidRowSchema = z.object({
  base_amount: z.number(),
  major_extra: z.number(),
});

/**
 * Fetch the signed-in member's profile roll-up. Three independent reads (paid
 * payments, their amounts, going RSVPs) run in parallel; counts use PostgREST's
 * `head + count: 'exact'` so no rows are shipped just to be tallied.
 *
 * `member_id = userId` is a UX/efficiency filter only — RLS already scopes these
 * tables to the requesting member, so a caller cannot read another member's rows.
 */
export async function fetchMyStats(userId: string): Promise<MyStats> {
  const [paidCountRes, paidRowsRes, goingCountRes] = await Promise.all([
    // (a) عدد المدفوعات — count of fully-paid months.
    supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('member_id', userId)
      .eq('status', 'paid'),
    // (b) total paid — sum base + major over the paid months.
    supabase
      .from('payments')
      .select('base_amount, major_extra')
      .eq('member_id', userId)
      .eq('status', 'paid'),
    // (c) عدد المناسبات — count of "going" RSVPs.
    supabase
      .from('event_rsvps')
      .select('id', { count: 'exact', head: true })
      .eq('member_id', userId)
      .eq('status', 'going'),
  ]);

  if (paidCountRes.error) throw paidCountRes.error;
  if (paidRowsRes.error) throw paidRowsRes.error;
  if (goingCountRes.error) throw goingCountRes.error;

  const paidRows = paidRowSchema.array().parse(paidRowsRes.data ?? []);
  const totalPaid = paidRows.reduce((sum, r) => sum + r.base_amount + r.major_extra, 0);

  return myStatsSchema.parse({
    paidMonths: paidCountRes.count ?? 0,
    totalPaid,
    eventsAttending: goingCountRes.count ?? 0,
  });
}
