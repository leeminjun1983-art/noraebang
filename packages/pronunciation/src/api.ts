import { ADAPTER_IDS, isTargetScript, LIMIT_IDS, SUPPORT_LEVELS, type AdapterId, type ConvertedLine, type LimitId, type PairSupport, type SupportLevel, type TargetScript } from './types';

/** One line of converted lyrics as the server sends it. */
export interface PronunciationLine {
  text: string;
  coverage: ConvertedLine['coverage'];
  /** Words whose pronunciation was guessed from the spelling. */
  guessed: string[];
  /** True when the operator wrote this line by hand. */
  corrected: boolean;
}

/** `GET /api/lyrics/:id/pronunciation?target=` */
export interface LyricsPronunciation {
  lyricsId: string;
  target: TargetScript;
  support: PairSupport;
  /** One entry per line of the lyrics, in the same order. */
  lines: PronunciationLine[];
}

const COVERAGE: readonly ConvertedLine['coverage'][] = ['full', 'partial', 'none', 'same'];
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read what the server says a script can offer. Anything unexpected → null (the screen then offers nothing). */
export function readPairSupport(raw: unknown): PairSupport | null {
  if (!isRecord(raw) || !isTargetScript(raw.target) || !(SUPPORT_LEVELS as readonly unknown[]).includes(raw.level)) return null;
  const adapter = (ADAPTER_IDS as readonly unknown[]).includes(raw.adapter) ? (raw.adapter as AdapterId) : null;
  return {
    source: typeof raw.source === 'string' ? raw.source.slice(0, 8) : 'und',
    target: raw.target,
    level: raw.level as SupportLevel,
    method: raw.method === 'rules' || raw.method === 'dictionary' ? raw.method : 'none',
    adapter,
    limits: Array.isArray(raw.limits) ? LIMIT_IDS.filter((id) => (raw.limits as unknown[]).includes(id)) : ([] as LimitId[]),
  };
}

/**
 * Read converted lyrics from the server. The lines must match the lyrics on screen one to one;
 * a payload that does not is ignored as a whole (showing a pronunciation under the wrong line
 * would be worse than showing none).
 */
export function readLyricsPronunciation(raw: unknown, expected: { lyricsId: string; target: TargetScript; lineCount: number }): LyricsPronunciation | null {
  if (!isRecord(raw) || raw.lyricsId !== expected.lyricsId || raw.target !== expected.target || !Array.isArray(raw.lines)) return null;
  const support = readPairSupport(raw.support);
  if (!support || support.target !== expected.target || raw.lines.length !== expected.lineCount) return null;
  const lines: PronunciationLine[] = [];
  for (const entry of raw.lines as unknown[]) {
    if (!isRecord(entry) || typeof entry.text !== 'string') return null;
    lines.push({
      text: entry.text,
      coverage: COVERAGE.includes(entry.coverage as ConvertedLine['coverage']) ? (entry.coverage as ConvertedLine['coverage']) : 'none',
      guessed: Array.isArray(entry.guessed) ? entry.guessed.filter((word): word is string => typeof word === 'string').slice(0, 50) : [],
      corrected: entry.corrected === true,
    });
  }
  return { lyricsId: expected.lyricsId, target: expected.target, support, lines };
}
