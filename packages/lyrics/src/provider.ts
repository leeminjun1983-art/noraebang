import { isRightsBasis, LYRICS_LIMITS, type LyricLine, type LyricsDocument, type RightsBasis } from './types';

/**
 * M05 — the place where a licensed lyrics provider is connected (work order §7.3).
 *
 * No provider ships with the app: showing the lyrics of commercial songs needs a contract, and
 * the adapter is written against the API of the provider that was contracted. An adapter
 * implements `LicensedLyricsProvider`; the server asks it after the operator's own lyrics and
 * before the built-in traditional songs, and checks every answer with `providerDocument()`.
 */
export interface LyricsProviderQuery {
  videoId?: string;
  /** Song title and performer as far as they could be read from the video title — may be empty or wrong. */
  title?: string;
  artist?: string;
}

/** What a provider hands over for one song. */
export interface ProviderLyrics {
  /** The provider's own, stable id of these lyrics. */
  ref: string;
  title: string;
  artist: string;
  /** Language of the words (BCP 47). */
  language: string;
  lines: LyricLine[];
  /** Why the words may be shown — "licensed" for a contract. */
  rights: RightsBasis;
  /** The credit line the contract requires; it is shown with the lyrics. */
  attribution: string;
}

export interface LicensedLyricsProvider {
  /** Short id for logs and the dashboard: lower-case letters, digits and hyphens. */
  readonly id: string;
  /** Name shown to the operator. */
  readonly name: string;
  /**
   * The lyrics of a song, or null when the provider has none. Must give up when `signal` aborts.
   * Throwing is allowed: the singer then gets the built-in lyrics or "no lyrics", never an error.
   */
  find(query: LyricsProviderQuery, signal: AbortSignal): Promise<ProviderLyrics | null>;
}

export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,23}$/;

const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export type ProviderDocumentResult = { ok: true; document: LyricsDocument } | { ok: false; reason: string };

/**
 * Check a provider's answer and turn it into a document. Nothing is taken on trust: an answer
 * without a stated right, without a credit line or outside the size limits is refused, so a
 * faulty adapter cannot put unlicensed or broken lyrics on screen.
 */
export function providerDocument(id: string, answer: unknown): ProviderDocumentResult {
  const refuse = (reason: string): ProviderDocumentResult => ({ ok: false, reason });
  if (!isRecord(answer)) return refuse('the answer is not an object');
  const { title, artist, language, lines, rights, attribution } = answer;
  if (typeof title !== 'string' || title.trim() === '' || title.length > 200) return refuse('the title is missing or too long');
  if (typeof artist !== 'string' || artist.length > 200) return refuse('the performer is missing or too long');
  if (typeof language !== 'string' || !LANGUAGE_PATTERN.test(language)) return refuse('the language is not a language code');
  if (!isRightsBasis(rights)) return refuse('no right to show the words is stated');
  if (typeof attribution !== 'string' || attribution.trim().length < 3 || attribution.length > 300) return refuse('the credit line is missing or too long');
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > LYRICS_LIMITS.maxLines) return refuse('the lines are missing or too many');

  const checked: LyricLine[] = [];
  for (const line of lines as unknown[]) {
    if (!isRecord(line) || typeof line.text !== 'string' || line.text.length > LYRICS_LIMITS.maxLineLength) return refuse('a line has no text or is too long');
    const { timeMs } = line;
    if (timeMs !== null && (typeof timeMs !== 'number' || !Number.isFinite(timeMs) || timeMs < 0)) return refuse('a line has an invalid time');
    // Control characters have no place in lyrics; line breaks inside a line would break the layout.
    checked.push({ timeMs: timeMs === null ? null : Math.round(timeMs), text: line.text.replace(/\p{Cc}+/gu, ' ').trim() });
  }
  if (!checked.some((line) => line.text !== '')) return refuse('the lyrics have no words');
  const synced = checked.every((line) => line.timeMs !== null);
  return {
    ok: true,
    document: {
      id,
      title: title.trim(),
      artist: artist.trim(),
      language: language.toLowerCase(),
      synced,
      // Timing only counts when every line has it; half-timed lyrics are shown without sync.
      lines: synced ? [...checked].sort((a, b) => a.timeMs! - b.timeMs!) : checked.map((line) => ({ timeMs: null, text: line.text })),
      source: { kind: 'provider', rights, attribution: attribution.trim() },
    },
  };
}
