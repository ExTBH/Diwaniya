import { z } from 'zod';

/**
 * Payment status lifecycle (القسط):
 *   unpaid → claimed (member taps "دفعت") → paid (القايد confirms).
 * Money state is admin-authoritative; a member may only self-claim.
 */
export const paymentStatusSchema = z.enum(['unpaid', 'claimed', 'paid']);

export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

/**
 * Runtime mirror of public.payments — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const paymentSchema = z.object({
  id: z.uuid(),
  month: z.string(),
  member_id: z.uuid(),
  /**
   * The WHOLE قسط this member owes for this month — there is no base/surcharge
   * split any more. القايد types every member's own amount when he composes the
   * month (see fund/queries → setMonthComposition).
   */
  amount: z.number(),
  /**
   * This member is one of الكبار this month. A MARK, not money: `amount` already
   * carries what they owe. Composed monthly, so there is no lasting flag.
   */
  is_major: z.boolean(),
  status: paymentStatusSchema,
  claimed_at: z.string().nullable(),
  confirmed_by: z.uuid().nullable(),
  confirmed_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Payment = z.infer<typeof paymentSchema>;

/**
 * The member sub-shape embedded via the payments_member_id_fkey relationship
 * (payments.member_id → profiles.id). Only the columns the status board needs.
 */
const paymentMemberSchema = z.object({
  display_name: z.string(),
  avatar_url: z.string().nullable(),
  is_employed: z.boolean(),
});

/**
 * Joined view for the month's status board: a payment row plus its member's
 * display fields. The Supabase embed nests the profile under the `member`
 * alias — see the `.select(...)` string in queries.ts.
 *
 * `isMajor` used to be derived here (major_extra > 0); the mark is a real column
 * now, so the row IS the UI shape and there is nothing to transform.
 */
export const memberPaymentSchema = paymentSchema.extend({
  member: paymentMemberSchema,
});

export type MemberPayment = z.infer<typeof memberPaymentSchema>;
