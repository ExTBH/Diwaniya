import { supabase } from '~/lib/supabase/client';
import {
  profileSchema,
  profileUpdateSchema,
  setGuestResultSchema,
  type Profile,
  type ProfileUpdate,
  type SetGuestResult,
} from './schema';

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

/**
 * Members who were invited but have never opened the app (`has_entered = false`).
 *
 * This is the "pending invite" list — there is no separate entity for it. An
 * invite provisions a real profile immediately, so a member who has not entered
 * IS the pending invite, and revoking one is `removeMember` on that profile.
 * (`public.invitations` is a ledger keyed by email with no link to the profile,
 * so it cannot drive a revoke button; it records what happened, not who.)
 */
export async function fetchPendingInvites(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('has_entered', false)
    .order('created_at', { ascending: false });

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

/**
 * Update another member's editable profile fields (القايد only). RLS's
 * `profiles_update_admin` policy is the real guard — it lets an admin write
 * display_name/phone/avatar_url/avatar_path on any profile, but NOT is_employed
 * (that goes through the `set_member_employed` RPC). Returns the updated row.
 */
export async function adminUpdateMember(
  id: string,
  patch: {
    display_name?: string;
    phone?: string | null;
    avatar_url?: string | null;
    avatar_path?: string | null;
  },
): Promise<Profile> {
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

/**
 * Flip a member's employment flag (موظف). Admin-only: the `set_member_employed`
 * RPC is SECURITY DEFINER and raises for non-admins server-side — RLS/the function
 * is the real guard, this is just the client call. Returns the updated profiles row.
 */
export async function setMemberEmployed(memberId: string, employed: boolean): Promise<Profile> {
  const { data, error } = await supabase.rpc('set_member_employed', {
    target: memberId,
    employed,
  });

  if (error) throw error;
  return profileSchema.parse(data);
}

/**
 * Mark a member ضيف — somebody who does not pay — or take the mark off (القايد
 * only). `profiles.is_guest` is not client-writable by design; the admin-gated
 * `set_member_guest` RPC is the write path, and it raises for non-admins.
 *
 * Turning the mark ON is not only a profile write: it also takes that member's
 * UNPAID قسط off every month that is still open and re-derives those months'
 * targets from their rows, so the board can't keep asking a ضيف for money. A
 * قسط already claimed or confirmed is kept and reported back in `kept_paid` —
 * the caller has to say so, because that is the one case where the board
 * disagrees with the mark.
 */
export async function setMemberGuest(memberId: string, guest: boolean): Promise<SetGuestResult> {
  const { data, error } = await supabase.rpc('set_member_guest', {
    p_member: memberId,
    p_guest: guest,
  });

  if (error) throw error;
  return setGuestResultSchema.parse(data);
}
