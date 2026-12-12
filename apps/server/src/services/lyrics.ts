import { createHash, randomBytes } from 'node:crypto';
import {
  builtinLyrics,
  findBuiltinLyrics,
  isRightsBasis,
  listBuiltinLyrics,
  LYRICS_ERRORS,
  parseLrc,
  PROVIDER_ID_PATTERN,
  providerDocument,
  serializeLrc,
  type LicensedLyricsProvider,
  type LyricLine,
  type LyricsDocument,
  type LyricsMatch,
  type LyricsProviderQuery,
  type RightsBasis,
} from '@gk/lyrics';
import { AppError, isVideoId } from '@gk/shared-types';
import type { Db, Queryable } from '../db';
import type { SettingsService } from './settings';

export interface LyricsLookup {
  lyrics: LyricsDocument | null;
  matchedBy: LyricsMatch | null;
}

export interface LyricsInput {
  title: string;
  artist: string;
  language: string;
  /** LRC text, or plain lines without timing. */
  lrc: string;
  rights: string;
  attribution: string;
  /** The operator states that the service may show these words. Must be exactly true. */
  rightsConfirmed?: unknown;
  /** YouTube video ids these lyrics belong to. */
  videoIds: string[];
}

export interface LyricsSummary {
  id: string;
  title: string;
  artist: string;
  language: string;
  synced: boolean;
  lineCount: number;
  rights: RightsBasis;
  attribution: string;
  videoIds: string[];
  updatedAt: string | null;
}

export interface LyricsDetail extends LyricsSummary {
  lrc: string;
  warnings: string[];
  /** Built-in songs can be read and bound to videos, but not edited. */
  readOnly: boolean;
}

export interface LyricsAdminStatus {
  operatorCount: number;
  builtin: { enabled: boolean; songs: LyricsSummary[] };
  /**
   * The licensed lyrics provider for commercial songs. None ships with the app: connecting one
   * needs a contract (docs/KNOWN_ISSUES.md, X-M05-01). `enabled` is the operator's switch.
   */
  licensedProvider: { configured: boolean; id: string | null; name: string | null; enabled: boolean };
}

export interface LyricsServiceOptions {
  /** The licensed lyrics provider, when one is connected to this server. */
  provider?: LicensedLyricsProvider | null;
  /** Told when the provider fails or answers something that cannot be shown (at most once a minute per kind). */
  onProviderProblem?: (problem: { code: string; message: string }) => void;
  /** How long the provider may take before the singer gets an answer without it. */
  providerTimeoutMs?: number;
  now?: () => number;
}

export const LYRICS_PROVIDER_PROBLEMS = {
  /** The provider threw, or did not answer in time. */
  FAILED: 'LYRICS_PROVIDER_FAILED',
  /** The provider answered lyrics that may not or cannot be shown (no stated right, no credit line, too large …). */
  BAD_ANSWER: 'LYRICS_PROVIDER_BAD_ANSWER',
} as const;

const PROVIDER_PREFIX = 'prov_';
/** What a provider answered is kept in memory only — never in the database — and for this long. */
const PROVIDER_HOLD_MS = 6 * 60 * 60 * 1000;
/** "The provider has no lyrics for this song" is remembered for this long before it is asked again. */
const PROVIDER_MISS_MS = 10 * 60 * 1000;
/** After a failure the provider is left alone for this long (for the same song). */
const PROVIDER_RETRY_MS = 30 * 1000;
const PROVIDER_MAX_HELD = 500;
const PROVIDER_TIMEOUT_MS = 4000;
const PROBLEM_REPORT_EVERY_MS = 60 * 1000;

/** Keep a Map from growing without end: the oldest entries go first. */
function trim<K, V>(map: Map<K, V>, max: number): void {
  for (const key of map.keys()) {
    if (map.size <= max) break;
    map.delete(key);
  }
}

interface LyricsRow {
  [key: string]: unknown;
  id: string;
  title: string;
  artist: string;
  language: string;
  synced: boolean;
  lines: LyricLine[];
  rights: string;
  attribution: string;
  updated_at: Date;
}

const BUILTIN_PREFIX = 'builtin:';

function licenseRequired(message: string): AppError {
  return new AppError(LYRICS_ERRORS.LYRICS_LICENSE_REQUIRED, message, { status: 400, module: 'M05' });
}

