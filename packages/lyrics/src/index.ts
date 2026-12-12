/** M05 — lyrics: data model, LRC format, line sync, reading notation and the built-in public-domain songs. */
export * from './types';
export { parseLrc, serializeLrc, type LrcResult, type ParsedLrc } from './lrc';
export { clampOffset, findActiveLine } from './sync';
export { parseRuby, readLine, rubyReadings, stripRuby, usesReadingNotation, type ReadingSpan, type RubySegment } from './ruby';
export { BUILTIN_SONGS, builtinLyrics, findBuiltinLyrics, listBuiltinLyrics, type BuiltinSong } from './builtin';
export { readLyricsResponse, type LyricsMatch, type LyricsResponse, type PublicLyricLine, type PublicLyrics } from './api';
export {
  PROVIDER_ID_PATTERN,
  providerDocument,
  type LicensedLyricsProvider,
  type LyricsProviderQuery,
  type ProviderDocumentResult,
  type ProviderLyrics,
} from './provider';
