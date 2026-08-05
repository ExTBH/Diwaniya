import { supabase } from '~/lib/supabase/client';
import {
  choreInsertSchema,
  choreOccurrenceSchema,
  choreSchema,
  choreUpdateSchema,
  choreWithMembersSchema,
  occurrenceWithChoreSchema,
  type Chore,
  type ChoreInsert,
  type ChoreOccurrence,
  type ChoreOccurrenceStatus,
  type ChorePoolMember,
  type ChoreUpdate,
  type ChoreWithMembers,
  type OccurrenceWithChore,
} from './schema';

/**
 * Chores feature data access (مهمة). Every row that crosses the boundary is
 * parsed through Zod before entering app state — the client is untrusted of its
 * own network/cache too. RLS is the real access boundary:
 *   - chores:            SELECT all members · INSERT/UPDATE/DELETE admin-only.
 *                        rotation_pointer is not client-grantable at all.
 *   - chore_members:     SELECT all members · INSERT/DELETE admin-only (re-pool =
 *                        delete + insert; there is no UPDATE path).
 *   - chore_occurrences: SELECT all members · NO client insert (the server-side
 *                        generator owns creation) · UPDATE own-status-only,
 *                        enforced by a column-scoped grant + trigger.
 */

/**
 * Pool rows joined to the member profile via chore_members_member_id_fkey
 * (chore_members.member_id → profiles.id). Pulled across the chores in scope
 * and grouped per chore in JS to build the pool + nextUp roll-up.
 */
const POOL_EMBED =
  'chore_id, member_id, rotation_order, profiles!chore_members_member_id_fkey(display_name, avatar_url)';

/** Shape of one joined pool row returned by the POOL_EMBED select. */
interface PoolJoinRow {
  chore_id: string;
  member_id: string;
  rotation_order: number;
  profiles: { display_name: string; avatar_url: string | null } | null;
}

/**
 * Occurrence rows joined to their chore title + the assignee's profile.
 * `chores(title)` rides the chore_occurrences_chore_id_fkey relationship.
 */
const OCCURRENCE_EMBED =
  '*, chores(title), profiles!chore_occurrences_member_id_fkey(display_name, avatar_url)';

/** Shape of one joined occurrence row returned by the OCCURRENCE_EMBED select. */
interface OccurrenceJoinRow {
  chore_id: string;
  member_id: string;
  chores: { title: string } | null;
  profiles: { display_name: string; avatar_url: string | null } | null;
  [key: string]: unknown;
}

/**
 * Today as a `YYYY-MM-DD` string (local). The app is single-timezone (Bahrain),
 * so local `new Date()` math matches the generator's Asia/Bahrain date.
 */
