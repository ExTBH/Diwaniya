import { z } from 'zod';

/**
 * Notification kinds (التذكيرات). Each maps to a domain event the group cares about.
 * Kept as a closed enum so the UI can pick a deterministic icon per type; an unknown
 * value coming off the wire falls back to 'generic' (see notificationSchema).
 */
export const notificationTypeSchema = z.enum([
  'payment_due',
  'vote_created',
  'vote_closing',
  'event_tomorrow',
  'request_approved',
  'rotation_drawn',
  'chore_assigned',
  'generic',
  // P0 batch (docs/notifications-plan.md rows 4, 6, 9, 10, 12, 16). Kept 1:1 with
  // the notifications_type_check CHECK constraint; TYPE_ICON in
  // routes/_app/notifications.tsx is a Record over this union, so adding a value
  // here without an icon is a compile error rather than a silent bell fallback.
  'instant_vote_created',
  'request_created',
  'request_rejected',
  'month_opened',
  'payment_confirmed',
  'event_created',
  // P1 (rows 13, 23). Rows 14 and 17 reuse 'payment_due' and 'event_tomorrow',
  // which existed from the first migration and were unused until the daily sweep.
  'payment_claim_pending',
  'chore_overdue',
  // P2 (rows 2, 5, 8, 15, 18, 19, 20, 21) — the matrix is complete at 24 types.
  'vote_closed',
  'instant_vote_result',
  'request_promoted',
  'month_closed',
  'event_updated',
  'spending_added',
  'member_joined',
  'admin_granted',
  // A rejected طلب put back to the group.
  'request_reopened',
  // Planned spending: coming due, and past its date. القايد-targeted — they are the
  // only member who can act on either (spending inserts are admin-locked).
  'planned_due',
  'planned_overdue',
  // The fund paid a member back for a صرف he covered out of pocket. To the payer only.
  'spending_repaid',
]);

export type NotificationType = z.infer<typeof notificationTypeSchema>;

/**
 * Runtime mirror of public.notifications — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before they
 * enter app state; the client is untrusted of its own network/cache too.
 *
 * `type` is stored as a free text column server-side, so an unrecognized value is
 * coalesced to 'generic' rather than rejected — a future server-side type must
 * never break the existing client.
 */
export const notificationSchema = z.object({
  id: z.uuid(),
  member_id: z.uuid(),
  type: z.string().transform((t) => notificationTypeSchema.catch('generic').parse(t)),
  title: z.string(),
  body: z.string().nullable(),
  url: z.string().nullable(),
  read: z.boolean(),
  created_at: z.string(),
  /**
   * The domain row this notification is about (vote / event / payment id), so the UI can
   * group or deduplicate by subject without parsing `url`. Untyped server-side on purpose —
   * it spans tables, so there is no FK. Null for notifications that aren't about one row.
   * Server-set only: there is no client column grant on it.
   */
  ref_id: z.uuid().nullable(),
  /**
   * Idempotency key for SCHEDULED notifications (e.g.
   * `vote_closing:<vote_id>:<member_id>:<tier_minutes>`), unique when not null. Repeated cron
   * sweeps insert with `on conflict (dedupe_key) do nothing`, so each (subject, member, tier)
   * fires at most once ever. Null for one-shot event-driven rows. Server-set only: there is no
   * client column grant on it, so it is read-only from the client's side.
   */
  dedupe_key: z.string().nullable(),
});

export type Notification = z.infer<typeof notificationSchema>;

/**
 * Input for the `admin_notify` RPC — القايد's manual notification.
 *
 * Kept 1:1 with the function's own validation (title required and <= 80 chars,
 * body optional and <= 300) so the member gets a warm Arabic message instead of
 * a raw Postgres exception. The DB re-checks all of it: this schema is UX, the
 * function is the boundary.
 *
 * `memberIds: null` means EVERY member — the same convention the RPC uses, so
 * "the whole diwaniya" needs no separate flag that could disagree with the list.
 */
export const adminNotifyInputSchema = z.object({
  title: z.string().trim().min(1, 'لازم عنوان').max(80, 'العنوان طويل'),
  body: z
    .string()
    .trim()
    .max(300, 'الرسالة طويلة')
    .transform((v) => (v === '' ? null : v))
    .nullable(),
  memberIds: z.array(z.uuid()).min(1).nullable(),
});

export type AdminNotifyInput = z.infer<typeof adminNotifyInputSchema>;
