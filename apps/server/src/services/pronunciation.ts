import { createHash } from 'node:crypto';
import { readLine, type LyricsDocument } from '@gk/lyrics';
import {
  ADAPTER_IDS,
  ADAPTERS,
  describePair,
  TARGET_SCRIPTS,
  type AdapterId,
  type ConvertResult,
  type LineInput,
  type LyricsPronunciation,
  type PairSupport,
  type TargetScript,
  type WordOverrides,
} from '@gk/pronunciation';
import { createPronunciationEngine, normalizeEnglishWord, type PronunciationResources } from '@gk/pronunciation/engine';
import { AppError } from '@gk/shared-types';
import type { Db } from '../db';
import type { ErrorLogService } from './error-log';
import type { SettingsService } from './settings';

export const PRONUNCIATION_ERRORS = {
  /** A pronunciation dictionary could not be loaded. The original lyrics are still shown. */
  PRONUNCIATION_UNAVAILABLE: 'PRONUNCIATION_UNAVAILABLE',
  /** Too many suggestions are waiting for the operator. */
  SUGGESTIONS_FULL: 'SUGGESTIONS_FULL',
  SUGGESTION_REJECTED: 'SUGGESTION_REJECTED',
} as const;

/** Raise when a converter changes what it writes, so stored conversions are made again. */
const ENGINE_VERSION = 1;

/** Conversions of provider lyrics kept in memory (they are never stored in the database). */
const MAX_TRANSIENT = 200;

/** Languages a single-word correction can belong to (the converters work per language of the word). */
export const WORD_LANGUAGES = ['ja', 'ko', 'en', 'zh'] as const;
export type WordLanguage = (typeof WORD_LANGUAGES)[number];

export const PRONUNCIATION_LIMITS = {
  maxTextLength: 400,
  /** Suggestions waiting for a decision, over all songs. New ones are refused beyond this. */
  maxPendingSuggestions: 500,
  /** Lines of free text the operator can try at once. */
  maxPreviewLines: 60,
  /** Days a decided suggestion is kept for reference before it is deleted. */
  keepDecidedDays: 90,
} as const;

export interface OverrideRecord {
  id: number;
  scope: 'word' | 'line';
  /** Language of the word (scope "word"), otherwise empty. */
  language: string;
  target: TargetScript;
  /** Lyrics the line belongs to (scope "line"), otherwise empty. */
  lyricsId: string;
  source: string;
  replacement: string;
  note: string;
  updatedAt: string;
}

export type OverrideInput =
  | { scope: 'word'; language: WordLanguage; target: TargetScript; source: string; replacement: string; note?: string }
  | { scope: 'line'; lyricsId: string; target: TargetScript; source: string; replacement: string; note?: string };

export type SuggestionStatus = 'pending' | 'accepted' | 'rejected';

export interface SuggestionRecord {
  id: number;
  lyricsId: string;
  lineIndex: number;
  target: TargetScript;
  /** The line as written in the lyrics. */
  original: string;
  /** What the singer saw when suggesting. */
  shown: string;
  suggestion: string;
  status: SuggestionStatus;
  createdAt: string;
  reviewedAt: string | null;
}

export interface PronunciationAdminStatus {
  adapters: Array<{ id: AdapterId; source: string; target: TargetScript; level: string; method: string; enabled: boolean }>;
  /** Dictionaries loaded into memory so far (each loads on first use). */
  dictionaries: { japanese: boolean; english: boolean; chinese: boolean };
  storedConversions: number;
  wordCorrections: number;
  lineCorrections: number;
  pendingSuggestions: number;
}

interface OverrideRow {
  [key: string]: unknown;
  id: number;
  scope: string;
  language: string;
  target: string;
  lyrics_id: string;
  source_text: string;
  replacement: string;
  note: string;
  updated_at: Date;
}

interface SuggestionRow {
  [key: string]: unknown;
  id: number;
  lyrics_id: string;
  line_index: number;
  target: string;
  original: string;
  shown: string;
  suggestion: string;
  status: string;
  created_at: Date;
  reviewed_at: Date | null;
}

