/**
 * Display formatting for ar-BH: Arabic-Indic numerals, BHD currency, dates and
 * relative time. Never render raw numbers in the UI — always go through here.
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

const signedBhdFormatter = new Intl.NumberFormat('ar-BH', {
  style: 'currency',
  currency: 'BHD',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
  signDisplay: 'exceptZero',
});

/**
 * A signed BHD amount — «+٥٠٫٠٠٠ د.ب» / «-١٢٫٥٠٠ د.ب» — for a line that moved
 * money in or out (the fund history). Intl places the sign for the locale, so it
 * lands correctly in RTL instead of being glued on by hand.
 */
export function formatSignedBHD(amount: number): string {
  return signedBhdFormatter.format(amount);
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

const bahrainDayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bahrain',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Today as a `YYYY-MM-DD` string in BAHRAIN — the group's calendar, whatever the
 * device's timezone says. This is the day the server calls
 * `(now() at time zone 'Asia/Bahrain')::date` (e.g. the latest day a
 * fund_adjustments.happened_on may be), so a form's `max` and the DB agree.
 */
export function todayInBahrain(now: Date = new Date()): string {
  const parts = bahrainDayFormatter.formatToParts(now);
  const part = (type: 'year' | 'month' | 'day'): string =>
    parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

const relativeFormatter = new Intl.RelativeTimeFormat('ar-BH', { numeric: 'auto' });

/**
 * `Intl.RelativeTimeFormat` IS the date library here, and it is worth saying why
 * rather than reaching for date-fns or dayjs.
 *
 * Relative time in Arabic is not "number + unit". The unit inflects three ways —
 * «دقيقة» (one), «دقيقتين» (the dual, a whole grammatical number English lacks),
 * «٣ دقايق» (plural) — and CLDR knows all of it, per locale, including that ±1 day
 * is «غدًا»/«أمس» rather than "in 1 day". It also emits Arabic-Indic digits under
 * ar-BH for free, which is a house rule (lib/format exists precisely so no screen
 * renders a raw number). A JS date library would hand us an MSA string with Western
 * digits and no dual, and cost bundle weight on a mobile PWA to do it worse.
 *
 * What it does NOT get right for us is dialect: CLDR is Modern Standard Arabic, so
 * the plurals come out «دقائق/أيام/ساعات» where the majlis says «دقايق/أيام/ساعات».
 * `toBahraini` fixes the handful that differ, so both functions below speak the same
 * Bahraini the design system's voice section asks for.
 */
/**
 * MSA → Bahraini for the plural form CLDR spells differently. Only «دقائق» differs
 * in practice: «ساعات» and «أيام» are the same in both, and the singular and dual
 * («دقيقة»، «دقيقتين») are already what the majlis says.
 */
function toBahraini(text: string): string {
  return text.replace(/دقائق/g, 'دقايق');
}

/**
 * Warm relative time for the past ("الحين", "قبل ٥ دقايق", "قبل ساعتين", "قبل ٣ أيام").
 * Falls back to the long date for anything older than a week. Uses Intl so the
 * dialect/duals come out right; digits are already Arabic-Indic from the formatter.
 */
export function formatRelativeTime(date: Date, now: Date = new Date()): string {
  const diffSec = Math.round((date.getTime() - now.getTime()) / 1000);
  const absSec = Math.abs(diffSec);

  if (absSec < 45) return 'الحين';
  if (absSec < 3600)
    return toBahraini(relativeFormatter.format(Math.round(diffSec / 60), 'minute'));
  if (absSec < 86400) return relativeFormatter.format(Math.round(diffSec / 3600), 'hour');
  if (absSec < 604800) return relativeFormatter.format(Math.round(diffSec / 86400), 'day');
  return formatDate(date);
}

/**
 * How long until a deadline, at the granularity a human would actually say it:
 * «خلال ١٠ دقائق», «خلال دقيقة واحدة», «خلال ساعتين», «غدًا», «خلال ٣ أيام».
 *
 * The unit is chosen by how far away the moment is, which is the whole point. A
 * deadline ten minutes out must not be described in days — the previous
 * hand-rolled version did `Math.ceil(diff / MS_PER_DAY)`, so anything under 24
 * hours rounded up to «باقي ١ يوم» and a vote closing in ten minutes looked like it
 * had a day left. Rounding a duration to a coarser unit than the duration itself is
 * always wrong in the same direction: it makes things look less urgent than they are.
 *
 * Past deadlines come back in the past tense from the same formatter («قبل ٣ أيام»),
 * so a caller that wants to say «انتهى» should compare the dates itself — see
 * `isPast`. Beyond a week this falls back to the absolute date, where "in 23 days"
 * stops being more useful than the day itself.
 */
export function formatTimeUntil(date: Date, now: Date = new Date()): string {
  const diffSec = Math.round((date.getTime() - now.getTime()) / 1000);
  const absSec = Math.abs(diffSec);

  // Under a minute there is no useful number to give — «خلال ٣٤ ثانية» reads as
  // false precision on a deadline nobody is watching to the second.
  if (absSec < 60) return diffSec >= 0 ? 'باقي ثواني' : 'انتهى الوقت';
  if (absSec < 3600)
    return toBahraini(relativeFormatter.format(Math.round(diffSec / 60), 'minute'));
  if (absSec < 86400) return relativeFormatter.format(Math.round(diffSec / 3600), 'hour');
  if (absSec < 604800) return relativeFormatter.format(Math.round(diffSec / 86400), 'day');
  return formatDate(date);
}

/** True when the moment has already passed. */
export function isPast(date: Date, now: Date = new Date()): boolean {
  return date.getTime() <= now.getTime();
}

/** True when the given ISO/date falls on the same calendar day as `now` (local). */
export function isToday(date: Date, now: Date = new Date()): boolean {
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

/**
 * First grapheme of a display name, for an avatar fallback. Spreads rather than
 * indexing so a name starting with an astral character (an emoji, say) yields the
 * whole character instead of half a surrogate pair.
 *
 * Lived as byte-identical copies in chores/ and events/ before votes needed a third;
 * both now re-export this one.
 */
export function nameInitial(name: string): string {
  return [...name][0] ?? '؟';
}
