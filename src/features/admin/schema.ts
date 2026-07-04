import { z } from 'zod';

/**
 * Input for the `invite-member` Edge Function call. Mirrors the function's
 * accepted body shape. Validated client-side before invoking (the function
 * validates again server-side — this is defence-in-depth, not the boundary).
 */
export const inviteMemberInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  display_name: z.string().trim().max(60).optional(),
  is_employed: z.boolean().optional(),
  is_admin: z.boolean().optional(),
});

export type InviteMemberInput = z.infer<typeof inviteMemberInputSchema>;
