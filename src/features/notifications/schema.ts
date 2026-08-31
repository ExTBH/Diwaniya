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
});

export type Notification = z.infer<typeof notificationSchema>;
