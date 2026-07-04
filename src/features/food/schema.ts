import { z } from 'zod';

/**
 * Free-text category suggestions for the food directory (Arabic). The DB column
 * is free text — this is only a convenience list the create/edit UI may offer;
 * a curator can always type their own. Not an enum, not enforced.
 */
export const FOOD_CATEGORIES = ['مشاوي', 'كرك', 'برجر', 'مندي', 'بيتزا', 'غير ذلك'] as const;

/**
 * Runtime mirror of public.food_places — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const foodPlaceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  category: z.string().nullable(),
  area: z.string().nullable(),
  phone: z.string().nullable(),
  whatsapp: z.string().nullable(),
  maps_url: z.string().nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type FoodPlace = z.infer<typeof foodPlaceSchema>;

/**
 * Admin curation insert payload. DB-managed columns (id, timestamps) are
 * omitted. RLS gates INSERT to admins only; this schema is the runtime guard
 * for the curation form. `name` is required; everything else is optional/free.
 */
export const foodPlaceInsertSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(60).nullable().optional(),
  area: z.string().trim().max(120).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  whatsapp: z.string().trim().max(40).nullable().optional(),
  maps_url: z.string().trim().url().max(2000).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export type FoodPlaceInsert = z.infer<typeof foodPlaceInsertSchema>;

/**
 * Admin curation update payload — same writable columns as insert, all partial
 * (any subset may be patched). RLS gates UPDATE to admins only.
 */
export const foodPlaceUpdateSchema = foodPlaceInsertSchema.partial();

export type FoodPlaceUpdate = z.infer<typeof foodPlaceUpdateSchema>;
