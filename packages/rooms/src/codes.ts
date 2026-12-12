/**
 * Invitation codes, tokens and links.
 *
 *  - The code is typed by hand: 8 decimal digits, because digits are on every keyboard of every
 *    language. Wrong guesses are limited per network address by the server.
 *  - The token (QR code) and the keys are 128 random bits, written in URL-safe base64.
 *  - Links carry the token after "#": that part of an address is never sent to a server, so it
 *    does not end up in access logs or in the Referer header.
 */
export const ROOM_CODE_LENGTH = 8;
export const ROOM_CODE_PATTERN = /^\d{8}$/;
/** 16 random bytes in URL-safe base64 without padding. */
export const ROOM_TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const ROOM_ID_PATTERN = /^r_[0-9a-f]{16}$/;
export const MEMBER_ID_PATTERN = /^m_[0-9a-f]{12}$/;

// First digit ("0") of the decimal digits of scripts people actually type with.
const DIGIT_ZEROS = [
  0x30, // ASCII
  0xff10, // full-width (East Asian input methods)
  0x660, // Arabic-Indic
  0x6f0, // Persian / Urdu
  0x966, // Devanagari
  0x9e6, // Bengali
  0xa66, // Gurmukhi
  0xae6, // Gujarati
  0xbe6, // Tamil
  0xc66, // Telugu
  0xce6, // Kannada
  0xd66, // Malayalam
  0xe50, // Thai
  0xed0, // Lao
  0x1040, // Myanmar
  0x17e0, // Khmer
] as const;

function digitValue(codePoint: number): number | null {
  for (const zero of DIGIT_ZEROS) {
    if (codePoint >= zero && codePoint <= zero + 9) return codePoint - zero;
  }
  return null;
}

/**
 * Read a code as a person typed it: digits of any common script, with spaces or dashes anywhere.
 * Returns the 8 ASCII digits, or null when it is not a complete code.
 */
export function normalizeRoomCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 64) return null;
  let digits = '';
  for (const char of input) {
    const value = digitValue(char.codePointAt(0)!);
    if (value !== null) digits += String(value);
    else if (!/[\s\-–—·._]/u.test(char)) return null;
  }
  return ROOM_CODE_PATTERN.test(digits) ? digits : null;
}

/** "12345678" → "1234 5678" (easier to read aloud and to type). */
export function formatRoomCode(code: string): string {
  return ROOM_CODE_PATTERN.test(code) ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

export const isRoomToken = (value: unknown): value is string => typeof value === 'string' && ROOM_TOKEN_PATTERN.test(value);

/** What a link (QR code) gives: a place as a guest, or the host's rights. */
export type InviteLink = { kind: 'join'; token: string } | { kind: 'host'; token: string };

/** Path of the language-neutral page that receives people who scanned a QR code. */
export const INVITE_PATH = '/j/';

/** The part after the site address, e.g. "/j/#t=…". */
export function buildInvitePath(link: InviteLink): string {
  return `${INVITE_PATH}#${link.kind === 'host' ? 'h' : 't'}=${link.token}`;
}

/** Read "#t=…" / "#h=…" from an address. Anything else is not an invitation. */
export function parseInviteFragment(hash: unknown): InviteLink | null {
  if (typeof hash !== 'string') return null;
  const match = /^#?([th])=([A-Za-z0-9_-]{22})$/.exec(hash.trim());
  if (!match) return null;
  return { kind: match[1] === 'h' ? 'host' : 'join', token: match[2]! };
}
