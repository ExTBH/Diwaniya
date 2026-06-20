import { supabase } from '~/lib/supabase/client';
import { profileSchema, profileUpdateSchema, type Profile, type ProfileUpdate } from './schema';

/**
 * Members feature data access. Every row that crosses the boundary is parsed
 * through Zod before entering app state — the client is untrusted of its own
 * network/cache too. RLS is what actually enforces access; these queries assume
 * an authenticated session.
 */

/** All member profiles (RLS: any authenticated member may read). */
export async function fetchMembers(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('display_name', { ascending: true });

  if (error) throw error;
  return profileSchema.array().parse(data);
}

/** A single member profile, or null if not found / not visible. */
export async function fetchMember(id: string): Promise<Profile | null> {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();

  if (error) throw error;
  return data ? profileSchema.parse(data) : null;
}

/**
 * Update the signed-in member's own profile. Input is validated against the
 * client-writable column set; RLS + column GRANTs reject anything else server-side.
 */
export async function updateOwnProfile(id: string, patch: ProfileUpdate): Promise<Profile> {
  const input = profileUpdateSchema.parse(patch);

  const { data, error } = await supabase
    .from('profiles')
    .update(input)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return profileSchema.parse(data);
}
