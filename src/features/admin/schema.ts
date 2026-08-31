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
