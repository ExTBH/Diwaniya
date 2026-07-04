import { z } from 'zod';

/**
 * Request lifecycle (طلب):
 *   open → approved (server promotion) | rejected (admin).
 * Members propose a purchase; once approvals reach the snapshotted threshold a
 * server trigger flips the row to 'approved' and creates planned_spending.
 * Clients can never set 'approved'; only an admin sets 'rejected'.
 */
export const requestStatusSchema = z.enum(['open', 'approved', 'rejected']);

export type RequestStatus = z.infer<typeof requestStatusSchema>;

/**
 * Runtime mirror of public.requests — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const requestSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  reason: z.string().nullable(),
  est_cost: z.number(),
  proposer_id: z.uuid(),
  status: requestStatusSchema,
  threshold: z.number().int(),
  planned_spending_id: z.uuid().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Request = z.infer<typeof requestSchema>;

/**
 * Client-writable columns for proposing a request. proposer_id (auth.uid()),
 * threshold (snapshotted from diwaniya.approval_threshold), status, the
 * planned_spending link, id and timestamps are all server-managed and omitted.
 */
export const requestInsertSchema = z.object({
  title: z.string().trim().min(1).max(120),
  reason: z.string().trim().max(500).nullable().optional(),
  est_cost: z.number().nonnegative(),
});

export type RequestInsert = z.infer<typeof requestInsertSchema>;

/**
 * Runtime mirror of public.request_approvals — one row per (request, member),
 * unique on that pair. Members insert/delete only their own; there is no update.
 */
export const requestApprovalSchema = z.object({
  id: z.uuid(),
  request_id: z.uuid(),
  member_id: z.uuid(),
  created_at: z.string(),
});

export type RequestApproval = z.infer<typeof requestApprovalSchema>;

/**
 * The proposer sub-shape embedded via requests_proposer_id_fkey
 * (requests.proposer_id → profiles.id). Only the columns the list/detail need.
 */
const requestProposerSchema = z.object({
  display_name: z.string(),
  avatar_url: z.string().nullable(),
});

/**
 * Joined view for the requests list/detail: a request row plus its proposer's
 * display fields, with derived `approvalCount` (rows in request_approvals for
 * this request), `myApproval` (whether the current user has approved) and
 * `approved` (status === 'approved'). The count/myApproval are computed in the
 * query from a separate request_approvals fetch — see queries.ts. They are
 * passed in alongside the row and validated here, then `approved` is derived in
 * the transform so the parsed object is the exact UI shape.
 */
export const requestWithMetaSchema = requestSchema
  .extend({
    proposer: requestProposerSchema,
    approvalCount: z.number().int().nonnegative(),
    myApproval: z.boolean(),
  })
  .transform((row) => ({
    ...row,
    approved: row.status === 'approved',
  }));

export type RequestWithMeta = z.infer<typeof requestWithMetaSchema>;
