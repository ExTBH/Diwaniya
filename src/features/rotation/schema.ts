import { z } from 'zod';

/**
 * Runtime mirror of public.major_rotation — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before they
 * enter app state; the client is untrusted of its own network/cache too.
 *
 * Each row is one employed member drawn for the major-split (دوران الكبار) in a
 * given month, paying `extra_amount` on top of their base split. Writes are
 * admin-only (RLS); employed-only eligibility is enforced by a DB trigger.
 */
export const majorRotationSchema = z.object({
  id: z.uuid(),
  month: z.string(),
  member_id: z.uuid(),
  extra_amount: z.number(),
  created_at: z.string(),
});

export type MajorRotation = z.infer<typeof majorRotationSchema>;

/**
 * A rotation row joined to the drawn member's profile, for the "الكبار هالشهر"
 * display. Mirrors the PostgREST embed `*, profiles(display_name, avatar_url)`
 * resolved via the major_rotation_member_id_fkey relationship — the nested
 * `profiles` object is the related row, not an array (member_id is a single FK).
 */
export const rotationMemberSchema = majorRotationSchema.extend({
  profiles: z
    .object({
      display_name: z.string(),
      avatar_url: z.string().nullable(),
    })
    .nullable(),
});

export type RotationMember = z.infer<typeof rotationMemberSchema>;
