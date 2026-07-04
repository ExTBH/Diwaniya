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
  base_amount: z.number(),
  major_extra: z.number(),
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
 * display fields, with a derived `isMajor` flag (this member is in the
 * major-split rotation this month, i.e. major_extra > 0).
 *
 * The Supabase embed nests the profile under the `member` alias — see the
 * `.select(...)` string in queries.ts. `isMajor` is computed in the transform,
 * not stored, so the parsed object is the exact UI shape.
 */
export const memberPaymentSchema = paymentSchema
  .extend({
    member: paymentMemberSchema,
  })
  .transform((row) => ({
    ...row,
    isMajor: row.major_extra > 0,
  }));

export type MemberPayment = z.infer<typeof memberPaymentSchema>;
