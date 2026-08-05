/**
 * Display helpers for chores (مهمة) — schedule + assignment labels that route
 * through Arabic-Indic numerals. Kept separate from queries so UI modules stay
 * side-effect-free and tree-shakeable.
 */
import { toArabicDigits } from '~/lib/format';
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
 * Human schedule label: "كل يوم" (daily), "كل الخميس" (weekly), or
 * "يوم ١٥ من كل شهر" (monthly, Arabic-Indic day number).
 */
export function choreScheduleLabel(
  chore: Pick<Chore, 'frequency' | 'weekday' | 'monthday'>,
): string {
  switch (chore.frequency) {
    case 'daily':
      return 'كل يوم';
    case 'weekly':
      return `كل ${WEEKDAY_NAMES[chore.weekday ?? 0] ?? ''}`;
    case 'monthly':
      return `يوم ${toArabicDigits(chore.monthday ?? 1)} من كل شهر`;
  }
}

/** Assignment-mode label: بالدور (rotation) or ثابتة (fixed). */
export function choreAssignmentLabel(chore: Pick<Chore, 'assignment_mode'>): string {
  return chore.assignment_mode === 'rotation' ? 'بالدور' : 'ثابتة';
}

/** Combined "<schedule> · <mode>" subtitle for a chore row. */
export function choreSubtitleLabel(
  chore: Pick<Chore, 'frequency' | 'weekday' | 'monthday' | 'assignment_mode'>,
): string {
  return `${choreScheduleLabel(chore)} · ${choreAssignmentLabel(chore)}`;
}

/** First grapheme of a display name, for an avatar fallback. */
export function nameInitial(name: string): string {
  return [...name][0] ?? '؟';
}
