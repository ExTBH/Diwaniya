/**
 * Zod mirrors for the Web Push boundary.
 *
 * `pushSubscriptionRowSchema` is the runtime twin of `public.push_subscriptions`
 * (kept 1:1 with the migration and `types.gen.ts`). `pushSubscriptionInputSchema`
 * is the write surface: exactly what the client may send to
 * `public.upsert_push_subscription` — no `id`, no `member_id` (the RPC derives the
 * owner from `auth.uid()`), no timestamps. Its bounds mirror the length checks
 * inside the RPC so a bad value is rejected before it leaves the device.
 */
import { z } from 'zod';

export const pushSubscriptionRowSchema = z.object({
  id: z.uuid(),
  member_id: z.uuid(),
  endpoint: z.string(),
  p256dh: z.string(),
  auth: z.string(),
  ua: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type PushSubscriptionRow = z.infer<typeof pushSubscriptionRowSchema>;

export const pushSubscriptionInputSchema = z.object({
  endpoint: z.string().min(1).max(2048),
  p256dh: z.string().min(1).max(255),
  auth: z.string().min(1).max(255),
  ua: z.string().max(512).nullable(),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;
