import { z } from 'zod';
import { supabase } from '~/lib/supabase/client';
import {
  adminNotifyInputSchema,
  notificationSchema,
  type AdminNotifyInput,
  type Notification,
} from './schema';

/**
 * Notifications feature data access (التذكيرات). Every row that crosses the boundary
 * is parsed through Zod before entering app state — the client is untrusted of its
 * own network/cache too.
 *
 * Security note: RLS already scopes notifications to the signed-in member
 * (member_id = auth.uid()), so the `.eq('member_id', userId)` below is a UX filter,
 * not a security control. The `read` column carries a column-scoped UPDATE grant so a
 * member may flip their own rows to read without touching anything else.
 */

/** All of the member's notifications, newest first. */
export async function fetchNotifications(userId: string): Promise<Notification[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('member_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return notificationSchema.array().parse(data);
}

/** Count of the member's unread notifications (drives the bell dot + app badge). */
export async function fetchUnreadCount(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('member_id', userId)
    .eq('read', false);

  if (error) throw error;
  return count ?? 0;
}

/** Mark a single notification read (column-scoped grant allows the read flip). */
export async function markRead(id: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ read: true }).eq('id', id);
  if (error) throw error;
}

/** Mark every unread notification for the member as read ("علّم الكل مقروء"). */
export async function markAllRead(userId: string): Promise<void> {
  const { error } = await supabase
    .from('notifications')
    .update({ read: true })
    .eq('member_id', userId)
    .eq('read', false);
  if (error) throw error;
}

/** Delete one of the member's own notifications (dismiss affordance). */
export async function dismiss(id: string): Promise<void> {
  const { error } = await supabase.from('notifications').delete().eq('id', id);
  if (error) throw error;
}

/**
 * Delete every notification the member has ("امسح الكل"), offered once the list
 * is fully read. The `.eq('member_id', userId)` is the same UX filter as
 * everywhere else here — the delete policy (`member_id = auth.uid()`) is what
 * actually stops this from reaching anyone else's rows.
 */
export async function dismissAll(userId: string): Promise<void> {
  const { error } = await supabase.from('notifications').delete().eq('member_id', userId);
  if (error) throw error;
}

/**
 * القايد sends a manual notification. `memberIds` null (or empty) means everyone.
 *
 * Security: the RPC is `security definer` and gates on `is_admin()` INSIDE — the
 * EXECUTE grant only makes it reachable, so a non-admin calling this gets an
 * exception from Postgres, not a notification. Hiding the section in the UI is
 * cosmetic; the database is the boundary, as everywhere else in this app.
 *
 * Input is parsed here too: the DB caps title/body length and would reject an
 * over-long value with a raw Postgres error, so catching it client-side is about
 * giving the member a warm Arabic message rather than about safety.
 */
export async function sendAdminNotification(input: AdminNotifyInput): Promise<number> {
  const payload = adminNotifyInputSchema.parse(input);

  const { data, error } = await supabase.rpc('admin_notify', {
    p_title: payload.title,
    // Omitted, not null: both optional arguments carry SQL defaults, and leaving
    // p_member_ids out is how the function spells "everyone".
    p_body: payload.body ?? undefined,
    p_member_ids: payload.memberIds ?? undefined,
  });

  if (error) throw error;
  return z.number().parse(data);
}