function toDocument(row: LyricsRow): LyricsDocument {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    language: row.language,
    synced: row.synced,
    lines: row.lines,
    source: { kind: 'operator', rights: isRightsBasis(row.rights) ? row.rights : 'licensed', attribution: row.attribution },
  };
}

/**
 * M05 — where lyrics come from, in this order:
 *  1. lyrics the operator bound to the video (their own registered lyrics, or a built-in song);
 *  2. the licensed lyrics provider, when one is connected (none ships with the app: X-M05-01);
 *  3. built-in public-domain songs recognised by the title.
 * Only documents with a recorded right to show the words exist here (work order §7.3).
 */
export class LyricsService {
  private readonly provider: LicensedLyricsProvider | null;
  private readonly now: () => number;
  /** Lyrics the provider answered, by document id. */
  private readonly held = new Map<string, { document: LyricsDocument; until: number }>();
  /** What the provider answered for a song: a document id, or null for "none". */
  private readonly asked = new Map<string, { id: string | null; until: number }>();
  private readonly reported = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly options: LyricsServiceOptions = {},
  ) {
    const provider = options.provider ?? null;
    if (provider && !PROVIDER_ID_PATTERN.test(provider.id)) throw new Error(`Invalid lyrics provider id "${provider.id}"`);
    this.provider = provider;
    this.now = options.now ?? Date.now;
  }

  async find(query: { videoId?: string; title?: string; artist?: string }): Promise<LyricsLookup> {
    const config = await this.settings.get('lyrics.config');
    if (query.videoId) {
      const bound = await this.db.query<{ lyrics_id: string }>('SELECT lyrics_id FROM lyrics_videos WHERE video_id = $1', [query.videoId]);
      const id = bound[0]?.lyrics_id;
      if (id) {
        const lyrics = await this.get(id);
        if (lyrics) return { lyrics, matchedBy: 'video' };
      }
    }
    if (this.provider && config.providerEnabled) {
      const lyrics = await this.askProvider(this.provider, query);
      if (lyrics) return { lyrics, matchedBy: 'provider' };
    }
    if (config.builtinEnabled && query.title) {
      const lyrics = findBuiltinLyrics({ title: query.title, artist: query.artist });
      if (lyrics) return { lyrics, matchedBy: 'title' };
    }
    return { lyrics: null, matchedBy: null };
  }

  /**
   * Ask the provider for a song. Whatever goes wrong here — an error, no answer in time, an
   * answer that may not be shown — the singer simply gets no lyrics from the provider.
   */
  private async askProvider(provider: LicensedLyricsProvider, query: LyricsProviderQuery): Promise<LyricsDocument | null> {
    if (!query.videoId && !query.title) return null;
    const now = this.now();
    const key = `${query.videoId ?? ''}\n${query.title ?? ''}\n${query.artist ?? ''}`;
    const known = this.asked.get(key);
    if (known && known.until > now) {
      if (known.id === null) return null;
      const held = this.held.get(known.id);
      if (held && held.until > now) return held.document;
    }
    const remember = (id: string | null, forMs: number) => {
      this.asked.delete(key);
      this.asked.set(key, { id, until: now + forMs });
      trim(this.asked, PROVIDER_MAX_HELD * 4);
    };

    const timeoutMs = this.options.providerTimeoutMs ?? PROVIDER_TIMEOUT_MS;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer: unknown = await Promise.race([
        provider.find({ videoId: query.videoId, title: query.title, artist: query.artist }, controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
        }),
      ]);
      if (answer === null || answer === undefined) {
        remember(null, PROVIDER_MISS_MS);
        return null;
      }
      const ref = typeof answer === 'object' && typeof (answer as { ref?: unknown }).ref === 'string' ? (answer as { ref: string }).ref : '';
      const id = PROVIDER_PREFIX + createHash('sha256').update(`${provider.id}\n${ref}`).digest('hex').slice(0, 16);
      const result = ref === '' ? ({ ok: false, reason: 'the answer has no id of its own' } as const) : providerDocument(id, answer);
      if (!result.ok) {
        this.reportProviderProblem(LYRICS_PROVIDER_PROBLEMS.BAD_ANSWER, `${provider.id}: ${result.reason}`);
        remember(null, PROVIDER_MISS_MS);
        return null;
      }
      this.held.delete(id);
      this.held.set(id, { document: result.document, until: now + PROVIDER_HOLD_MS });
      trim(this.held, PROVIDER_MAX_HELD);
      remember(id, PROVIDER_HOLD_MS);
      return result.document;
    } catch (error) {
      this.reportProviderProblem(LYRICS_PROVIDER_PROBLEMS.FAILED, `${provider.id}: ${error instanceof Error ? error.message : String(error)}`);
      remember(null, PROVIDER_RETRY_MS);
      return null;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  private reportProviderProblem(code: string, message: string): void {
    const now = this.now();
    if ((this.reported.get(code) ?? -Infinity) + PROBLEM_REPORT_EVERY_MS > now) return;
    this.reported.set(code, now);
    this.options.onProviderProblem?.({ code, message });
  }

  async get(id: string): Promise<LyricsDocument | null> {
    if (id.startsWith(BUILTIN_PREFIX)) {
      return (await this.settings.get('lyrics.config')).builtinEnabled ? builtinLyrics(id) : null;
    }
    if (id.startsWith(PROVIDER_PREFIX)) {
      // Provider lyrics exist only while they are held in memory (and while the provider is switched on).
      const held = this.held.get(id);
      if (!this.provider || !held || held.until <= this.now()) return null;
      return (await this.settings.get('lyrics.config')).providerEnabled ? held.document : null;
    }
    const rows = await this.db.query<LyricsRow>('SELECT * FROM lyrics WHERE id = $1', [id]);
    return rows[0] ? toDocument(rows[0]) : null;
  }

  // ---- operator -----------------------------------------------------------------------------

  async list(): Promise<LyricsSummary[]> {
    const [rows, bindings] = await Promise.all([
      this.db.query<LyricsRow>('SELECT * FROM lyrics ORDER BY updated_at DESC, id LIMIT 500'),
      this.bindings(),
    ]);
    return rows.map((row) => this.summary(toDocument(row), bindings, row.updated_at));
  }

  async detail(id: string): Promise<LyricsDetail | null> {
    if (id.startsWith(BUILTIN_PREFIX)) {
      const builtin = builtinLyrics(id);
      if (!builtin) return null;
      return { ...this.summary(builtin, await this.bindings(), null), lrc: serializeLrc({ lines: builtin.lines }), warnings: [], readOnly: true };
    }
    const rows = await this.db.query<LyricsRow>('SELECT * FROM lyrics WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) return null;
    const document = toDocument(row);
    return { ...this.summary(document, await this.bindings(), row.updated_at), lrc: serializeLrc({ lines: document.lines }), warnings: [], readOnly: false };
  }

  async adminStatus(): Promise<LyricsAdminStatus> {
    const [count, config, bindings] = await Promise.all([
      this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM lyrics'),
      this.settings.get('lyrics.config'),
      this.bindings(),
    ]);
    return {
      operatorCount: count[0]?.n ?? 0,
      builtin: { enabled: config.builtinEnabled, songs: listBuiltinLyrics().map((document) => this.summary(document, bindings, null)) },
      licensedProvider: this.provider
        ? { configured: true, id: this.provider.id, name: this.provider.name, enabled: config.providerEnabled }
        : { configured: false, id: null, name: null, enabled: config.providerEnabled },
    };
  }

  async create(input: LyricsInput): Promise<LyricsDetail> {
    const checked = this.check(input);
    const id = `lyr_${randomBytes(8).toString('hex')}`;
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO lyrics (id, title, artist, language, synced, lines, rights, attribution, rights_confirmed_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, now())`,
        [id, checked.title, checked.artist, checked.language, checked.synced, JSON.stringify(checked.lines), checked.rights, checked.attribution],
      );
      await this.rebind(tx, id, checked.videoIds);
    });
    return { ...(await this.detail(id))!, warnings: checked.warnings };
  }

  async update(id: string, input: LyricsInput): Promise<LyricsDetail | null> {
    const checked = this.check(input);
    const updated = await this.db.tx(async (tx) => {
      const rows = await tx.query(
        `UPDATE lyrics SET title = $2, artist = $3, language = $4, synced = $5, lines = $6::jsonb, rights = $7, attribution = $8,
                           rights_confirmed_at = now(), updated_at = now()
         WHERE id = $1 RETURNING id`,
        [id, checked.title, checked.artist, checked.language, checked.synced, JSON.stringify(checked.lines), checked.rights, checked.attribution],
      );
      if (rows.length === 0) return false;
      await tx.query('DELETE FROM lyrics_videos WHERE lyrics_id = $1', [id]);
      await this.rebind(tx, id, checked.videoIds);
      await tx.query('DELETE FROM pronunciation_cache WHERE lyrics_id = $1', [id]);
      return true;
    });
    if (!updated) return null;
    return { ...(await this.detail(id))!, warnings: checked.warnings };
  }

  async remove(id: string): Promise<boolean> {
    return this.db.tx(async (tx) => {
      const rows = await tx.query('DELETE FROM lyrics WHERE id = $1 RETURNING id', [id]);
      if (rows.length === 0) return false;
      await tx.query('DELETE FROM lyrics_videos WHERE lyrics_id = $1', [id]);
      await tx.query('DELETE FROM pronunciation_cache WHERE lyrics_id = $1', [id]);
      await tx.query("DELETE FROM pronunciation_overrides WHERE scope = 'line' AND lyrics_id = $1", [id]);
      await tx.query('DELETE FROM pronunciation_suggestions WHERE lyrics_id = $1', [id]);
      return true;
    });
  }

  /** Bind a built-in song (or registered lyrics) to a video whose title does not name the song. */
  async bind(videoId: string, lyricsId: string): Promise<boolean> {
    const exists = lyricsId.startsWith(BUILTIN_PREFIX) ? builtinLyrics(lyricsId) !== null : (await this.db.query('SELECT 1 AS ok FROM lyrics WHERE id = $1', [lyricsId])).length > 0;
    if (!exists) return false;
    await this.rebind(this.db, lyricsId, [videoId]);
    return true;
  }

  async unbind(videoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM lyrics_videos WHERE video_id = $1 RETURNING video_id', [videoId])).length > 0;
  }

  private async bindings(): Promise<Map<string, string[]>> {
    const rows = await this.db.query<{ video_id: string; lyrics_id: string }>('SELECT video_id, lyrics_id FROM lyrics_videos ORDER BY video_id');
    const map = new Map<string, string[]>();
    for (const row of rows) map.set(row.lyrics_id, [...(map.get(row.lyrics_id) ?? []), row.video_id]);
    return map;
  }

  private async rebind(db: Queryable, lyricsId: string, videoIds: readonly string[]): Promise<void> {
    for (const videoId of videoIds) {
      // A video has one set of lyrics: binding it again moves it.
      await db.query(
        `INSERT INTO lyrics_videos (video_id, lyrics_id) VALUES ($1, $2)
         ON CONFLICT (video_id) DO UPDATE SET lyrics_id = EXCLUDED.lyrics_id, created_at = now()`,
        [videoId, lyricsId],
      );
    }
  }

  private summary(document: LyricsDocument, bindings: Map<string, string[]>, updatedAt: Date | null): LyricsSummary {
    return {
      id: document.id,
      title: document.title,
      artist: document.artist,
      language: document.language,
      synced: document.synced,
      lineCount: document.lines.filter((line) => line.text !== '').length,
      rights: document.source.rights,
      attribution: document.source.attribution,
      videoIds: bindings.get(document.id) ?? [],
      updatedAt: updatedAt ? updatedAt.toISOString() : null,
    };
  }

  /** Validate what the operator typed. Nothing is stored without a stated right to show the words. */
  private check(input: LyricsInput) {
    if (input.rightsConfirmed !== true) throw licenseRequired('Lyrics can only be stored after you confirm that the service may show them');
    if (!isRightsBasis(input.rights)) throw licenseRequired('Choose why these lyrics may be shown (public domain, licence, own work, open licence)');
    const attribution = input.attribution.trim();
    if (attribution.length < 3) throw licenseRequired('Name the author, licence or provider that is shown with the lyrics');
    const parsed = parseLrc(input.lrc);
    if (!parsed.ok) throw new AppError(LYRICS_ERRORS.LYRICS_INVALID_LRC, parsed.error, { status: 400, module: 'M05' });
    const videoIds = [...new Set(input.videoIds.map((id) => id.trim()).filter(Boolean))];
    const bad = videoIds.find((id) => !isVideoId(id));
    if (bad !== undefined) throw new AppError('VALIDATION_FAILED', `"${bad}" is not a YouTube video id`, { status: 400, module: 'M05' });
    return {
      title: input.title.trim(),
      artist: input.artist.trim(),
      language: input.language.trim().toLowerCase(),
      synced: parsed.value.synced,
      lines: parsed.value.lines,
      warnings: parsed.value.warnings,
      rights: input.rights,
      attribution,
      videoIds,
    };
  }
}
