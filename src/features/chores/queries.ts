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

/**
 * Same embed with the chore INNER-joined, so `.eq('chores.frequency', 'once')`
 * filters the occurrence rows instead of merely nulling the embedded chore.
 */
const OVERDUE_ONCE_EMBED =
  '*, chores!inner(title), profiles!chore_occurrences_member_id_fkey(display_name, avatar_url)';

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
  // Spent one-offs are excluded: once a `once` chore has been expanded the generator
  // deactivates it, and a finished one-time task is not a chore DEFINITION any more
  // — it lives on as an occurrence and in fetchChoreOccurrences history. A
  // deactivated RECURRING chore still lists, as it always did.
  const { data: choreRows, error: choresError } = await supabase
    .from('chores')
    .select('*')
    .or('frequency.neq.once,active.is.true')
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
 * The open board: everything due today, PLUS any still-pending occurrence of a
 * ONE-TIME chore whose date has passed.
 *
 * The carry-over is deliberately limited to `frequency = 'once'`. The chores
 * generator is today-only with no catch-up — "yesterday's sweep doesn't pile up" —
 * and carrying every missed daily chore forward is exactly the pile-up that
 * decision rejects. But a one-off is a to-do: under a today-only query it would be
 * invisible before its day and gone after it, which are the two states a task
 * spends most of its life in.
 *
 * Two round trips merged here rather than one query: expressing "due today OR (past
 * AND pending AND the chore is a one-off)" needs an `or` across an embedded
 * resource, whose PostgREST syntax is unreadable for a ten-row table. The second
 * query uses an inner-joined embed so the frequency filter actually restricts rows.
 */
export async function fetchOpenOccurrences(): Promise<OccurrenceWithChore[]> {
  const today = todayLocal();

  const [todayResult, overdueResult] = await Promise.all([
    supabase
      .from('chore_occurrences')
      .select(OCCURRENCE_EMBED)
      .eq('due_date', today)
      .order('created_at', { ascending: true }),
    supabase
      .from('chore_occurrences')
      .select(OVERDUE_ONCE_EMBED)
      .eq('status', 'pending')
      .lt('due_date', today)
      .eq('chores.frequency', 'once')
      .order('due_date', { ascending: true }),
  ]);

  if (todayResult.error) throw todayResult.error;
  if (overdueResult.error) throw overdueResult.error;

  const overdue = ((overdueResult.data ?? []) as unknown as OccurrenceJoinRow[]).map(
    composeOccurrence,
  );
  const todays = ((todayResult.data ?? []) as unknown as OccurrenceJoinRow[]).map(
    composeOccurrence,
  );

  // Overdue first: a task that has already slipped is the one that needs doing.
  return [...overdue, ...todays];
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

  // 4) A one-off due TODAY has to appear today. Generation is otherwise a 10:00
  //    Bahrain cron job, and a task that shows up tomorrow is the same as a task
  //    that does not work. This is the same RPC as القايد's manual "run now" — the
  //    admin gate lives inside the function, and it is idempotent, so the worst
  //    case is a wasted round trip. Best-effort: the chore and its pool are already
  //    committed, so a failure here means "appears tomorrow", not "was not created".
  if (chore.frequency === 'once' && chore.due_on === todayLocal()) {
    const { error: generateError } = await supabase.rpc('generate_chore_occurrences');
    if (generateError) {
      console.warn('[chores] could not generate the one-time occurrence now', generateError);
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
