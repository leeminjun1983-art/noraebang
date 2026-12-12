/** Scripts a song's words can be shown in for people who cannot read the original. */
export const TARGET_SCRIPTS = ['hangul', 'latin', 'katakana'] as const;
export type TargetScript = (typeof TARGET_SCRIPTS)[number];

export function isTargetScript(value: unknown): value is TargetScript {
  return typeof value === 'string' && (TARGET_SCRIPTS as readonly string[]).includes(value);
}

/**
 * How well a language is converted into a script:
 *  supported    a converter exists and is covered by automated tests (still a reading aid, never a guarantee)
 *  limited      a converter exists, but the target script cannot write several sounds of the language
 *  unsupported  no converter — the original lyrics are shown
 *  same         the lyrics are already written in that script
 */
export const SUPPORT_LEVELS = ['supported', 'limited', 'unsupported', 'same'] as const;
export type SupportLevel = (typeof SUPPORT_LEVELS)[number];

export type ConversionMethod = 'rules' | 'dictionary' | 'none';

export interface PairSupport {
  /** Primary language of the lyrics, lower case (ja, ko, en, zh, …). */
  source: string;
  target: TargetScript;
  level: SupportLevel;
  method: ConversionMethod;
  /** Id of the converter (`ja-hangul`), or null when there is none. */
  adapter: AdapterId | null;
  /** Known limits of the converter, as ids; the screens hold the texts. */
  limits: readonly LimitId[];
}

export const ADAPTER_IDS = ['ja-hangul', 'ja-latin', 'ko-latin', 'ko-katakana', 'en-hangul', 'zh-latin'] as const;
export type AdapterId = (typeof ADAPTER_IDS)[number];

export const LIMIT_IDS = [
  /** Kanji readings come from a dictionary: names, rare words and readings chosen by the songwriter can be wrong. */
  'ja-kanji-readings',
  /** Hangul cannot write several Japanese distinctions (voiced / unvoiced at the start of a word, つ, ざ). */
  'ja-hangul-sounds',
  /** Sound changes that depend on the word itself are not applied (알약 → [알략], 의 read as [에]). */
  'ko-word-dependent',
  /** Katakana has no letters for ㅓ / ㅡ and most final consonants: different sounds are written the same. */
  'ko-katakana-sounds',
  /** Words missing from the pronouncing dictionary are guessed from their spelling (marked on screen). */
  'en-unknown-words',
  /** Words with two pronunciations (read, live, wind) get the more common one. */
  'en-two-readings',
  /** Hangul writes f/p, v/b, r/l, th/s and z/j with the same letters. */
  'en-hangul-sounds',
  /** Characters with several readings are chosen by a dictionary and can be wrong, more often in traditional characters. */
  'zh-readings',
] as const;
export type LimitId = (typeof LIMIT_IDS)[number];

export interface ConvertedLine {
  /** The line in the target script. Parts that could not be converted keep their original form. */
  text: string;
  /**
   * full     everything that needed converting was converted
   * partial  some words stayed in their original script
   * none     nothing could be converted (the original line is returned)
   * same     the line needed no conversion (already in the target script, or no words at all)
   */
  coverage: 'full' | 'partial' | 'none' | 'same';
  /** Words whose pronunciation was guessed from the spelling. */
  guessed: string[];
}

/** Operator corrections for single words, per language of the word: written form → target script. */
export type WordOverrides = Readonly<Partial<Record<'ja' | 'ko' | 'en' | 'zh', ReadonlyMap<string, string>>>>;

/** A line whose lyrics state some readings themselves (positions refer to `text`). */
export interface LineInput {
  text: string;
  readings?: ReadonlyArray<{ start: number; end: number; reading: string }>;
}

export interface ConvertRequest {
  lines: ReadonlyArray<string | LineInput>;
  /** Language the lyrics are written in (BCP 47; only the primary part is used). */
  language: string;
  target: TargetScript;
  wordOverrides?: WordOverrides;
}

export interface ConvertResult {
  support: PairSupport;
  lines: ConvertedLine[];
}
