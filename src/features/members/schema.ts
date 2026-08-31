import { z } from 'zod';

/**
 * Runtime mirror of public.profiles — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const profileSchema = z.object({
  id: z.uuid(),
  display_name: z.string(),
  phone: z.string().nullable(),
  avatar_url: z.string().nullable(),
  is_employed: z.boolean(),
  has_entered: z.boolean(),
  // DISPLAY ONLY mirror of the JWT app_metadata claim (قايد badge). Server-managed
  // by auth triggers; authorization always reads the JWT via public.is_admin().
  is_admin: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Profile = z.infer<typeof profileSchema>;

/**
 * Client-writable columns only — mirrors the column-level UPDATE grant in the
 * migration. is_employed/id/timestamps are server-managed and omitted; admin is
 * a JWT claim, not a column.
 */
export const profileUpdateSchema = z
  .object({
    display_name: z.string().trim().min(1).max(60),
    phone: z.string().trim().max(20).nullable(),
    avatar_url: z.string().trim().url().nullable(),
  })
  .partial();

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
