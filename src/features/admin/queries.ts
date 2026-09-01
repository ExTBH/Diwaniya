import { supabase } from '~/lib/supabase/client';
import {
  inviteMemberInputSchema,
  removeMemberInputSchema,
  setMemberAdminInputSchema,
  setMemberAdminResponseSchema,
  type InviteMemberInput,
  type RemoveMemberInput,
  type SetMemberAdminResponse,
} from './schema';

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
export async function inviteMember(
  input: InviteMemberInput,
): Promise<{ userId: string; mailed: boolean }> {
  const body = inviteMemberInputSchema.parse(input);

  interface InviteResponse {
    ok: boolean;
    user_id?: string;
    /**
     * Whether the login-code email actually went out. The account, profile and
     * ledger are written BEFORE the mail attempt and are correct regardless, so
     * the function reports a mail failure instead of failing the invite — which
     * would otherwise tempt القايد into retrying and double-booking. Surfaced so
     * the UI can say "added, but the mail didn't go" rather than claiming
     * success the member never saw.
     */
    mailed?: boolean;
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

  return { userId: res.user_id, mailed: res.mailed !== false };
}

/**
 * Remove a member via the `remove-member` Edge Function (القايد only). The
 * function verifies the caller's admin claim, refuses self-removal, deletes the
 * auth user (the profile row cascades), and marks the invitation 'revoked'.
 * Throws an Error whose message is the function's error code so the UI can map
 * `member_has_activity` (member has authored rows and can't be hard-deleted)
 * to a distinct friendly message.
 */
export async function removeMember(input: RemoveMemberInput): Promise<void> {
  const body = removeMemberInputSchema.parse(input);

  interface RemoveResponse {
    ok: boolean;
    error?: string;
  }

  const result: { data: unknown; error: unknown } = await supabase.functions.invoke(
    'remove-member',
    { body },
  );

  // supabase-js surfaces non-2xx as FunctionsHttpError with the Response
  // attached — pull the body's error code out so the UI can branch on it.
  if (result.error) {
    const ctx = (result.error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const res = (await ctx.json().catch(() => null)) as RemoveResponse | null;
      if (res?.error) throw new Error(res.error);
    }
    throw result.error instanceof Error ? result.error : new Error('remove_failed');
  }

  const res = result.data as RemoveResponse | null;
  if (!res?.ok) {
    throw new Error(res?.error ?? 'remove_failed');
  }
}

/**
 * Grant or revoke قايد (admin) on a member via the `set-admin` Edge Function.
 * The function verifies the caller's admin claim from their JWT, refuses
 * self-change (`cannot_change_self`), and updates auth app_metadata with the
 * service role; a DB trigger mirrors it into profiles.is_admin (display) right
 * away, but the TARGET's own JWT only refreshes on their next token refresh or
 * re-login (`takes_effect: 'on_next_token_refresh'`). Throws an Error whose
 * message is the function's error code so the UI can branch on it.
 */
export async function setMemberAdmin(
  memberId: string,
  isAdmin: boolean,
): Promise<SetMemberAdminResponse> {
  const body = setMemberAdminInputSchema.parse({ member_id: memberId, is_admin: isAdmin });

  const result: { data: unknown; error: unknown } = await supabase.functions.invoke('set-admin', {
    body,
  });

  // supabase-js surfaces non-2xx as FunctionsHttpError with the Response
  // attached — pull the body's error code out so the UI can branch on it.
  if (result.error) {
    const ctx = (result.error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const res = (await ctx.json().catch(() => null)) as { error?: string } | null;
      if (res?.error) throw new Error(res.error);
    }
    throw result.error instanceof Error ? result.error : new Error('set_admin_failed');
  }

  return setMemberAdminResponseSchema.parse(result.data);
}
