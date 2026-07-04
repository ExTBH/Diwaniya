import { supabase } from '~/lib/supabase/client';
import { notificationSchema, type Notification } from './schema';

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
