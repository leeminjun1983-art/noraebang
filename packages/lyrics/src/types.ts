/**
 * M05 — lyrics. Words are only ever shown when the service may show them (work order §7.3):
 * every document carries the reason (`rights`) and the credit line (`attribution`).
 */
export const RIGHTS_BASES = ['public-domain', 'licensed', 'own-work', 'open-license'] as const;
/**
 * public-domain  the copyright of the words has expired (traditional songs, old hymns)
 * licensed       the operator holds a licence from the rights holder or a licensed lyrics provider
 * own-work       the operator wrote the words
 * open-license   published under a licence that allows showing them (the licence is named in the credit)
 */
export type RightsBasis = (typeof RIGHTS_BASES)[number];

export function isRightsBasis(value: unknown): value is RightsBasis {
  return typeof value === 'string' && (RIGHTS_BASES as readonly string[]).includes(value);
}

export interface LyricLine {
  /** Start of the line in milliseconds from the start of the video; null when the lyrics have no timing. */
  timeMs: number | null;
  /** The words. May carry readings in ruby notation: 故郷《ふるさと》 (see ruby.ts). Empty = pause between verses. */
  text: string;
}

export interface LyricsSource {
  /** builtin: shipped with the app · operator: registered in the dashboard · provider: a licensed lyrics provider */
  kind: 'builtin' | 'operator' | 'provider';
  rights: RightsBasis;
  /** Credit shown with the lyrics (author, licence, provider). */
  attribution: string;
}

export interface LyricsDocument {
  id: string;
  title: string;
  artist: string;
  /** Language of the words (BCP 47), e.g. ko, ja, en, zh. */
  language: string;
  /** True when every line has a time. */
  synced: boolean;
  lines: LyricLine[];
  source: LyricsSource;
}

export const LYRICS_LIMITS = {
  maxLines: 2000,
  maxLineLength: 400,
  maxTextLength: 200_000,
  /** Largest sync correction a singer can set, in milliseconds (either direction). */
  maxOffsetMs: 15_000,
} as const;

export const LYRICS_ERRORS = {
  /** Lyrics cannot be stored or shown without a confirmed right to use them. */
  LYRICS_LICENSE_REQUIRED: 'LYRICS_LICENSE_REQUIRED',
  LYRICS_INVALID_LRC: 'LYRICS_INVALID_LRC',
  LYRICS_NOT_FOUND: 'LYRICS_NOT_FOUND',
} as const;
