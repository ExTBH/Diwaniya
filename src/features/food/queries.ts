import { supabase } from '~/lib/supabase/client';
import {
  foodPlaceInsertSchema,
  foodPlaceSchema,
  foodPlaceUpdateSchema,
  type FoodPlace,
  type FoodPlaceInsert,
  type FoodPlaceUpdate,
} from './schema';

/**
 * Food directory data access (دليل المطاعم). Every row that crosses the
 * boundary is parsed through Zod before entering app state — the client is
 * untrusted of its own network/cache too.
 *
 * Security note: the directory is ADMIN-CURATED. RLS allows any authenticated
 * member to SELECT, but only admins to INSERT/UPDATE/DELETE. The curation
 * mutations below send the writable column set; RLS rejects non-admin writes.
 */

/** All food places, alphabetical by name (RLS: any member may read). */
export async function fetchFoodPlaces(): Promise<FoodPlace[]> {
  const { data, error } = await supabase
    .from('food_places')
    .select('*')
    .order('name', { ascending: true });

  if (error) throw error;
  return foodPlaceSchema.array().parse(data);
}

/** A single food place, or null if not found. */
export async function fetchFoodPlace(id: string): Promise<FoodPlace | null> {
  const { data, error } = await supabase.from('food_places').select('*').eq('id', id).maybeSingle();

  if (error) throw error;
  return data ? foodPlaceSchema.parse(data) : null;
}

/** Admin: add a place to the directory. RLS gates this to admins only. */
export async function createFoodPlace(input: FoodPlaceInsert): Promise<FoodPlace> {
  const payload = foodPlaceInsertSchema.parse(input);

  const { data, error } = await supabase.from('food_places').insert(payload).select().single();

  if (error) throw error;
  return foodPlaceSchema.parse(data);
}

/** Admin: edit a place. RLS gates this to admins only. */
export async function updateFoodPlace(id: string, patch: FoodPlaceUpdate): Promise<FoodPlace> {
  const payload = foodPlaceUpdateSchema.parse(patch);

  const { data, error } = await supabase
    .from('food_places')
    .update(payload)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return foodPlaceSchema.parse(data);
}

/** Admin: remove a place from the directory. RLS gates this to admins only. */
export async function deleteFoodPlace(id: string): Promise<void> {
  const { error } = await supabase.from('food_places').delete().eq('id', id);

  if (error) throw error;
}
