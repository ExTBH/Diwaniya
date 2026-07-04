import { supabase } from '~/lib/supabase/client';
import { inviteMemberInputSchema, type InviteMemberInput } from './schema';

/**
 * Admin (القايد) feature data access. The admin section composes existing
 * feature queries (fund · rotation · members) for reads/writes; the one thing
 * that belongs only to admin is inviting members, which goes through the
 * service-role `invite-member` Edge Function (the only place a member can be
 * provisioned, since signup is disabled).
 *
 * RLS + the edge function's own JWT admin check are the real security boundary;
 * a non-admin session is rejected server-side regardless of what the UI shows.
 */

/**
 * Invite (provision) a new member via the `invite-member` Edge Function. The
 * function verifies the caller's admin claim from their JWT, creates the auth
 * user with the service role, optionally flags employment, and records the
 * invite. Throws a friendly Error on any non-ok response so the form can surface
 * it. Input is validated client-side before the call (defence-in-depth — the
 * function validates again server-side).
 */
export async function inviteMember(input: InviteMemberInput): Promise<{ userId: string }> {
  const body = inviteMemberInputSchema.parse(input);

  interface InviteResponse {
    ok: boolean;
    user_id?: string;
    error?: string;
  }

  const result: { data: unknown; error: unknown } = await supabase.functions.invoke(
    'invite-member',
    {
      body,
    },
  );
  if (result.error) throw result.error instanceof Error ? result.error : new Error('invite_failed');

  const res = result.data as InviteResponse | null;
  if (!res?.ok || !res.user_id) {
    throw new Error(res?.error ?? 'invite_failed');
  }

  return { userId: res.user_id };
}