function toOverride(row: OverrideRow): OverrideRecord {
  return {
    id: row.id,
    scope: row.scope === 'line' ? 'line' : 'word',
    language: row.language,
    target: row.target as TargetScript,
    lyricsId: row.lyrics_id,
    source: row.source_text,
    replacement: row.replacement,
    note: row.note,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function toSuggestion(row: SuggestionRow): SuggestionRecord {
  return {
    id: row.id,
    lyricsId: row.lyrics_id,
    lineIndex: row.line_index,
    target: row.target as TargetScript,
    original: row.original,
    shown: row.shown,
    suggestion: row.suggestion,
    status: row.status === 'accepted' || row.status === 'rejected' ? row.status : 'pending',
    createdAt: new Date(row.created_at).toISOString(),
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
  };
}

/** One line of text people typed: no line breaks or control characters, outer spaces removed. */
export function cleanLine(value: string): string {
  // \s also covers the Unicode line and paragraph separators.
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface PronunciationServiceOptions {
  db: Db;
  settings: SettingsService;
  errorLog: ErrorLogService;
  resources: PronunciationResources;
}

/**
 * M06 — the words of a song in a script the singer can read (never a translation).
 * Results are stored per lyrics and script; corrections by the operator always win:
 * single words inside the converters, whole lines after them.
 */
export class PronunciationService {
  private readonly db: Db;
  private readonly settings: SettingsService;
  private readonly errorLog: ErrorLogService;
  private readonly resources: PronunciationResources;
  private readonly loaded = { japanese: false, english: false, chinese: false };
  /** Conversions of lyrics that may not be stored (see `forLyrics`), newest last. */
  private readonly transient = new Map<string, LyricsPronunciation>();

  constructor(options: PronunciationServiceOptions) {
    this.db = options.db;
    this.settings = options.settings;
    this.errorLog = options.errorLog;
    // Remember which dictionaries are in memory: the dashboard shows it (the Japanese one is large).
    const track = <T>(name: keyof PronunciationService['loaded'], load: () => Promise<T>) => async (): Promise<T> => {
      const value = await load();
      this.loaded[name] = true;
      return value;
    };
    this.resources = {
      japanese: track('japanese', options.resources.japanese),
      english: track('english', options.resources.english),
      chinese: track('chinese', options.resources.chinese),
    };
  }

  private async disabled(): Promise<readonly AdapterId[]> {
    return (await this.settings.get('pronunciation.config')).disabledAdapters;
  }

  /** What can be offered for lyrics in `language`, for each script. */
  async supportFor(language: string): Promise<PairSupport[]> {
    const disabled = await this.disabled();
    return TARGET_SCRIPTS.map((target) => describePair(language, target, disabled));
  }

  private async convert(request: { lines: ReadonlyArray<string | LineInput>; language: string; target: TargetScript }, disabled: readonly AdapterId[], wordOverrides: WordOverrides): Promise<ConvertResult> {
    const engine = createPronunciationEngine(this.resources, { disabledAdapters: () => disabled });
    try {
      return await engine.convert({ ...request, wordOverrides });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void this.errorLog.record({
        source: 'server', level: 'error', module: 'M06', code: PRONUNCIATION_ERRORS.PRONUNCIATION_UNAVAILABLE,
        message: `pronunciation conversion failed: ${message}`,
        context: { language: request.language, target: request.target },
      });
      throw new AppError(PRONUNCIATION_ERRORS.PRONUNCIATION_UNAVAILABLE, 'Pronunciation lyrics are not available right now', {
        status: 503, module: 'M06', retryable: true,
      });
    }
  }

  private async wordOverrides(target: TargetScript): Promise<{ map: WordOverrides; signature: string }> {
    const rows = await this.db.query<{ language: string; source_text: string; replacement: string }>(
      `SELECT language, source_text, replacement FROM pronunciation_overrides WHERE scope = 'word' AND target = $1 ORDER BY language, source_text`,
      [target],
    );
    const map: Partial<Record<WordLanguage, Map<string, string>>> = {};
    for (const row of rows) {
      if (!(WORD_LANGUAGES as readonly string[]).includes(row.language)) continue;
      const language = row.language as WordLanguage;
      (map[language] ??= new Map()).set(row.source_text, row.replacement);
    }
    return { map, signature: JSON.stringify(rows.map((row) => [row.language, row.source_text, row.replacement])) };
  }

  private async lineOverrides(lyricsId: string, target: TargetScript): Promise<{ map: Map<string, string>; signature: string }> {
    const rows = await this.db.query<{ source_text: string; replacement: string }>(
      `SELECT source_text, replacement FROM pronunciation_overrides WHERE scope = 'line' AND lyrics_id = $1 AND target = $2 ORDER BY source_text`,
      [lyricsId, target],
    );
    return { map: new Map(rows.map((row) => [row.source_text, row.replacement])), signature: JSON.stringify(rows.map((row) => [row.source_text, row.replacement])) };
  }

  /** The whole lyrics in `target`. `cached` tells whether a stored conversion was used. */
  async forLyrics(document: LyricsDocument, target: TargetScript): Promise<{ value: LyricsPronunciation; cached: boolean }> {
    const disabled = await this.disabled();
    const support = describePair(document.language, target, disabled);
    const plain = document.lines.map((line) => readLine(line.text, document.language));
    if (support.level === 'same' || support.level === 'unsupported') {
      const coverage = support.level === 'same' ? 'same' : 'none';
      return {
        value: { lyricsId: document.id, target, support, lines: plain.map((line) => ({ text: line.plain, coverage, guessed: [], corrected: false })) },
        cached: false,
      };
    }

    const [words, lines] = await Promise.all([this.wordOverrides(target), this.lineOverrides(document.id, target)]);
    // Everything the result depends on is part of the key: a change anywhere makes a new entry.
    const key = sha256(
      JSON.stringify([ENGINE_VERSION, document.id, document.language, document.lines.map((line) => line.text), target, disabled, words.signature, lines.signature]),
    );
    // What a licensed provider answered is never written to the database — neither the words nor
    // anything made from them. Those conversions are remembered in memory only.
    const storable = document.source.kind !== 'provider';
    if (storable) {
      const stored = await this.db.query<{ payload: LyricsPronunciation }>('SELECT payload FROM pronunciation_cache WHERE key = $1', [key]);
      if (stored[0]) return { value: stored[0].payload, cached: true };
    } else {
      const remembered = this.transient.get(key);
      if (remembered) return { value: remembered, cached: true };
    }

    const converted = await this.convert(
      { lines: plain.map((line) => (line.readings.length > 0 ? { text: line.plain, readings: line.readings } : line.plain)), language: document.language, target },
      disabled,
      words.map,
    );
    const value: LyricsPronunciation = {
      lyricsId: document.id,
      target,
      support: converted.support,
      lines: converted.lines.map((line, index) => {
        const corrected = lines.map.get(plain[index]!.plain);
        return corrected === undefined
          ? { text: line.text, coverage: line.coverage, guessed: line.guessed, corrected: false }
          : { text: corrected, coverage: 'full', guessed: [], corrected: true };
      }),
    };
    if (!storable) {
      this.transient.set(key, value);
      for (const oldest of this.transient.keys()) {
        if (this.transient.size <= MAX_TRANSIENT) break;
        this.transient.delete(oldest);
      }
      return { value, cached: false };
    }
    try {
      await this.db.tx(async (tx) => {
        // One stored conversion per lyrics and script: older ones can never be served again.
        await tx.query('DELETE FROM pronunciation_cache WHERE lyrics_id = $1 AND target = $2', [document.id, target]);
        await tx.query(
          'INSERT INTO pronunciation_cache (key, lyrics_id, target, payload) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (key) DO NOTHING',
          [key, document.id, target, JSON.stringify(value)],
        );
      });
    } catch (error) {
      // Storing is an optimisation; the singer still gets the lyrics.
      void this.errorLog.record({
        source: 'server', level: 'warn', module: 'M06', code: 'PRONUNCIATION_CACHE_WRITE_FAILED',
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return { value, cached: false };
  }

  // ---- operator: corrections ---------------------------------------------------------------

  async listOverrides(filter: { scope?: 'word' | 'line'; lyricsId?: string } = {}): Promise<OverrideRecord[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.scope) {
      params.push(filter.scope);
      where.push(`scope = $${params.length}`);
    }
    if (filter.lyricsId) {
      params.push(filter.lyricsId);
      where.push(`lyrics_id = $${params.length}`);
    }
    const rows = await this.db.query<OverrideRow>(
      `SELECT * FROM pronunciation_overrides ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, id DESC LIMIT 1000`,
      params,
    );
    return rows.map(toOverride);
  }

  /** Add a correction, or replace the one that exists for the same word / line. */
  async saveOverride(input: OverrideInput): Promise<{ record: OverrideRecord; previous: OverrideRecord | null }> {
    const replacement = cleanLine(input.replacement);
    let source = cleanLine(input.source);
    if (input.scope === 'word' && input.language === 'en') source = normalizeEnglishWord(source);
    if (source === '' || replacement === '') throw new AppError('VALIDATION_FAILED', 'Both the original text and its pronunciation are needed', { status: 400, module: 'M06' });
    if (source.length > PRONUNCIATION_LIMITS.maxTextLength || replacement.length > PRONUNCIATION_LIMITS.maxTextLength) {
      throw new AppError('VALIDATION_FAILED', `Texts can be at most ${PRONUNCIATION_LIMITS.maxTextLength} characters long`, { status: 400, module: 'M06' });
    }
    if (input.scope === 'word' && /\s/.test(source)) {
      throw new AppError('VALIDATION_FAILED', 'A word correction is for one word without spaces — use a line correction for more', { status: 400, module: 'M06' });
    }
    const language = input.scope === 'word' ? input.language : '';
    const lyricsId = input.scope === 'line' ? input.lyricsId : '';
    const note = cleanLine(input.note ?? '').slice(0, 200);

    return this.db.tx(async (tx) => {
      const before = await tx.query<OverrideRow>(
        'SELECT * FROM pronunciation_overrides WHERE scope = $1 AND language = $2 AND target = $3 AND lyrics_id = $4 AND source_text = $5',
        [input.scope, language, input.target, lyricsId, source],
      );
      const rows = await tx.query<OverrideRow>(
        `INSERT INTO pronunciation_overrides (scope, language, target, lyrics_id, source_text, replacement, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (scope, language, target, lyrics_id, source_text)
         DO UPDATE SET replacement = EXCLUDED.replacement, note = EXCLUDED.note, updated_at = now()
         RETURNING *`,
        [input.scope, language, input.target, lyricsId, source, replacement, note],
      );
      // Stored conversions that could contain the old text are thrown away.
      if (input.scope === 'line') await tx.query('DELETE FROM pronunciation_cache WHERE lyrics_id = $1 AND target = $2', [lyricsId, input.target]);
      else await tx.query('DELETE FROM pronunciation_cache WHERE target = $1', [input.target]);
      return { record: toOverride(rows[0]!), previous: before[0] ? toOverride(before[0]) : null };
    });
  }

  async removeOverride(id: number): Promise<OverrideRecord | null> {
    return this.db.tx(async (tx) => {
      const rows = await tx.query<OverrideRow>('DELETE FROM pronunciation_overrides WHERE id = $1 RETURNING *', [id]);
      const row = rows[0];
      if (!row) return null;
      if (row.scope === 'line') await tx.query('DELETE FROM pronunciation_cache WHERE lyrics_id = $1 AND target = $2', [row.lyrics_id, row.target]);
      else await tx.query('DELETE FROM pronunciation_cache WHERE target = $1', [row.target]);
      return toOverride(row);
    });
  }

  // ---- suggestions from singers ----------------------------------------------------------

  /** Store a singer's suggestion for one line. Returns false when the same suggestion is already waiting. */
  async suggest(document: LyricsDocument, input: { lineIndex: number; target: TargetScript; suggestion: string }): Promise<{ stored: boolean }> {
    const line = document.lines[input.lineIndex];
    const original = line ? readLine(line.text, document.language).plain : '';
    if (!line || original.trim() === '') throw new AppError('VALIDATION_FAILED', 'That line has no words', { status: 400, module: 'M06' });
    const suggestion = cleanLine(input.suggestion);
    if (suggestion === '' || suggestion.length > PRONUNCIATION_LIMITS.maxTextLength) {
      throw new AppError('VALIDATION_FAILED', `A suggestion needs 1 to ${PRONUNCIATION_LIMITS.maxTextLength} characters`, { status: 400, module: 'M06' });
    }
    const { value } = await this.forLyrics(document, input.target);
    if (value.support.level !== 'supported' && value.support.level !== 'limited') {
      throw new AppError(PRONUNCIATION_ERRORS.SUGGESTION_REJECTED, 'These lyrics are not converted into that script', { status: 400, module: 'M06' });
    }
    const shown = value.lines[input.lineIndex]?.text ?? '';
    if (suggestion === shown) throw new AppError(PRONUNCIATION_ERRORS.SUGGESTION_REJECTED, 'The suggestion is the same as what is shown', { status: 400, module: 'M06' });

    const same = await this.db.query(
      `SELECT 1 AS ok FROM pronunciation_suggestions WHERE status = 'pending' AND lyrics_id = $1 AND line_index = $2 AND target = $3 AND suggestion = $4 LIMIT 1`,
      [document.id, input.lineIndex, input.target, suggestion],
    );
    if (same.length > 0) return { stored: false };
    const pending = await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM pronunciation_suggestions WHERE status = 'pending'`);
    if ((pending[0]?.n ?? 0) >= PRONUNCIATION_LIMITS.maxPendingSuggestions) {
      throw new AppError(PRONUNCIATION_ERRORS.SUGGESTIONS_FULL, 'Too many suggestions are waiting to be reviewed — please try again later', {
        status: 429, module: 'M06', retryable: true,
      });
    }
    await this.db.query(
      'INSERT INTO pronunciation_suggestions (lyrics_id, line_index, target, original, shown, suggestion) VALUES ($1, $2, $3, $4, $5, $6)',
      [document.id, input.lineIndex, input.target, original, shown, suggestion],
    );
    return { stored: true };
  }

  async listSuggestions(status: SuggestionStatus | 'all' = 'pending', limit = 200): Promise<SuggestionRecord[]> {
    const capped = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows =
      status === 'all'
        ? await this.db.query<SuggestionRow>('SELECT * FROM pronunciation_suggestions ORDER BY created_at DESC, id DESC LIMIT $1', [capped])
        : await this.db.query<SuggestionRow>('SELECT * FROM pronunciation_suggestions WHERE status = $1 ORDER BY created_at DESC, id DESC LIMIT $2', [status, capped]);
    return rows.map(toSuggestion);
  }

  /**
   * Decide a suggestion. Accepting it stores a line correction (the operator may edit the text first),
   * which from then on is shown instead of the converted line.
   */
  async review(id: number, decision: 'accept' | 'reject', replacement?: string): Promise<SuggestionRecord | null> {
    const rows = await this.db.query<SuggestionRow>('SELECT * FROM pronunciation_suggestions WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) return null;
    if (row.status !== 'pending') throw new AppError('CONFLICT', 'This suggestion was already decided', { status: 409, module: 'M06' });
    if (decision === 'accept') {
      await this.saveOverride({
        scope: 'line', lyricsId: row.lyrics_id, target: row.target as TargetScript, source: row.original,
        replacement: replacement === undefined || cleanLine(replacement) === '' ? row.suggestion : replacement,
        note: `suggestion #${row.id}`,
      });
    }
    const updated = await this.db.query<SuggestionRow>(
      `UPDATE pronunciation_suggestions SET status = $2, reviewed_at = now() WHERE id = $1 AND status = 'pending' RETURNING *`,
      [id, decision === 'accept' ? 'accepted' : 'rejected'],
    );
    // Decided suggestions are only kept for reference: old ones go, so the table cannot grow without end.
    await this.db.query(
      `DELETE FROM pronunciation_suggestions WHERE status <> 'pending' AND reviewed_at < now() - interval '${PRONUNCIATION_LIMITS.keepDecidedDays} days'`,
    );
    return updated[0] ? toSuggestion(updated[0]) : toSuggestion(row);
  }

  // ---- operator: try a text, status ------------------------------------------------------

  /** Convert free text (dashboard only — the public API converts registered lyrics, nothing else). */
  async preview(input: { text: string; language: string; target: TargetScript }): Promise<ConvertResult> {
    const lines = input.text.split(/\r?\n/).slice(0, PRONUNCIATION_LIMITS.maxPreviewLines).map((line) => readLine(line, input.language));
    const disabled = await this.disabled();
    const words = await this.wordOverrides(input.target);
    return this.convert(
      { lines: lines.map((line) => (line.readings.length > 0 ? { text: line.plain, readings: line.readings } : line.plain)), language: input.language, target: input.target },
      disabled,
      words.map,
    );
  }

  async adminStatus(): Promise<PronunciationAdminStatus> {
    const [disabled, counts] = await Promise.all([
      this.disabled(),
      this.db.query<{ cache: number; words: number; lines: number; pending: number }>(
        `SELECT (SELECT count(*)::int FROM pronunciation_cache) AS cache,
                (SELECT count(*)::int FROM pronunciation_overrides WHERE scope = 'word') AS words,
                (SELECT count(*)::int FROM pronunciation_overrides WHERE scope = 'line') AS lines,
                (SELECT count(*)::int FROM pronunciation_suggestions WHERE status = 'pending') AS pending`,
      ),
    ]);
    return {
      adapters: ADAPTER_IDS.map((id) => ({
        id, source: ADAPTERS[id].source, target: ADAPTERS[id].target, level: ADAPTERS[id].level, method: ADAPTERS[id].method, enabled: !disabled.includes(id),
      })),
      dictionaries: { ...this.loaded },
      storedConversions: counts[0]?.cache ?? 0,
      wordCorrections: counts[0]?.words ?? 0,
      lineCorrections: counts[0]?.lines ?? 0,
      pendingSuggestions: counts[0]?.pending ?? 0,
    };
  }

  /** Remove every stored conversion (they are made again on demand). */
  async clearCache(): Promise<number> {
    return (await this.db.query('DELETE FROM pronunciation_cache RETURNING key')).length;
  }
}
