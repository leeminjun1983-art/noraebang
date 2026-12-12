import { chineseToPinyin, type PinyinReader } from './chinese';
import { englishWordToHangul, normalizeEnglishWord, type EnglishLookup } from './english';
import { japaneseToHangul, japaneseToRomaji, unreadJapanese, type JapaneseTokenizer } from './japanese';
import { katakanaFromSounds } from './korean-katakana';
import { romanizeSounds } from './korean-latin';
import { pronounceKorean } from './korean-phonology';
import { isHangulSyllable } from './hangul';
import { mapPunctuation, normalizeWidth, splitRuns, tidySpaces, type Run } from './scripts';
import { describePair, primaryLanguage } from './support';
import type { ConvertedLine, ConvertRequest, ConvertResult, LineInput, TargetScript, WordOverrides } from './types';

/**
 * The dictionaries the converters need. They are large (the Japanese one alone needs about
 * 350 MB of memory once loaded), so each is loaded on first use and only on the server.
 */
export interface PronunciationResources {
  japanese(): Promise<JapaneseTokenizer>;
  english(): Promise<EnglishLookup>;
  chinese(): Promise<PinyinReader>;
}

export interface PronunciationEngine {
  convert(request: ConvertRequest): Promise<ConvertResult>;
}

type RunLanguage = 'ko' | 'ja' | 'en' | 'zh' | null;

/** Languages whose lyrics commonly mix in English words written in Latin letters. */
const ENGLISH_MIXERS = new Set(['en', 'ko', 'ja', 'zh']);

/** Which language a run is read as, given the language of the whole lyrics. */
function languageOfRun(run: Run, document: string, lineHasKana: boolean): RunLanguage {
  switch (run.kind) {
    case 'hangul':
      return 'ko';
    case 'kana':
      return 'ja';
    case 'han':
      if (document === 'ja' || document === 'zh') return document;
      // A line with kana is Japanese whatever the lyrics were labelled; other ideographs are left alone.
      return lineHasKana ? 'ja' : null;
    case 'latin':
      return ENGLISH_MIXERS.has(document) ? 'en' : null;
    default:
      return null;
  }
}

interface Piece extends Run {
  language: RunLanguage;
  /** Position of the piece in the line. */
  start: number;
}

/** Kana and ideographs that touch belong to one Japanese phrase (君の名前 is not 君 + の + 名前). */
function mergeJapanese(runs: readonly Run[], document: string, lineHasKana: boolean): Piece[] {
  const merged: Piece[] = [];
  let start = 0;
  for (const run of runs) {
    const language = languageOfRun(run, document, lineHasKana);
    const last = merged[merged.length - 1];
    if (last && language === 'ja' && last.language === 'ja') last.text += run.text;
    else merged.push({ ...run, language, start });
    start += run.text.length;
  }
  return merged;
}

const SCRIPT_OF: Record<Exclude<RunLanguage, null>, TargetScript | 'han'> = { ko: 'hangul', ja: 'katakana', en: 'latin', zh: 'han' };

/** The converters that may be used for one request (dictionaries loaded, not switched off). */
interface Available {
  korean: boolean;
  japanese?: JapaneseTokenizer;
  english?: EnglishLookup;
  chinese?: PinyinReader;
}

type PieceState = 'full' | 'partial' | 'none';

function convertKorean(text: string, target: TargetScript, overrides: ReadonlyMap<string, string> | undefined): string | null {
  const corrected = overrides?.get(text);
  if (corrected !== undefined) return corrected;
  // Lone jamo (ㅋㅋ) have no syllable to read.
  if (!Array.from(text).every(isHangulSyllable)) return null;
  const sounds = pronounceKorean(text);
  if (target === 'latin') return romanizeSounds(sounds);
  if (target === 'katakana') return katakanaFromSounds(sounds);
  return null;
}

type Readings = NonNullable<LineInput['readings']>;

function convertPiece(
  text: string, language: RunLanguage, target: TargetScript, available: Available, overrides: WordOverrides, guessed: string[], readings: Readings,
): { text: string; state: PieceState } {
  const unchanged = { text, state: 'none' as const };
  if (language === 'ko' && available.korean) {
    const result = convertKorean(text, target, overrides.ko);
    return result === null ? unchanged : { text: result, state: 'full' };
  }
  if (language === 'ja' && available.japanese && (target === 'latin' || target === 'hangul')) {
    const options = { overrides: overrides.ja, readings };
    const result = target === 'latin' ? japaneseToRomaji(text, available.japanese, options) : japaneseToHangul(text, available.japanese, options);
    // A word the dictionary cannot read stays as written inside the result.
    const unread = unreadJapanese(text, available.japanese, options).length > 0;
    return { text: result, state: unread ? (result === text ? 'none' : 'partial') : 'full' };
  }
  if (language === 'en' && available.english && target === 'hangul') {
    const word = englishWordToHangul(text, available.english, overrides.en);
    if (!word.converted) return unchanged;
    if (word.guessed) guessed.push(normalizeEnglishWord(text));
    return { text: word.text, state: 'full' };
  }
  if (language === 'zh' && available.chinese && target === 'latin') {
    const pinyin = chineseToPinyin(text, available.chinese, overrides.zh);
    if (pinyin.unread.length >= Array.from(text).length) return unchanged;
    return { text: pinyin.text, state: pinyin.unread.length > 0 ? 'partial' : 'full' };
  }
  return unchanged;
}

