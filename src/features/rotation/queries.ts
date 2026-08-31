import { supabase } from '~/lib/supabase/client';
import { profileSchema, type Profile } from '~/features/members/schema';
import {
  rotationApplyResultSchema,
  rotationCompositionInputSchema,
  rotationMemberSchema,
  type RotationApplyResult,
  type RotationCompositionInput,
  type RotationEntryInput,
  type RotationMember,
} from './schema';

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
 * The members on `month`'s rotation, joined to their profile for display.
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
 * The RANDOM draw's pool: الموظفين. Deliberately NOT the composition pool.
 *
 * Any member may be on a hand-composed month — the employed-only DB trigger
 * (`major_rotation_enforce_employed`) is gone, and the compose sheet offers every
 * member (it reads `fetchMembers`). The random draw, per the design system, still
 * prefers الموظفين, so it keeps this narrower pool. Nothing server-side enforces
 * the distinction anymore: it is a property of the draw, not an eligibility rule.
 */
export async function fetchDrawPool(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('is_employed', true)
    .order('display_name', { ascending: true });

  if (error) throw error;
  return profileSchema.array().parse(data);
}

/** What one composition write settled: the persisted rows + the month-target story. */
export interface RotationApplied {
  rotation: RotationMember[];
  result: RotationApplyResult;
}

/**
 * Replace `month`'s major-split composition with `entries` — ANY number of members
 * (employed or not) at ANY per-member amount — sync every payment row to match, and
 * carry the month's stored target along.
 *
 * THE INVARIANT this exists to protect: `payments.major_extra` must equal the
 * member's OWN `major_rotation.extra_amount` for every listed member, and 0 for
 * every member not listed; and `fund_months.target` must equal
 * `base_split × member_target + sum(extra_amount)`. Get any of that wrong and the
 * group's dues or its goal are wrong for real money. It used to be four independent
 * PostgREST calls that could half-fail (and the target simply never moved); it is
 * now one `set_major_rotation` RPC = one Postgres transaction, so a partial apply is
 * not representable. See the migration header for the security note (SECURITY
 * INVOKER — a transaction wrapper, not an RLS bypass).
 *
 * THE ONE CASE THE TARGET DOES NOT FOLLOW: if القايد has hand-set a custom target,
 * the function refuses to clobber it and reports `target_synced: false` plus the
 * `target_expected` it would have written. Callers must SURFACE that, never retry
 * past it — see ComposeRotationSheet's toast and RotationAdminSection's mismatch
 * line.
 *
 * An empty `entries` array is valid and clears the month (everyone back to 0).
 */
export async function applyRotation(input: RotationCompositionInput): Promise<RotationApplied> {
  const { month, entries } = rotationCompositionInputSchema.parse(input);

  const { data, error } = await supabase.rpc('set_major_rotation', {
    p_month: month,
    p_entries: entries,
  });

  if (error) throw error;

  // The RPC returns jsonb — typed only as `Json`, so Zod is what gives it a shape.
  const result = rotationApplyResultSchema.parse(data);

  return { rotation: await fetchMonthRotation(month), result };
}

/**
 * Run (or re-run) the RANDOM major-split draw for `month` — the fast path القايد
 * uses most months. Admin-only: draws `diwaniya.major_count` random employed
 * members, each paying the configured `diwaniya.major_extra`.
 *
 * THE POOL STAYS الموظفين. Hand-composition opened up to every member, but the
 * draw did not: the design system specifies "any member may be included; the random
 * draw still prefers الموظفين". Since the DB trigger that used to enforce that is
 * gone, `fetchDrawPool()` below is now the ONLY thing keeping the draw employed-only
 * — do not widen it to `fetchMembers`.
 *
 * The count and the amount here are the CONFIGURED DEFAULTS, not a hard rule —
 * `applyRotation` accepts any number of members at any per-member amount, and the
 * compose sheet uses it directly for a hand-picked month.
 *
 * INTEGRITY MODEL — the randomness happens CLIENT-SIDE here, which is acceptable
 * only because the guards that matter are server-side: the RPC below refuses
 * non-admins and RLS restricts every write it performs. (Employment is no longer
 * among those guards — see above.) A future hardening could move the randomness
 * into an Edge Function so it is server-authoritative; for now this is the locked
 * decision — an admin-triggered client draw. The WRITE, however, is fully
 * transactional: this shares the single atomic `applyRotation` path with the manual
 * composition, so the two can never drift in how they keep payments and the month
 * target in sync.
 */
export async function runDraw(month: string): Promise<RotationApplied> {
  // 1) Read the group config (singleton): how many to draw + how much each pays.
  const { data: config, error: configError } = await supabase
    .from('diwaniya')
    .select('major_count, major_extra')
    .eq('singleton', true)
    .single();

  if (configError) throw configError;

  // 2) The draw's pool: employed members only — client-side now, see above.
  const employed = await fetchDrawPool();

  // 3) Shuffle the pool and take the first `major_count` (client-side randomness —
  //    see the integrity note above). Fisher–Yates on a copy; never mutate input.
  const pool = employed.map((p) => p.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = pool[i] as string;
    const b = pool[j] as string;
    pool[i] = b;
    pool[j] = a;
  }

  const entries: RotationEntryInput[] = pool
    .slice(0, config.major_count)
    .map((memberId) => ({ member_id: memberId, extra_amount: config.major_extra }));

  // 4) One atomic apply: rotation rows + the payments.major_extra sync.
  return applyRotation({ month, entries });
}
