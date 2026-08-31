import { ZodError } from 'zod';

/**
 * Turn any thrown value into a human-readable technical description for error
 * surfaces (the expandable details under a friendly Arabic headline).
 *
 * Handles the three error shapes this app actually throws:
 *  - Zod validation errors → a per-issue "path: message" summary.
 *  - Error instances — including Supabase PostgrestError/AuthError, which carry
 *    extra `code` / `details` / `hint` fields worth showing.
 *  - Plain thrown objects (e.g. a Supabase error object that crossed a bundle
 *    boundary and fails `instanceof Error`, which Solid would otherwise report
 *    as just "Unknown error") → the same field extraction, then JSON.
 */
export function describeError(err: unknown): string {
  if (err instanceof ZodError) {
    const issues = err.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    return `Validation (Zod):\n${issues}`;
  }

  if (typeof err === 'string') return err;

  if (err !== null && typeof err === 'object') {
    const e = err as {
      name?: unknown;
      message?: unknown;
      code?: unknown;
      details?: unknown;
      hint?: unknown;
      status?: unknown;
    };
    // Solid wraps non-Error throws in `new Error('Unknown error', { cause })` —
    // dig the real thrown value out instead of parroting "Unknown error".
    if (
      err instanceof Error &&
      err.message === 'Unknown error' &&
      err.cause !== undefined &&
      err.cause !== err
    ) {
      return describeError(err.cause);
    }

    const parts: string[] = [];
    if (typeof e.message === 'string' && e.message) {
      const name = typeof e.name === 'string' && e.name !== 'Error' ? `${e.name}: ` : '';
      parts.push(`${name}${e.message}`);
    }
    if (typeof e.code === 'string' && e.code) parts.push(`code: ${e.code}`);
    if (typeof e.status === 'number') parts.push(`status: ${String(e.status)}`);
    if (typeof e.details === 'string' && e.details) parts.push(`details: ${e.details}`);
    if (typeof e.hint === 'string' && e.hint) parts.push(`hint: ${e.hint}`);
    if (parts.length > 0) return parts.join('\n');

    try {
      return JSON.stringify(err, null, 2);
    } catch {
      /* fall through */
    }
  }

  return String(err);
}