const textOf = (line: string | LineInput): string => (typeof line === 'string' ? line : line.text);

function convertLine(input: string | LineInput, document: string, target: TargetScript, available: Available, overrides: WordOverrides): ConvertedLine {
  const line = textOf(input);
  const hints: Readings = typeof input === 'string' ? [] : (input.readings ?? []);
  // Stated readings point at positions in the text, so such a line is taken exactly as written.
  const runs = splitRuns(hints.length > 0 ? line : normalizeWidth(line));
  const lineHasKana = runs.some((run) => run.kind === 'kana');
  const out: string[] = [];
  const guessed: string[] = [];
  const states: PieceState[] = [];
  let previousWasWord = false;
  let previousChanged = false;

  for (const piece of mergeJapanese(runs, document, lineHasKana)) {
    if (piece.kind === 'other') {
      out.push(mapPunctuation(piece.text));
      previousWasWord = false;
      previousChanged = false;
      continue;
    }
    // Ideographs nobody can assign to a language still count as "not converted".
    const needsConversion = piece.language !== null ? SCRIPT_OF[piece.language] !== target : piece.kind === 'han';
    let text = piece.text;
    let changed = false;
    if (needsConversion) {
      const end = piece.start + piece.text.length;
      const readings = hints
        .filter((hint) => hint.start >= piece.start && hint.end <= end && hint.end > hint.start)
        .map((hint) => ({ start: hint.start - piece.start, end: hint.end - piece.start, reading: hint.reading }));
      const result = convertPiece(piece.text, piece.language, target, available, overrides, guessed, readings);
      states.push(result.state);
      text = result.text;
      changed = result.state !== 'none';
    }
    // "君のLove": words that touch in the original need a space once one of them is spelled out.
    if (previousWasWord && (changed || previousChanged)) out.push(' ');
    out.push(text);
    previousWasWord = true;
    previousChanged = changed;
  }

  if (states.length === 0) return { text: line, coverage: 'same', guessed: [] };
  if (states.every((state) => state === 'none')) return { text: line, coverage: 'none', guessed: [] };
  return { text: tidySpaces(out.join('')), coverage: states.every((state) => state === 'full') ? 'full' : 'partial', guessed: [...new Set(guessed)] };
}

export interface EngineOptions {
  /** Converters the operator switched off (`ja-hangul`, …); read on every request. */
  disabledAdapters?: () => readonly string[];
}

export function createPronunciationEngine(resources: PronunciationResources, options: EngineOptions = {}): PronunciationEngine {
  return {
    async convert(request: ConvertRequest): Promise<ConvertResult> {
      const document = primaryLanguage(request.language);
      const target = request.target;
      const disabled = options.disabledAdapters?.() ?? [];
      const support = describePair(document, target, disabled);
      if (support.level === 'unsupported' || support.level === 'same') {
        const coverage = support.level === 'same' ? 'same' : 'none';
        return { support, lines: request.lines.map((line) => ({ text: textOf(line), coverage, guessed: [] })) };
      }

      // Load only the dictionaries these lyrics need for this script.
      const kinds = new Set<string>();
      for (const line of request.lines) for (const run of splitRuns(normalizeWidth(textOf(line)))) kinds.add(run.kind);
      const on = (adapter: string): boolean => !disabled.includes(adapter);
      const available: Available = { korean: (target === 'latin' || target === 'katakana') && on(`ko-${target}`) };
      if ((target === 'latin' || target === 'hangul') && on(`ja-${target}`) && (kinds.has('kana') || (kinds.has('han') && document === 'ja'))) {
        available.japanese = await resources.japanese();
      }
      if (target === 'hangul' && on('en-hangul') && kinds.has('latin') && ENGLISH_MIXERS.has(document)) available.english = await resources.english();
      if (target === 'latin' && on('zh-latin') && kinds.has('han') && document === 'zh') available.chinese = await resources.chinese();

      const overrides: WordOverrides = request.wordOverrides ?? {};
      return { support, lines: request.lines.map((line) => convertLine(line, document, target, available, overrides)) };
    },
  };
}
