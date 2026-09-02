/**
 * Display helpers for chores (مهمة) — schedule + assignment labels that route
 * through Arabic-Indic numerals. Kept separate from queries so UI modules stay
 * side-effect-free and tree-shakeable.
 */
import { formatDayMonth, parseDateOnly, toArabicDigits } from '~/lib/format';
import type { Chore } from '../schema';

/** Arabic weekday names indexed by JS Date.getDay() (0=Sunday … 6=Saturday). */
export const WEEKDAY_NAMES = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
] as const;

/**
 * Human schedule label: "كل يوم" (daily), "كل الخميس" (weekly), "يوم ١٥ من كل شهر"
 * (monthly), or "مرة وحدة · ٥ سبتمبر" (once).
 *
 * The switch has no `default` on purpose: it is a total function over
 * ChoreFrequency, so adding a frequency to the schema breaks the build here rather
 * than silently rendering an empty label. That is exactly how `once` was caught.
 */
export function choreScheduleLabel(
  chore: Pick<Chore, 'frequency' | 'weekday' | 'monthday' | 'due_on'>,
): string {
  switch (chore.frequency) {
    case 'daily':
      return 'كل يوم';
    case 'weekly':
      return `كل ${WEEKDAY_NAMES[chore.weekday ?? 0] ?? ''}`;
    case 'monthly':
      return `يوم ${toArabicDigits(chore.monthday ?? 1)} من كل شهر`;
    case 'once':
      return chore.due_on
        ? `مرة وحدة · ${formatDayMonth(parseDateOnly(chore.due_on))}`
        : 'مرة وحدة';
  }
}

/** Assignment-mode label: بالدور (rotation) or ثابتة (fixed). */
export function choreAssignmentLabel(chore: Pick<Chore, 'assignment_mode'>): string {
  return chore.assignment_mode === 'rotation' ? 'بالدور' : 'ثابتة';
}

/** Combined "<schedule> · <mode>" subtitle for a chore row. */
export function choreSubtitleLabel(
  chore: Pick<Chore, 'frequency' | 'weekday' | 'monthday' | 'due_on' | 'assignment_mode'>,
): string {
  return `${choreScheduleLabel(chore)} · ${choreAssignmentLabel(chore)}`;
}

/**
 * Re-exported from lib/format, which is now its only implementation — this was a
 * byte-identical copy of the one in the sibling feature.
 */
export { nameInitial } from '~/lib/format';
