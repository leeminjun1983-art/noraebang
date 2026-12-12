/**
 * Browser entry of M05: what the lyrics panel needs to show lyrics the server sent.
 * The built-in song texts and the LRC parser stay on the server.
 */
export { LYRICS_LIMITS, type LyricLine, type LyricsSource, type RightsBasis } from './types';
export { clampOffset, findActiveLine } from './sync';
export type { ReadingSpan } from './ruby';
