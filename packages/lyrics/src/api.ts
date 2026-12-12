import { readPairSupport, type PairSupport } from '@gk/pronunciation';
import type { ReadingSpan } from './ruby';
import { isRightsBasis, type LyricsSource } from './types';

/**
 * How the lyrics of a video were found: bound to the video by the operator, answered by the
 * licensed lyrics provider, or (built-in songs) recognised by the song title.
 */
export type LyricsMatch = 'video' | 'provider' | 'title';

export interface PublicLyricLine {
  timeMs: number | null;
  /** The words as shown. */
  text: string;
  /** Readings the lyrics state for some words (shown above them); positions refer to `text`. */
  readings?: ReadingSpan[];
}

export interface PublicLyrics {
  id: string;
  title: string;
  artist: string;
  language: string;
  /** True when every line has a time. */
  synced: boolean;
  lines: PublicLyricLine[];
  source: LyricsSource;
}

/** `GET /api/lyrics` */
export interface LyricsResponse {
  lyrics: PublicLyrics | null;
  matchedBy: LyricsMatch | null;
  /** What each script can offer for these lyrics; null when pronunciation lyrics are switched off. */
  pronunciation: PairSupport[] | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readLine(raw: unknown): PublicLyricLine | null {
  if (!isRecord(raw) || typeof raw.text !== 'string') return null;
  const text = raw.text;
  const timeMs = typeof raw.timeMs === 'number' && Number.isFinite(raw.timeMs) && raw.timeMs >= 0 ? raw.timeMs : null;
  const readings: ReadingSpan[] = [];
  if (Array.isArray(raw.readings)) {
    let from = 0;
    for (const entry of raw.readings as unknown[]) {
      // Only spans that lie inside the text, in order and without overlap, can be drawn.
      if (!isRecord(entry) || typeof entry.reading !== 'string' || entry.reading === '') continue;
      const { start, end } = entry;
      if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end)) continue;
      if (start < from || end <= start || end > text.length) continue;
      readings.push({ start, end, reading: entry.reading.slice(0, 60) });
      from = end;
    }
  }
  return readings.length > 0 ? { timeMs, text, readings } : { timeMs, text };
}

/**
 * Read the lyrics answer of the server defensively: the page must never fail because of an
 * unexpected payload (work order §7.4 — without lyrics, playback and reservations go on).
 * Returns null when the payload is unusable.
 */
export function readLyricsResponse(raw: unknown): LyricsResponse | null {
  if (!isRecord(raw)) return null;
  if (raw.lyrics === null || raw.lyrics === undefined) return { lyrics: null, matchedBy: null, pronunciation: null };
  const source = raw.lyrics;
  if (!isRecord(source) || typeof source.id !== 'string' || !Array.isArray(source.lines)) return null;
  const lines: PublicLyricLine[] = [];
  for (const entry of source.lines as unknown[]) {
    const line = readLine(entry);
    if (!line) return null;
    lines.push(line);
  }
  if (!lines.some((line) => line.text !== '')) return { lyrics: null, matchedBy: null, pronunciation: null };
  const origin = isRecord(source.source) ? source.source : {};
  // Lyrics that do not say why they may be shown are not shown.
  if (!isRightsBasis(origin.rights) || typeof origin.attribution !== 'string' || origin.attribution.trim() === '') return null;
  // Lines without a time cannot be followed, whatever the payload claims.
  const synced = source.synced === true && lines.every((line) => line.timeMs !== null);
  const support = Array.isArray(raw.pronunciation) ? raw.pronunciation.map(readPairSupport).filter((pair): pair is PairSupport => pair !== null) : null;
  return {
    lyrics: {
      id: source.id,
      title: typeof source.title === 'string' ? source.title : '',
      artist: typeof source.artist === 'string' ? source.artist : '',
      language: typeof source.language === 'string' ? source.language : 'und',
      synced,
      lines: synced ? lines : lines.map((line) => ({ ...line, timeMs: null })),
      source: {
        kind: origin.kind === 'builtin' || origin.kind === 'provider' ? origin.kind : 'operator',
        rights: origin.rights,
        attribution: origin.attribution,
      },
    },
    matchedBy: raw.matchedBy === 'video' || raw.matchedBy === 'provider' || raw.matchedBy === 'title' ? raw.matchedBy : null,
    pronunciation: support,
  };
}
