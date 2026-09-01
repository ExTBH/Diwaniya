import { z } from 'zod';

/**
 * How often a chore (مهمة) recurs. Weekly chores carry a weekday, monthly chores a
 * monthday, and a `once` chore carries a single `due_on` date instead — mirrored by
 * the DB CHECKs and `choreInsertSchema`.
 *
 * `once` is not really a frequency, and calling it one is the trick that lets a
 * one-off reuse the whole chore machinery: the pool, the assignment modes, the
 * done-toggle, the overdue nudge and the history all work unchanged.
 */
export const choreFrequencySchema = z.enum(['daily', 'weekly', 'monthly', 'once']);

export type ChoreFrequency = z.infer<typeof choreFrequencySchema>;

/**
 * Who takes a chore's turn: `rotation` (بالدور — a shuffled pool walked
 * round-robin so everyone gets a turn before repeats) or `fixed` (ثابتة — the
 * same preselected members every time).
 */
export const choreAssignmentModeSchema = z.enum(['rotation', 'fixed']);

export type ChoreAssignmentMode = z.infer<typeof choreAssignmentModeSchema>;

/**
 * Occurrence state: pending (باقي) or done (خلصتها). The toggle is reversible —
 * the DB trigger stamps/clears done_at server-side.
 */
export const choreOccurrenceStatusSchema = z.enum(['pending', 'done']);

export type ChoreOccurrenceStatus = z.infer<typeof choreOccurrenceStatusSchema>;

/**
 * Runtime mirror of public.chores — kept 1:1 with the migration and the
 * generated DB types (types.gen.ts). Parse Supabase rows through this before
 * they enter app state; the client is untrusted of its own network/cache too.
 */
export const choreSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  frequency: choreFrequencySchema,
  weekday: z.number().int().min(0).max(6).nullable(),
  monthday: z.number().int().min(1).max(31).nullable(),
  /** The single date a frequency=once chore falls on; null for every recurring one. */
  due_on: z.string().nullable(),
  assignment_mode: choreAssignmentModeSchema,
  assignees_per_occurrence: z.number().int().min(1),
  rotation_pointer: z.number().int().nonnegative(),
  active: z.boolean(),
  created_by: z.uuid(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type Chore = z.infer<typeof choreSchema>;

/**
 * Client-writable columns for creating a chore (admin-only via RLS).
 * id/created_by/rotation_pointer/timestamps are server-managed and omitted —
 * rotation_pointer in particular is NOT client-grantable; only the
 * security-definer generator moves it.
 */
const choreInsertBaseSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  frequency: choreFrequencySchema,
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  monthday: z.number().int().min(1).max(31).nullable().optional(),
  due_on: z.string().nullable().optional(),
  assignment_mode: choreAssignmentModeSchema,
  assignees_per_occurrence: z.number().int().min(1).optional(),
  active: z.boolean().optional(),
});

/**
 * Insert schema with the cross-field rules the DB CHECKs also enforce:
 * a weekly chore needs a weekday (0=Sunday … 6=Saturday, matching JS
 * Date.getDay()); a monthly chore needs a monthday (1–31; 29–31 clamp to the
 * last day of shorter months server-side).
 */
export const choreInsertSchema = choreInsertBaseSchema.superRefine((value, ctx) => {
  if (value.frequency === 'weekly' && (value.weekday === null || value.weekday === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['weekday'],
      message: 'A weekly chore needs a weekday (0–6).',
    });
  }
  if (value.frequency === 'monthly' && (value.monthday === null || value.monthday === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['monthday'],
      message: 'A monthly chore needs a monthday (1–31).',
    });
  }
  // Both halves, mirroring chores_once_needs_due_on / chores_recurring_has_no_due_on.
  // The second matters as much as the first: a stray date on a weekly chore would
  // quietly imply a schedule the generator ignores.
  if (value.frequency === 'once' && (value.due_on === null || value.due_on === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['due_on'],
      message: 'A one-time chore needs a date.',
    });
  }
  if (value.frequency !== 'once' && value.due_on != null) {
    ctx.addIssue({
      code: 'custom',
      path: ['due_on'],
      message: 'Only a one-time chore carries a date.',
    });
  }
});

export type ChoreInsert = z.infer<typeof choreInsertSchema>;

/**
 * Client-writable columns for editing a chore (admin-only via RLS). Same shape
 * as insert, all optional — the DB CHECKs still guard the weekday/monthday
 * pairing against the row's final state.
 */
export const choreUpdateSchema = choreInsertBaseSchema.partial();

export type ChoreUpdate = z.infer<typeof choreUpdateSchema>;

/**
 * Runtime mirror of public.chore_members — 1:1 with the migration / DB types.
 */
export const choreMemberSchema = z.object({
  id: z.uuid(),
  chore_id: z.uuid(),
  member_id: z.uuid(),
  rotation_order: z.number().int().nonnegative(),
  created_at: z.string(),
});

export type ChoreMember = z.infer<typeof choreMemberSchema>;

/**
 * Runtime mirror of public.chore_occurrences — 1:1 with the migration / DB
 * types. Rows are created only by the server-side generator; the client may
 * only toggle `status` on its own rows.
 */
export const choreOccurrenceSchema = z.object({
  id: z.uuid(),
  chore_id: z.uuid(),
  member_id: z.uuid(),
  due_date: z.string(),
  status: choreOccurrenceStatusSchema,
  done_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type ChoreOccurrence = z.infer<typeof choreOccurrenceSchema>;

/**
 * Minimal member display fields for a pool row (joined from profiles via
 * chore_members_member_id_fkey), keeping the rotation position so the UI can
 * show the queue in its true order.
 */
export const chorePoolMemberSchema = z.object({
  member_id: z.uuid(),
  display_name: z.string(),
  avatar_url: z.string().nullable(),
  rotation_order: z.number().int().nonnegative(),
});

export type ChorePoolMember = z.infer<typeof chorePoolMemberSchema>;

/**
 * Composed UI shape for the chores list: the chore row plus its member pool
 * (ordered by rotation_order) and, for rotation mode, the derived `nextUp` —
 * the member the pointer currently rests on (`pool[pointer % n]`). Computed in
 * queries.ts, validated here so the parsed object is exactly what screens
 * consume. `nextUp` is null for fixed-mode chores and empty pools.
 */
export const choreWithMembersSchema = choreSchema.extend({
  members: chorePoolMemberSchema.array(),
  nextUp: chorePoolMemberSchema.nullable(),
});

export type ChoreWithMembers = z.infer<typeof choreWithMembersSchema>;

/**
 * Composed UI shape for an occurrence feed row: the occurrence plus its
 * chore's title and the assignee's display profile (joined in queries.ts).
 */
export const occurrenceWithChoreSchema = choreOccurrenceSchema.extend({
  choreTitle: z.string(),
  assignee: z.object({
    member_id: z.uuid(),
    display_name: z.string(),
    avatar_url: z.string().nullable(),
  }),
});

export type OccurrenceWithChore = z.infer<typeof occurrenceWithChoreSchema>;
