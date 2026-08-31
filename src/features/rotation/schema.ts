import { z } from 'zod';

/**
 * Runtime mirror of public.major_rotation — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before they
 * enter app state; the client is untrusted of its own network/cache too.
 *
 * Each row is one member on the major-split (دوران الكبار) for a given month,
 * paying `extra_amount` on top of their base split. Writes are admin-only (RLS).
 * ANY member is eligible: the employed-only DB trigger
 * (`major_rotation_enforce_employed`) was dropped — القايد may hand-compose anyone,
 * and الموظفين are now only the RANDOM draw's pool.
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

/** numeric(10,3) upper bound on major_rotation.extra_amount / payments.major_extra. */
const MAX_EXTRA = 9_999_999.999;

/**
 * One entry in a hand-composed month (القايد picks the member, sets the amount).
 * `extra_amount` is snapped to 3 decimals — the exact precision of the
 * numeric(10,3) column — so what the admin sees is what Postgres stores, and a
 * stray 4th decimal from a keypad can't round underneath them server-side.
 *
 * Employment is NOT validated here, and no longer anywhere: any member may be on a
 * hand-composed month, so the sheet offers everyone and just tags who is a موظف.
 * The remaining server-side guards are admin-only writes (RLS + the RPC's
 * is_admin() gate), extra_amount >= 0, and one row per (month, member_id).
 */
export const rotationEntryInputSchema = z.object({
  member_id: z.uuid(),
  extra_amount: z
    .number()
    .nonnegative('المبلغ ما يصير سالب')
    .max(MAX_EXTRA)
    .transform((v) => Math.round(v * 1000) / 1000),
});

export type RotationEntryInput = z.infer<typeof rotationEntryInputSchema>;

/**
 * A whole month's composition — the payload of the `set_major_rotation` RPC. ANY
 * number of members at ANY per-member amount is legal (the configured
 * diwaniya.major_count / major_extra are only the defaults the UI pre-fills).
 * An empty array is legal too and means "clear this month's rotation".
 *
 * A member may appear only once; the DB's (month, member_id) unique constraint and
 * the function's own duplicate check enforce it too — this catches it before the
 * round trip so the admin gets an Arabic message instead of a constraint error.
 */
export const rotationCompositionInputSchema = z.object({
  month: z.string(),
  entries: rotationEntryInputSchema
    .array()
    .refine((entries) => new Set(entries.map((e) => e.member_id)).size === entries.length, {
      message: 'العضو ما يتكرر مرتين بنفس الشهر',
    }),
});

export type RotationCompositionInput = z.infer<typeof rotationCompositionInputSchema>;

/**
 * Runtime mirror of what `set_major_rotation` RETURNS — it hands back jsonb, which
 * supabase-js types as `Json`, so parsing it is the only way the app learns its
 * shape. Kept 1:1 with the `jsonb_build_object` at the end of the function.
 *
 * `written` is how many rotation rows the month now has.
 *
 * The other three are the month-target story. The function carries
 * `fund_months.target` with the composition, but ONLY when the stored target was
 * never hand-edited by القايد (see the migration header for the exact rule):
 *   * `target_synced` — did the target follow the composition this time?
 *   * `target` — the target the month actually has now (null when no month row);
 *   * `target_expected` — what the composition implies it should be.
 * `target_synced: false` with `target !== target_expected` is the "القايد's custom
 * target no longer matches the composition" case the UI has to surface rather than
 * silently overwrite.
 */
export const rotationApplyResultSchema = z.object({
  written: z.number().int().nonnegative(),
  target_synced: z.boolean(),
  target: z.number().nullable(),
  target_expected: z.number().nullable(),
});

export type RotationApplyResult = z.infer<typeof rotationApplyResultSchema>;
