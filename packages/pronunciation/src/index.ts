/**
 * M06 — pronunciation lyrics: the words of a song written in a script the singer can read.
 * This is transcription of sounds, never translation.
 *
 * This entry is safe for the browser (types, the support table, script detection). The engine
 * with its dictionaries lives in `@gk/pronunciation/engine` and `@gk/pronunciation/server`.
 */
export * from './types';
export { ADAPTERS, adapterFor, convertibleTargets, defaultTargetFor, describePair, primaryLanguage } from './support';
export { readLyricsPronunciation, readPairSupport, type LyricsPronunciation, type PronunciationLine } from './api';
