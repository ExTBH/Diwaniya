/**
 * Arabic-Indic numerals, BHD currency, and dates for ar-BH.
 * Never render raw numbers in the UI — always go through here.
 */

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

/** Convert Western digits in a string/number to Arabic-Indic (٠١٢٣…). */
export function toArabicDigits(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)] ?? d);
}

/**
 * Convert Arabic-Indic digits (٠١٢٣…) back to Western 0-9. Use when a value typed
 * on an Arabic keyboard must be handed to an API expecting ASCII digits (e.g. the
 * OTP code). Non-digit characters pass through unchanged.
 */
export function toLatinDigits(input: string): string {
  return input.replace(/[٠-٩]/g, (d) =>
    String(ARABIC_DIGITS.indexOf(d as (typeof ARABIC_DIGITS)[number])),
  );
}

const bhdFormatter = new Intl.NumberFormat('ar-BH', {
  style: 'currency',
  currency: 'BHD',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

/** Format an amount as BHD with 3 decimals and Arabic-Indic numerals (٤٥٠٫٠٠٠ د.ب). */
export function formatBHD(amount: number): string {
  return bhdFormatter.format(amount);
}

const decimalFormatter = new Intl.NumberFormat('ar-BH', { maximumFractionDigits: 5 });

/**
 * A plain number in ar-BH: Arabic-Indic digits, ٬ thousands grouping and ٫ as the
 * decimal separator (٤٥٬٢٣٠ / ٠٫٠٢٩).
 *
 * Use this rather than `toArabicDigits` for anything numeric. toArabicDigits maps
 * DIGITS only, so a decimal keeps its ASCII '.' and a meter reading loses its
 * grouping — «٠.٠٢٩» in the middle of otherwise correct Arabic. toArabicDigits is
 * for strings that merely contain digits (a year, a count inside a sentence).
 */
export function formatNumber(value: number): string {
  return decimalFormatter.format(value);
}

const dateFormatter = new Intl.DateTimeFormat('ar-BH', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Format a date in ar-BH long form with Arabic-Indic numerals. */
export function formatDate(date: Date): string {
  return dateFormatter.format(date);
}

const monthYearFormatter = new Intl.DateTimeFormat('ar-BH', {
  month: 'long',
  year: 'numeric',
});

/**
 * Format a month as «سبتمبر ٢٠٢٦». The client mirror of `public.ar_month_year`,
 * which composes the same label inside notification bodies.
 */
export function formatMonthYear(date: Date): string {
  return monthYearFormatter.format(date);
}

const dayMonthFormatter = new Intl.DateTimeFormat('ar-BH', {
  day: 'numeric',
  month: 'long',
});

/**
 * Format a date as «٥ سبتمبر» — day and month, no year. The client mirror of
 * `public.ar_day_month`, which composes the same label inside notification bodies.
 * Used wherever a due date is shown next to something else (a planned item's
 * amount, a one-time chore's title) and the year would be noise.
 */
export function formatDayMonth(date: Date): string {
  return dayMonthFormatter.format(date);
}

/**
 * Parse a Postgres `date` (`YYYY-MM-DD`) as a LOCAL calendar day.
 *
 * `new Date('2026-09-05')` parses as UTC midnight, which in any negative-offset
 * timezone renders as the 4th — the classic off-by-one that makes a bill look a day
 * early. Splitting the parts and using the local Date constructor keeps a date
 * column meaning the day it says.
 */
export function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/** Today as a `YYYY-MM-DD` string in the LOCAL calendar — the inverse of parseDateOnly. */
export function todayDateOnly(now: Date = new Date()): string {
  const y = now.getFullYear().toString().padStart(4, '0');
  const m = (now.getMonth() + 1).toString().padStart(2, '0');
  const d = now.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const relativeFormatter = new Intl.RelativeTimeFormat('ar-BH', { numeric: 'auto' });

/**
 * Warm relative time for the past ("الحين", "قبل ٥ دقايق", "قبل ساعتين", "قبل ٣ أيام").
 * Falls back to the long date for anything older than a week. Uses Intl so the
 * dialect/duals come out right; digits are already Arabic-Indic from the formatter.
 */
export function formatRelativeTime(date: Date, now: Date = new Date()): string {
  const diffSec = Math.round((date.getTime() - now.getTime()) / 1000);
  const absSec = Math.abs(diffSec);

  if (absSec < 45) return 'الحين';
  if (absSec < 3600) return relativeFormatter.format(Math.round(diffSec / 60), 'minute');
  if (absSec < 86400) return relativeFormatter.format(Math.round(diffSec / 3600), 'hour');
  if (absSec < 604800) return relativeFormatter.format(Math.round(diffSec / 86400), 'day');
  return formatDate(date);
}

/** True when the given ISO/date falls on the same calendar day as `now` (local). */
export function isToday(date: Date, now: Date = new Date()): boolean {
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}
