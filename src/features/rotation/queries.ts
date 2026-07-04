import { supabase } from '~/lib/supabase/client';
import { rotationMemberSchema, type RotationMember } from './schema';

/**
 * Major-split rotation (دوران الكبار) data access. Every row that crosses the
 * boundary is parsed through Zod before entering app state — the client is
 * untrusted of its own network/cache too. RLS is what actually enforces access:
 * all members may read the draw; only القايد (admin) may write it.
 *
 * `createResource`-ready: each function is a plain async fetcher you can hand a
 * reactive source key (e.g. the selected month) to.
 */

/** PostgREST embed string: the rotation row plus the drawn member's profile. */
const ROTATION_SELECT = '*, profiles(display_name, avatar_url)' as const;

/**
 * The members drawn for `month`, joined to their profile for display.
 * RLS: any authenticated member may read. Returns [] for a month with no draw yet.
 */
export async function fetchMonthRotation(month: string): Promise<RotationMember[]> {
  const { data, error } = await supabase
    .from('major_rotation')
    .select(ROTATION_SELECT)
    .eq('month', month)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return rotationMemberSchema.array().parse(data);
}

/**
 * Run (or re-run) the major-split draw for `month`. Admin-only action — القايد
 * draws `diwaniya.major_count` random employed members, each paying
 * `diwaniya.major_extra` on top of the base split.
 *
 * INTEGRITY MODEL — the randomness happens CLIENT-SIDE here, which is acceptable
 * only because the real guards are server-side: RLS restricts every write below
 * to admins, and a BEFORE INSERT/UPDATE trigger (enforce_major_employed) rejects
 * any non-employed member_id no matter what the client sends. A non-admin cannot
 * reach these writes at all. A future hardening could move the draw into an Edge
 * Function so the randomness itself is server-authoritative; for now this is the
 * locked decision — an admin-triggered client draw.
 *
 * TRANSACTIONALITY — the steps below are separate PostgREST calls and are NOT
 * wrapped in a single DB transaction. That is acceptable for an admin-only action
 * in a 10-person app; if a step throws, the caller surfaces the error and the
 * admin re-runs the draw (it is idempotent: existing rows for the month are
 * deleted before re-inserting). Any failure aborts the remaining steps.
 */
export async function runDraw(month: string): Promise<RotationMember[]> {
  // 1) Read the group config (singleton): how many to draw + how much each pays.
  const { data: config, error: configError } = await supabase
    .from('diwaniya')
    .select('major_count, major_extra')
    .eq('singleton', true)
    .single();

  if (configError) throw configError;
  const majorCount = config.major_count;
  const majorExtra = config.major_extra;

  // 2) Eligible pool: employed members only (the DB trigger also enforces this).
  const { data: employed, error: employedError } = await supabase
    .from('profiles')
    .select('id')
    .eq('is_employed', true);

  if (employedError) throw employedError;

  // 3) Shuffle the pool and take the first `majorCount` (client-side randomness —
  //    see the integrity note above). Fisher–Yates on a copy; never mutate input.
  const pool = employed.map((p) => p.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = pool[i] as string;
    const b = pool[j] as string;
    pool[i] = b;
    pool[j] = a;
  }
  const drawn = pool.slice(0, majorCount);

  // 4a) Clear any existing draw for the month (redraw is destructive + idempotent).
  const { error: deleteError } = await supabase.from('major_rotation').delete().eq('month', month);

  if (deleteError) throw deleteError;

  // 4b) Insert the drawn members at the configured extra amount.
  if (drawn.length > 0) {
    const { error: insertError } = await supabase
      .from('major_rotation')
      .insert(drawn.map((memberId) => ({ month, member_id: memberId, extra_amount: majorExtra })));

    if (insertError) throw insertError;
  }

  // 5) Keep the payments board in sync with the draw. Drawn members owe the extra
  //    this month; everyone else owes 0. These are admin updates — the payments
  //    enforce-update trigger permits an admin to change major_extra.
  const drawnSet = new Set(drawn);

  // 5a) Reset every NON-drawn member's major_extra to 0 for this month.
  const resetQuery = supabase.from('payments').update({ major_extra: 0 }).eq('month', month);
  const { error: resetError } =
    drawn.length > 0
      ? await resetQuery.not('member_id', 'in', `(${drawn.join(',')})`)
      : await resetQuery;

  if (resetError) throw resetError;

  // 5b) Set the drawn members' major_extra to the configured amount.
  if (drawnSet.size > 0) {
    const { error: setError } = await supabase
      .from('payments')
      .update({ major_extra: majorExtra })
      .eq('month', month)
      .in('member_id', [...drawnSet]);

    if (setError) throw setError;
  }

  // 6) Return the fresh, profile-joined draw for display.
  return fetchMonthRotation(month);
}
