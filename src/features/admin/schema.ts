import { z } from 'zod';

/**
 * Input for the `invite-member` Edge Function call. Mirrors the function's
 * accepted body shape. Validated client-side before invoking (the function
 * validates again server-side — this is defence-in-depth, not the boundary).
 */
export const inviteMemberInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  // Required: an invited member must never appear in the roster nameless. The
  // handle_new_user trigger falls back to the email local part as a DB backstop,
  // but the invite flow always collects a real name.
  display_name: z.string().trim().min(1).max(60),
  is_employed: z.boolean().optional(),
  is_admin: z.boolean().optional(),
});

export type InviteMemberInput = z.infer<typeof inviteMemberInputSchema>;

/**
 * Input for the `remove-member` Edge Function call. The function re-validates
 * server-side and enforces the real guards (admin JWT, no self-removal).
 */
export const removeMemberInputSchema = z.object({
  user_id: z.uuid(),
});

export type RemoveMemberInput = z.infer<typeof removeMemberInputSchema>;

/**
 * Input for the `set-admin` Edge Function call (promote/demote قايد). The
 * function re-validates server-side and enforces the real guards (admin JWT,
 * no self-change).
 */
export const setMemberAdminInputSchema = z.object({
  member_id: z.uuid(),
  is_admin: z.boolean(),
});

export type SetMemberAdminInput = z.infer<typeof setMemberAdminInputSchema>;

/**
 * `set-admin` success response. `takes_effect` reminds the UI that the TARGET's
 * own JWT only picks up the new claim on their next token refresh (~1h) or
 * re-login; the profiles.is_admin display column is synced immediately.
 */
export const setMemberAdminResponseSchema = z.object({
  ok: z.literal(true),
  member_id: z.uuid(),
  is_admin: z.boolean(),
  takes_effect: z.literal('on_next_token_refresh'),
});

export type SetMemberAdminResponse = z.infer<typeof setMemberAdminResponseSchema>;
