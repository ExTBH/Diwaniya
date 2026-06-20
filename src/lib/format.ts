/**
 * Arabic-Indic numerals, BHD currency, and dates for ar-BH.
 * Never render raw numbers in the UI — always go through here.
 */

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

/** Convert Western digits in a string/number to Arabic-Indic (٠١٢٣…). */
export function toArabicDigits(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)] ?? d);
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

const dateFormatter = new Intl.DateTimeFormat('ar-BH', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Format a date in ar-BH long form with Arabic-Indic numerals. */
export function formatDate(date: Date): string {
  return dateFormatter.format(date);
}
