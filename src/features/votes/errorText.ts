import { z } from 'zod';

/**
 * Human-readable text for a thrown value, so the votes screens never swallow a
 * real failure into a generic line: Zod issues are summarized (first few, with
 * their paths), Errors surface their message, and Supabase PostgrestError-like
 * objects surface their `message` too.
 */
export function errorText(err: unknown): string {
  if (err instanceof z.ZodError) {
    const issues = err.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'الجذر'}: ${i.message}`)
      .join(' · ');
    return `بيانات مو على الشكل المتوقع — ${issues}`;
  }
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String(err.message);
  }
  return String(err);
}