function todayLocal(): string {
  const now = new Date();
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Flatten one joined occurrence row and parse it to the UI shape. */
function composeOccurrence(row: OccurrenceJoinRow): OccurrenceWithChore {
  const { chores, profiles, ...occurrence } = row;
  return occurrenceWithChoreSchema.parse({
    ...occurrence,
    choreTitle: chores?.title ?? '',
    assignee: {
      member_id: row.member_id,
      display_name: profiles?.display_name ?? '؟',
      avatar_url: profiles?.avatar_url ?? null,
    },
  });
}

/**
 * All chores with their member pool (ordered by rotation_order) and the derived
 * `nextUp` for rotation mode: the pool member the pointer currently rests on
 * (`pool[pointer % n]` — exactly how the server-side generator indexes it).
 * Chores and their pools are fetched separately and joined in JS to keep one
 * row per chore. Ordered newest chore first.
 */
export async function fetchChores(): Promise<ChoreWithMembers[]> {
  const { data: choreRows, error: choresError } = await supabase
    .from('chores')
    .select('*')
    .order('created_at', { ascending: false });

  if (choresError) throw choresError;
  const chores = choreSchema.array().parse(choreRows);
  if (chores.length === 0) return [];

  const { data: poolRows, error: poolError } = await supabase
    .from('chore_members')
    .select(POOL_EMBED)
    .in(
      'chore_id',
      chores.map((c) => c.id),
    )
    .order('rotation_order', { ascending: true });

  if (poolError) throw poolError;

  const byChore = new Map<string, ChorePoolMember[]>();
  for (const row of (poolRows ?? []) as PoolJoinRow[]) {
    let pool = byChore.get(row.chore_id);
    if (!pool) {
      pool = [];
      byChore.set(row.chore_id, pool);
    }
    pool.push({
      member_id: row.member_id,
      display_name: row.profiles?.display_name ?? '؟',
      avatar_url: row.profiles?.avatar_url ?? null,
      rotation_order: row.rotation_order,
    });
  }

  return chores.map((chore) => {
    const members = byChore.get(chore.id) ?? [];
    const nextUp =
      chore.assignment_mode === 'rotation' && members.length > 0
        ? (members[chore.rotation_pointer % members.length] ?? null)
        : null;
    return choreWithMembersSchema.parse({ ...chore, members, nextUp });
  });
}

/**
 * Today's occurrences (all members — the whole board sees who has a turn),
 * joined to the chore title + assignee profile. `due_date` is today's local
 * (Bahrain) date, matching what the server-side generator stamped this morning.
 */
export async function fetchTodayOccurrences(): Promise<OccurrenceWithChore[]> {
  const { data, error } = await supabase
    .from('chore_occurrences')
    .select(OCCURRENCE_EMBED)
    .eq('due_date', todayLocal())
    .order('created_at', { ascending: true });

  if (error) throw error;
  return ((data ?? []) as unknown as OccurrenceJoinRow[]).map(composeOccurrence);
}

/**
 * A chore's occurrence history, newest first, capped at `limit` rows. Joined to
 * the chore title + each assignee's profile for display.
 */
export async function fetchChoreOccurrences(
  choreId: string,
  limit = 30,
): Promise<OccurrenceWithChore[]> {
  const { data, error } = await supabase
    .from('chore_occurrences')
    .select(OCCURRENCE_EMBED)
    .eq('chore_id', choreId)
    .order('due_date', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return ((data ?? []) as unknown as OccurrenceJoinRow[]).map(composeOccurrence);
}

/**
 * Create a chore + its member pool. Admin-only action — RLS gates both inserts,
 * and `created_by` is stamped server-side from auth.uid().
 *
 * INTEGRITY MODEL — for rotation mode, the pool order IS the rotation order, so
 * the fairness randomness happens CLIENT-SIDE here. That is acceptable only
 * because the real guards are server-side: RLS restricts these writes to
 * admins, the generator walks the stored order with a server-held pointer the
 * client can never touch (rotation_pointer has no client grant), and the UNIQUE
 * constraints keep the pool consistent. Fixed mode keeps the caller's order
 * (it is stored but never matters).
 *
 * TRANSACTIONALITY — the chore insert and the pool insert are separate
 * PostgREST calls and are NOT wrapped in a single DB transaction. That is
 * acceptable for an admin-only action in a 10-person app; if the pool insert
 * fails we best-effort delete the just-created chore so no memberless chore is
 * left behind, and the admin simply retries.
 */
export async function createChore(input: ChoreInsert, poolMemberIds: string[]): Promise<Chore> {
  const payload = choreInsertSchema.parse(input);

  // 1) Order the pool. Rotation: Fisher–Yates shuffle on a copy (never mutate
  //    the input) so the turn order is fair from day one — see the integrity
  //    note above. Fixed: keep the given order; it is stored but unused.
  const pool = [...poolMemberIds];
  if (payload.assignment_mode === 'rotation') {
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const a = pool[i] as string;
      const b = pool[j] as string;
      pool[i] = b;
      pool[j] = a;
    }
  }

  // 2) Insert the chore definition.
  const { data, error } = await supabase.from('chores').insert(payload).select().single();

  if (error) throw error;
  const chore = choreSchema.parse(data);

  // 3) Insert the pool rows at their (possibly shuffled) rotation order.
  if (pool.length > 0) {
    const { error: poolError } = await supabase.from('chore_members').insert(
      pool.map((memberId, index) => ({
        chore_id: chore.id,
        member_id: memberId,
        rotation_order: index,
      })),
    );

    if (poolError) {
      // Best-effort cleanup: drop the memberless chore so a retry starts clean.
      // If this delete also fails we still surface the original pool error.
      await supabase.from('chores').delete().eq('id', chore.id);
      throw poolError;
    }
  }

  return chore;
}

/**
 * Edit a chore's definition (admin-only via RLS). Input is validated against
 * the client-writable column set; the server rejects anything else — including
 * any attempt to touch rotation_pointer.
 */
export async function updateChore(id: string, patch: ChoreUpdate): Promise<Chore> {
  const input = choreUpdateSchema.parse(patch);

  const { data, error } = await supabase
    .from('chores')
    .update(input)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return choreSchema.parse(data);
}

/** Delete a chore (admin-only via RLS). Pool + occurrences cascade in the DB. */
export async function deleteChore(id: string): Promise<void> {
  const { error } = await supabase.from('chores').delete().eq('id', id);

  if (error) throw error;
}

/**
 * Pause / resume a chore (admin-only via RLS). Inactive chores are skipped by
 * the generator but stay visible for history.
 */
export async function setChoreActive(id: string, active: boolean): Promise<Chore> {
  return updateChore(id, { active });
}

/**
 * Toggle an occurrence's status (خلصتها ↔ باقي). Only `status` is sent — it is
 * the only column the client is granted; done_at is stamped/cleared by the DB
 * trigger, and RLS restricts the row to the assignee (or القايد).
 */
export async function markOccurrence(
  id: string,
  status: ChoreOccurrenceStatus,
): Promise<ChoreOccurrence> {
  const { data, error } = await supabase
    .from('chore_occurrences')
    .update({ status })
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return choreOccurrenceSchema.parse(data);
}
