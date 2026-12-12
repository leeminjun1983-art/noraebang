/**
 * Browser entry of M05: what the lyrics panel needs to show lyrics the server sent.
 * The built-in song texts and the LRC parser stay on the server.
 */
export { isRightsBasis, LYRICS_LIMITS, RIGHTS_BASES, type LyricLine, type LyricsSource, type RightsBasis } from './types';
export { clampOffset, findActiveLine } from './sync';
export type { ReadingSpan } from './ruby';
export { readLyricsResponse, type LyricsMatch, type LyricsResponse, type PublicLyricLine, type PublicLyrics } from './api';
