import { supabase } from '~/lib/supabase/client';
import {
  rotationApplyResultSchema,
  rotationCompositionInputSchema,
  rotationMemberSchema,
  type RotationApplyResult,
  type RotationCompositionInput,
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
