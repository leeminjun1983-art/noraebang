/** Small dependency-free helpers shared across modules. */

export type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function assertNever(x: never, message = 'Unexpected value'): never {
  throw new Error(`${message}: ${JSON.stringify(x)}`);
}

/** Deep-freeze plain data in development to catch accidental mutation of shared state. */
export function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) deepFreeze(value);
  }
  return obj;
}

/**
 * Normalize text for comparisons: Unicode NFKC, lower case, punctuation → spaces, collapsed whitespace.
 * Works for Latin, Hangul, Kana and Han text (keeps letters/digits of every script).
 */
export function normalizeText(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Same as normalizeText but with all whitespace removed (spacing-insensitive comparison). */
export function squashText(input: string): string {
  return normalizeText(input).replace(/ /g, '');
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SECRET_PARAM = /\b(t|token|key|hostkey|k|code|secret|password|passwd|pw|auth|authorization|session|sid)(=|:\s?|%3D)([^&#\s"',;)]+)/gi;
// Long opaque strings that mix letters and digits (room tokens, session ids, API keys).
// (No look-behind: older smart-TV browsers fail to parse it.)
const OPAQUE = /(^|[^A-Za-z0-9_-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g;

/**
 * Remove things that must never end up in logs: `token=…`-style parameters, URL fragments that
 * carry keys, and long opaque identifiers. Used for both browser error reports and the server log.
 */
export function scrubSecrets(text: string): string {
  return text
    .replace(SECRET_PARAM, (_match, name: string, separator: string) => `${name}${separator}[redacted]`)
    .replace(/#[A-Za-z0-9_-]{12,}/g, '#[redacted]')
    .replace(OPAQUE, '$1[redacted]');
}
