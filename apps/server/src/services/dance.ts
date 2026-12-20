import { randomBytes } from 'node:crypto';
import { coverageOf, coveredShare, DANCE_ERRORS, decodeLearned, encodeLearned, learnedCoverage, LEARNED_LIMITS, parseChoreography, readLearnedQuality, resolveSupport, type LearnedQuality, type Choreography, type ChoreographyCoverage, type DanceInfo, type StoredLearnedDance } from '@gk/dance-coach';
import { danceTitleWords, parseSongInfo, scoreSongMatch, toVideo, type NameAliases, type RawVideo } from '@gk/search';
import { AppError, isVideoId, squashText, type Video } from '@gk/shared-types';
import type { Db, Queryable } from '../db';
import type { SettingsService } from './settings';

export interface ChoreographyInput {
  title: string;
  artist: string;
  /** The choreography document as typed by the operator (checked here). */
  document: unknown;
  /** Why the service may use this choreography: who made it, or which licence covers it. */
  rightsNote: string;
  /** The operator states that the service may use it. Must be exactly true. */
  rightsConfirmed?: unknown;
  videoIds: string[];
}

export interface ChoreographySummary {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  sections: number;
  customMoves: number;
  coverage: ChoreographyCoverage;
  /** Share of the song with moves, 0 – 1. */
  covered: number;
  rightsNote: string;
  videoIds: string[];
  updatedAt: string;
}

export interface ChoreographyDetail extends ChoreographySummary {
  document: Choreography;
}

/** D-105 — why the visitors' list shows a learned song's ordinary backing track or not. */
export type ListingReason =
  | 'standard_shown'
  | 'not_in_catalogue'
  | 'no_standard'
  | 'standard_other_song'
  | 'standard_gone'
  | 'standard_not_embeddable'
  | 'standard_live'
  | 'standard_blocked';
export interface ListingCheck {
  /** A noraebang video that found the dance video. */
  songVideoId: string;
  /** Its version in the review catalogue (null: not in it). */
  version: string | null;
  /** The ordinary backing track of the same song in the same channel, if the catalogue has one. */
  standardVideoId: string | null;
  reason: ListingReason;
}

/** D-110 — a noraebang song that a dance video's title names, with its videos to link. */
export interface SongMatch {
  songTitle: string;
  artist: string;
  /** Higher is surer: the letters of the song's name found, plus 10 when the singer was found too. */
  score: number;
  artistFound: boolean;
  /** One noraebang video of the song per channel (the ordinary backing track first). */
  videos: Array<{ videoId: string; title: string; channelTitle: string }>;
}

export const SONG_LINKS_MAX = 10;
export const LINK_OFFSET_MAX = 120;

export interface SongLink {
  songVideoId: string;
  offsetSec: number;
  /** Found by the automatic learning (not confirmed by the operator). */
  auto: boolean;
  title: string;
}

export interface LearnedSummary {
  /** The dance video it was learned from; every noraebang video that finds it uses it (D-101). */
  danceVideoId: string;
  /** Its title as the operator saw it (may be empty). */
  title: string;
  seconds: number;
  /** Share of the frames in which the dancer was seen. */
  coverage: number;
  learnedAt: string;
  /** How steady the learning was (D-105); null for what was learned before it was measured. */
  quality: LearnedQuality | null;
}

/** A song to learn next (D-102): sung often here, with a dance video found and not yet tried. */
export interface LearnQueueItem {
  songVideoId: string;
  danceVideoId: string;
  title: string;
  /** Times the song was played (all countries, as reported by the players). */
  plays: number;
  /** By one of the singers learned first (D-103). */
  priority: boolean;
  /**
   * D-107: every dance video of the song not tried yet, `danceVideoId` first; the automatic
   * learning counts the dancers in each and learns the one with the fewest. `solo`: found by the
   * search for one person dancing it.
   */
  candidates: Array<{ videoId: string; title: string; solo: boolean }>;
}

export interface LearnQueue {
  items: LearnQueueItem[];
  /** Songs sung here whose dance video has not been looked for yet (looking costs search quota). */
  notLookedUp: string[];
}

export const LEARN_ATTEMPT_STATUSES = ['review', 'skipped'] as const;
export type LearnAttemptStatus = (typeof LEARN_ATTEMPT_STATUSES)[number];
// D-109: 'camera_cuts' — the video cut between camera angles too often to be learned.
export const LEARN_ATTEMPT_REASONS = ['low_coverage', 'unsteady', 'camera_cuts', 'no_dancer', 'unplayable', 'too_long', 'operator'] as const;
export type LearnAttemptReason = (typeof LEARN_ATTEMPT_REASONS)[number];

export interface LearnAttempt {
  danceVideoId: string;
  songVideoId: string;
  title: string;
  status: LearnAttemptStatus;
  reason: LearnAttemptReason;
  coverage: number;
  triedAt: string;
}

export interface BlockedVideo {
  videoId: string;
  note: string;
  createdAt: string;
}

interface ChoreographyRow {
  [key: string]: unknown;
  id: string;
  title: string;
  artist: string;
  document: unknown;
  rights_note: string;
  updated_at: Date;
}

const invalid = (code: string, message: string, status = 400, details?: unknown) => new AppError(code, message, { status, module: 'M12', details });

/**
 * M12 — choreography registered by the operator, and what each song supports (work order §14.4).
 * Nothing here is generated from a video: a song without registered choreography gets the
 * practice routine, or nothing when the operator switched that off.
 */
export class DanceService {
  constructor(
    private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  /** What the dance coach can offer for a video. */
  async forVideo(videoId: string): Promise<DanceInfo> {
    const [config, blocked, rows] = await Promise.all([
      this.settings.get('dance.config'),
      this.db.query('SELECT 1 AS ok FROM dance_blocked_videos WHERE video_id = $1', [videoId]),
      this.db.query<ChoreographyRow>(
        'SELECT c.* FROM choreography_videos v JOIN choreographies c ON c.id = v.choreography_id WHERE v.video_id = $1',
        [videoId],
      ),
    ]);
    if (blocked.length > 0) return { support: 'none', choreography: null, learned: false };
    // D-104: learned choreography comes first; with "learned only" (the default) it is the only thing danced.
    if ((await this.learnedAmong([videoId])).has(videoId)) return { support: 'full', choreography: null, learned: true, learnedOffsetSec: await this.learnedOffset(videoId) };
    if (config.learnedOnly) return { support: 'none', choreography: null, learned: false };
    const row = rows[0];
    // A stored document was valid when it was saved; one that no longer is (the move library changed) is not sent.
    const parsed = row ? parseChoreography(row.document) : null;
    const document = parsed?.ok ? parsed.value : null;
    return {
      support: resolveSupport({ coverage: document ? coverageOf(document) : null, basicPractice: config.basicPractice }),
      choreography: row && document ? { id: row.id, title: row.title, artist: row.artist, document } : null,
      learned: false,
    };
  }

  async list(): Promise<ChoreographySummary[]> {
    const [rows, bindings] = await Promise.all([this.db.query<ChoreographyRow>('SELECT * FROM choreographies ORDER BY updated_at DESC, id LIMIT 500'), this.bindings()]);
    return rows.flatMap((row) => {
      const detail = this.toDetail(row, bindings);
      if (!detail) return [];
      const { document: _document, ...summary } = detail;
      return [summary];
    });
  }

  async detail(id: string): Promise<ChoreographyDetail | null> {
    const rows = await this.db.query<ChoreographyRow>('SELECT * FROM choreographies WHERE id = $1', [id]);
    return rows[0] ? this.toDetail(rows[0], await this.bindings()) : null;
  }

  async create(input: ChoreographyInput): Promise<ChoreographyDetail> {
    const checked = this.check(input);
    const id = `cho_${randomBytes(8).toString('hex')}`;
    await this.db.tx(async (tx) => {
      await this.assertVideosFree(tx, checked.videoIds, id);
      await tx.query(
        'INSERT INTO choreographies (id, title, artist, document, rights_note, rights_confirmed_at) VALUES ($1, $2, $3, $4::jsonb, $5, now())',
        [id, checked.title, checked.artist, JSON.stringify(checked.document), checked.rightsNote],
      );
      await this.bind(tx, id, checked.videoIds);
    });
    return (await this.detail(id))!;
  }

  async update(id: string, input: ChoreographyInput): Promise<ChoreographyDetail | null> {
    const checked = this.check(input);
    const updated = await this.db.tx(async (tx) => {
      await this.assertVideosFree(tx, checked.videoIds, id);
      const rows = await tx.query(
        'UPDATE choreographies SET title = $2, artist = $3, document = $4::jsonb, rights_note = $5, rights_confirmed_at = now(), updated_at = now() WHERE id = $1 RETURNING id',
        [id, checked.title, checked.artist, JSON.stringify(checked.document), checked.rightsNote],
      );
      if (rows.length === 0) return false;
      await tx.query('DELETE FROM choreography_videos WHERE choreography_id = $1', [id]);
      await this.bind(tx, id, checked.videoIds);
      return true;
    });
    return updated ? this.detail(id) : null;
  }

  // ---- Learned from a dance video (D-100) ----------------------------------------------------

  /**
   * The learned choreography for a video, in its stored form, or null: the video's own when it is
   * a dance video that was learned, otherwise that of the first dance video found for it (the
   * links the dance video search keeps, D-095) that was learned. Nothing is searched here.
   */
  async learned(videoId: string): Promise<StoredLearnedDance | null> {
    const order = await this.learnedOrder(videoId);
    const rows = await this.db.query<{ dance_video_id: string; data: unknown }>('SELECT dance_video_id, data FROM learned_choreography WHERE dance_video_id = ANY($1::text[])', [order]);
    for (const id of order) {
      const row = rows.find((candidate) => candidate.dance_video_id === id);
      const dance = row ? decodeLearned(row.data) : null;
      if (dance) return encodeLearned(dance);
    }
    return null;
  }

  /** The dance videos whose learned moves this video may use, first choice first (itself, then the links). */
  private async learnedOrder(videoId: string): Promise<string[]> {
    // D-105: then those found for the same song's other versions in the same channel (an ordinary
    // backing track uses what was learned for its melody-removed video, and the other way round).
    // D-110: the songs the operator confirmed come first, then those the search found (in order).
    const links = await this.db.query<{ dance_video_id: string | null }>(
      `SELECT dance_video_id FROM (
         SELECT d.dance_video_id, d.confirmed, 0 AS sibling, true AS standard, '' AS other, d.n FROM dance_links d WHERE d.video_id = $1
         UNION ALL
         SELECT d.dance_video_id, d.confirmed, 1, o.version = 'standard', o.video_id, d.n
           FROM review_videos r JOIN review_videos o ON o.song_key = r.song_key AND o.video_id <> r.video_id
           JOIN dance_links d ON d.video_id = o.video_id
          WHERE r.video_id = $1 AND r.song_key <> '') AS l
       ORDER BY confirmed DESC, sibling, standard DESC, other, n`,
      [videoId],
    );
    const order = [videoId];
    for (const link of links) {
      const id = link.dance_video_id;
      if (typeof id === 'string' && isVideoId(id) && !order.includes(id)) order.push(id);
    }
    return order;
  }

  /**
   * Where the learned moves start against this noraebang video, in seconds: the value the operator
   * set for the pair (this video, or else another version of the same song in the same channel);
   * 0 when none was set. A visitor's own shift is added to it.
   */
  async learnedOffset(videoId: string): Promise<number> {
    const order = await this.learnedOrder(videoId);
    const learned = await this.db.query<{ dance_video_id: string }>('SELECT dance_video_id FROM learned_choreography WHERE dance_video_id = ANY($1::text[])', [order]);
    const source = order.find((id) => learned.some((row) => row.dance_video_id === id));
    if (!source) return 0;
    const rows = await this.db.query<{ offset_sec: number }>(
      `SELECT s.offset_sec FROM learned_song_links s
        WHERE s.dance_video_id = $2
          AND (s.song_video_id = $1 OR s.song_video_id IN (SELECT o.video_id FROM review_videos r JOIN review_videos o ON o.song_key = r.song_key WHERE r.video_id = $1 AND r.song_key <> ''))
        ORDER BY (s.song_video_id = $1) DESC, (s.offset_sec <> 0) DESC, s.auto, s.linked_at LIMIT 1`,
      [videoId, source],
    );
    return rows[0] ? Math.round(rows[0].offset_sec * 10) / 10 : 0;
  }

  /** Sets where the learned moves start against one linked noraebang video (seconds, at most ±120). */
  async setLinkOffset(danceVideoId: string, songVideoId: string, offsetSec: number): Promise<boolean> {
    const value = Math.round(Math.max(-LINK_OFFSET_MAX, Math.min(LINK_OFFSET_MAX, offsetSec)) * 10) / 10;
    const rows = await this.db.query('UPDATE learned_song_links SET offset_sec = $3 WHERE dance_video_id = $1 AND song_video_id = $2 RETURNING song_video_id', [danceVideoId, songVideoId, value]);
    return rows.length > 0;
  }

  /**
   * Which of these videos have learned choreography (D-104: the "dance" mark on songs): their own,
   * or that of a dance video found for them. Nothing is searched here.
   */
  async learnedAmong(videoIds: readonly string[]): Promise<Set<string>> {
    const ids = [...new Set(videoIds.filter((id) => isVideoId(id)))];
    if (ids.length === 0) return new Set();
    const rows = await this.db.query<{ id: string }>(
      `SELECT v.id FROM unnest($1::text[]) AS v(id)
        WHERE EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = v.id)
           OR EXISTS (
             SELECT 1 FROM dance_links k
               JOIN learned_choreography l ON l.dance_video_id = k.dance_video_id
              WHERE k.video_id = v.id
                 OR k.video_id IN (SELECT o.video_id FROM review_videos r JOIN review_videos o ON o.song_key = r.song_key WHERE r.video_id = v.id AND r.song_key <> ''))`,
      [ids],
    );
    return new Set(rows.map((row) => row.id));
  }

  /**
   * D-105 — the songs the coach can dance, for the visitors' list: noraebang videos of the
   * registered channels (the review engine's catalogue, still online and playable in a player)
   * that found a dance video that was learned. One video per song (the ordinary backing track of
   * the best-ranked channel first), the most recently learned first. Nothing is searched.
   */
  async learnedSongs(limit = 100): Promise<Video[]> {
    const rows = await this.db.query<{ video_id: string; title: string; channel_id: string; channel_title: string | null; duration_sec: number | null; song_key: string; version: string; rank: number; learned_at: Date }>(
      // A song is learned when any of its versions in a channel found a learned dance video; every
      // version of it in that channel can then be offered (the coach uses the same, see learned()).
      `WITH learned_keys AS (
         SELECT COALESCE(NULLIF(r.song_key, ''), 'video:' || r.video_id) AS key, max(l.learned_at) AS learned_at
           FROM dance_links k
           JOIN learned_choreography l ON l.dance_video_id = k.dance_video_id
           JOIN review_videos r ON r.video_id = k.video_id
          GROUP BY 1)
       SELECT r.video_id, r.title, r.channel_id, ch.title AS channel_title, r.duration_sec, r.song_key, r.version, r.rank, lk.learned_at
         FROM learned_keys lk
         JOIN review_videos r ON COALESCE(NULLIF(r.song_key, ''), 'video:' || r.video_id) = lk.key
         LEFT JOIN review_channels ch ON ch.channel_id = r.channel_id
        WHERE r.gone_at IS NULL AND r.embeddable IS NOT FALSE AND r.live = false
          AND NOT EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = r.video_id)`,
    );
    const ordered = rows.sort(
      (a, b) =>
        b.learned_at.getTime() - a.learned_at.getTime() ||
        (a.version === 'standard' ? 0 : 1) - (b.version === 'standard' ? 0 : 1) ||
        a.rank - b.rank ||
        a.video_id.localeCompare(b.video_id),
    );
    const songs = new Set<string>();
    const out: Video[] = [];
    for (const row of ordered) {
      // The same song in several channels or versions: one entry.
      const song = row.song_key ? row.song_key.split('|').slice(1).join('|') : `video:${row.video_id}`;
      if (songs.has(song)) continue;
      songs.add(song);
      const raw: RawVideo = { videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title ?? '', durationSec: row.duration_sec, embeddable: true, blockedIn: null, allowedIn: null, viewCount: null, live: false };
      out.push(toVideo(raw, undefined, { trustedChannels: [] }));
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * D-105 — for the operator: for every learned dance video, the noraebang videos that found it
   * and why the visitors' list shows (or does not show) the song's ordinary backing track.
   * Read from the review catalogue only; nothing is searched.
   */
  async learnedListing(): Promise<Record<string, ListingCheck[]>> {
    type Other = { videoId: string; version: string; sameKey: boolean; gone: boolean; embeddable: boolean | null; live: boolean; blocked: boolean };
    const rows = await this.db.query<{ dance: string; video_id: string; listed: boolean; version: string | null; song_key: string | null; others: Other[] | null }>(
      `WITH links AS (
         SELECT DISTINCT k.dance_video_id AS dance, k.video_id
           FROM dance_links k
           JOIN learned_choreography l ON l.dance_video_id = k.dance_video_id)
       SELECT links.dance, links.video_id, r.video_id IS NOT NULL AS listed, r.version, r.song_key,
              (SELECT json_agg(json_build_object('videoId', o.video_id, 'version', o.version, 'sameKey', r.song_key <> '' AND o.song_key = r.song_key,
                        'gone', o.gone_at IS NOT NULL, 'embeddable', o.embeddable, 'live', o.live,
                        'blocked', EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = o.video_id)))
                 FROM review_videos o
                WHERE o.channel_id = r.channel_id
                  AND ((r.song_key <> '' AND o.song_key = r.song_key) OR (r.catalog <> '' AND o.catalog = r.catalog))) AS others
         FROM links LEFT JOIN review_videos r ON r.video_id = links.video_id
        ORDER BY links.dance, links.video_id`,
    );
    const out: Record<string, ListingCheck[]> = {};
    for (const row of rows) {
      const versions = row.others ?? [];
      const standards = versions.filter((o) => o.version === 'standard');
      const usable = (o: Other) => !o.gone && o.embeddable !== false && !o.live && !o.blocked;
      const keyed = standards.filter((o) => o.sameKey);
      const best = keyed.find(usable) ?? keyed[0] ?? standards[0] ?? null;
      let reason: ListingReason;
      if (!row.listed) reason = 'not_in_catalogue';
      else if (!best) reason = 'no_standard';
      else if (!best.sameKey) reason = 'standard_other_song';
      else if (best.gone) reason = 'standard_gone';
      else if (best.embeddable === false) reason = 'standard_not_embeddable';
      else if (best.live) reason = 'standard_live';
      else if (best.blocked) reason = 'standard_blocked';
      else reason = 'standard_shown';
      (out[row.dance] ??= []).push({ songVideoId: row.video_id, version: row.version, standardVideoId: best?.videoId ?? null, reason });
    }
    return out;
  }

  async learnedList(): Promise<LearnedSummary[]> {
    const rows = await this.db.query<{ dance_video_id: string; title: string; frames: number; coverage: number; learned_at: Date; quality: unknown }>(
      "SELECT dance_video_id, title, frames, coverage, learned_at, data->'quality' AS quality FROM learned_choreography ORDER BY learned_at DESC LIMIT 500",
    );
    return rows.map((row) => ({
      danceVideoId: row.dance_video_id,
      title: row.title,
      seconds: row.frames / 10,
      coverage: Math.round(row.coverage * 1000) / 1000,
      learnedAt: row.learned_at.toISOString(),
      quality: readLearnedQuality(row.quality) ?? null,
    }));
  }

  /**
   * D-110 — the songs of the review catalogue that a dance video's title names, surest first (at
   * most `limit`). Read from the catalogue only; the title is the provider's, read by the caller.
   */
  async songsForDance(danceTitle: string, limit = 5, aliases: NameAliases = []): Promise<SongMatch[]> {
    const words = danceTitleWords(danceTitle, aliases);
    if (words.length === 0) return [];
    const patterns = words.map((word) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const rows = await this.db.query<{ video_id: string; title: string; channel_id: string; channel_title: string | null; song_key: string; version: string; rank: number }>(
      `SELECT r.video_id, r.title, r.channel_id, ch.title AS channel_title, r.song_key, r.version, r.rank
         FROM review_videos r LEFT JOIN review_channels ch ON ch.channel_id = r.channel_id
        WHERE r.gone_at IS NULL AND r.embeddable IS NOT FALSE AND r.live = false AND r.song_key <> ''
          AND r.title ILIKE ANY($1::text[])
          AND NOT EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = r.video_id)
        ORDER BY (SELECT count(*) FROM unnest($1::text[]) AS p(pattern) WHERE r.title ILIKE p.pattern) DESC, r.rank, r.video_id
        LIMIT 5000`,
      [patterns],
    );
    type Group = SongMatch & { picks: Map<string, { videoId: string; title: string; channelTitle: string; standard: boolean; rank: number }> };
    const groups = new Map<string, Group>();
    const rejected = new Set<string>();
    for (const row of rows) {
      const song = row.song_key.split('|').slice(1).join('|');
      if (rejected.has(song)) continue;
      let group = groups.get(song);
      if (!group) {
        const info = parseSongInfo(row.title, row.channel_title ?? '');
        const score = scoreSongMatch(danceTitle, info, aliases);
        if (!score) {
          rejected.add(song);
          continue;
        }
        group = { songTitle: info.songTitle, artist: info.artist, score: score.score, artistFound: score.artist, videos: [], picks: new Map() };
        groups.set(song, group);
      }
      const pick = group.picks.get(row.channel_id);
      const standard = row.version === 'standard';
      if (!pick || (standard && !pick.standard) || (standard === pick.standard && row.rank < pick.rank)) {
        group.picks.set(row.channel_id, { videoId: row.video_id, title: row.title, channelTitle: row.channel_title ?? '', standard, rank: row.rank });
      }
    }
    return [...groups.values()]
      .sort((a, b) => b.score - a.score || b.picks.size - a.picks.size || a.songTitle.localeCompare(b.songTitle))
      .slice(0, limit)
      .map(({ picks, ...match }) => ({
        ...match,
        videos: [...picks.values()]
          .sort((a, b) => Number(b.standard) - Number(a.standard) || a.rank - b.rank)
          .slice(0, SONG_LINKS_MAX)
          .map(({ videoId, title, channelTitle }) => ({ videoId, title, channelTitle })),
      }));
  }

  /**
   * D-110 — the noraebang videos linked to a learned dance video (added to those kept). `auto`: found
   * by the automatic learning, not confirmed by the operator (kept all the same: the search results
   * they came from are deleted after 29 days, D-095).
   */
  async linkSongs(danceVideoId: string, songVideoIds: readonly string[], auto = false): Promise<number> {
    const ids = [...new Set(songVideoIds.filter((id) => isVideoId(id) && id !== danceVideoId))].slice(0, SONG_LINKS_MAX);
    if (ids.length === 0) return 0;
    const rows = await this.db.query<{ song_video_id: string }>(
      `INSERT INTO learned_song_links (dance_video_id, song_video_id, auto)
       SELECT $1, id, $3 FROM unnest($2::text[]) AS v(id) WHERE EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = $1)
       ON CONFLICT (dance_video_id, song_video_id) DO UPDATE SET auto = learned_song_links.auto AND EXCLUDED.auto
       RETURNING song_video_id`,
      [danceVideoId, ids, auto],
    );
    return rows.length;
  }

  /** The links kept for every learned dance video, with the title the review catalogue has of the noraebang video. */
  async songLinks(): Promise<Record<string, SongLink[]>> {
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string; auto: boolean; offset_sec: number; title: string | null }>(
      `SELECT s.dance_video_id, s.song_video_id, s.auto, s.offset_sec, r.title
         FROM learned_song_links s LEFT JOIN review_videos r ON r.video_id = s.song_video_id
        ORDER BY s.dance_video_id, s.auto, s.linked_at, s.song_video_id`,
    );
    const out: Record<string, SongLink[]> = {};
    for (const row of rows) (out[row.dance_video_id] ??= []).push({ songVideoId: row.song_video_id, auto: row.auto, offsetSec: Math.round(row.offset_sec * 10) / 10, title: row.title ?? '' });
    return out;
  }

  /** Cuts one link (a wrong song): what was learned stays. Search results of the song may still find it until they expire. */
  async unlinkSong(danceVideoId: string, songVideoId: string): Promise<boolean> {
    const rows = await this.db.query('DELETE FROM learned_song_links WHERE dance_video_id = $1 AND song_video_id = $2 RETURNING song_video_id', [danceVideoId, songVideoId]);
    return rows.length > 0;
  }

  /** Stores (or replaces) what was learned from a dance video. The document is checked and clamped first. */
  async saveLearned(danceVideoId: string, document: unknown, title = ''): Promise<LearnedSummary> {
    if (!isVideoId(danceVideoId)) throw invalid('VALIDATION_ERROR', 'invalid video id');
    const dance = decodeLearned(document);
    if (!dance) throw invalid('VALIDATION_ERROR', 'The learned choreography is not well formed');
    if (dance.sourceVideoId !== danceVideoId) throw invalid('VALIDATION_ERROR', 'The learned choreography is of another dance video');
    const stored = encodeLearned(dance);
    const json = JSON.stringify(stored);
    if (json.length > LEARNED_LIMITS.maxBytes) throw invalid('VALIDATION_ERROR', 'The learned choreography is too large', 413);
    const coverage = learnedCoverage(dance);
    const name = title.trim().slice(0, 200);
    const rows = await this.db.query<{ learned_at: Date }>(
      `INSERT INTO learned_choreography (dance_video_id, title, data, frames, coverage, learned_at) VALUES ($1, $2, $3::jsonb, $4, $5, now())
       ON CONFLICT (dance_video_id) DO UPDATE SET title = EXCLUDED.title, data = EXCLUDED.data, frames = EXCLUDED.frames, coverage = EXCLUDED.coverage, learned_at = now()
       RETURNING learned_at`,
      [danceVideoId, name, json, dance.frames.length, coverage],
    );
    await this.db.query('DELETE FROM learn_attempts WHERE dance_video_id = $1', [danceVideoId]);
    return { danceVideoId, title: name, seconds: dance.frames.length / 10, coverage: Math.round(coverage * 1000) / 1000, learnedAt: rows[0]!.learned_at.toISOString(), quality: dance.quality ?? null };
  }

  /**
   * The songs to learn next (D-102), most sung first. A song is passed over when one of its dance
   * videos was learned, and a dance video already learned or tried is not offered again (many
   * noraebang videos share one dance video).
   */
  async learnQueue(limit = 20, priorityArtists: readonly string[] = []): Promise<LearnQueue> {
    type Row = { video_id: string; plays: number; song_key: string; candidates: unknown; found: boolean | null; solo_searched: boolean | null };
    // Songs sung here, most sung first; the singer comes from the title as the review engine read it.
    const sungRows = await this.db.query<{ video_id: string; plays: string | number; song_key: string | null; candidates: unknown; found: boolean | null; solo_searched: boolean | null }>(
      `WITH plays AS (
         SELECT video_id, SUM(ok_count) AS plays FROM playback_reports GROUP BY video_id HAVING SUM(ok_count) > 0
       )
       SELECT p.video_id, p.plays, r.song_key, l.candidates, l.found, l.solo_searched
       FROM plays p LEFT JOIN dance_video_links l ON l.video_id = p.video_id LEFT JOIN review_videos r ON r.video_id = p.video_id
       ORDER BY p.plays DESC, p.video_id LIMIT 2000`,
    );
    const sung: Row[] = sungRows.map((row) => ({ ...row, plays: Number(row.plays), song_key: row.song_key ?? '' }));
    // D-103: the songs of the singers learned first come first: sung ones, then the rest of their
    // songs in the registered noraebang channels (ordinary backing tracks, still online).
    const names = priorityArtists.map((name) => squashText(name)).filter((name) => name.length >= 2);
    const byPriority = (songKey: string): boolean => {
      const artist = songKey.split('|')[2] ?? '';
      return artist !== '' && names.some((name) => artist === name || (name.length >= 4 && artist.includes(name)));
    };
    let catalogue: Row[] = [];
    if (names.length > 0) {
      const rows = await this.db.query<{ video_id: string; song_key: string; candidates: unknown; found: boolean | null; solo_searched: boolean | null }>(
        `SELECT r.video_id, r.song_key, l.candidates, l.found, l.solo_searched FROM review_videos r LEFT JOIN dance_video_links l ON l.video_id = r.video_id
         WHERE r.gone_at IS NULL AND r.version = 'standard' AND r.song_key <> '' AND r.blocked_in = ''
         ORDER BY r.rank, r.video_id LIMIT 20000`,
      );
      catalogue = rows.filter((row) => byPriority(row.song_key)).map((row) => ({ ...row, plays: 0 }));
    }
    const ordered = [...sung.filter((row) => byPriority(row.song_key)), ...catalogue, ...sung.filter((row) => !byPriority(row.song_key))];

    const done = new Set(
      (await this.db.query<{ id: string }>('SELECT dance_video_id AS id FROM learned_choreography UNION SELECT dance_video_id AS id FROM learn_attempts')).map((row) => row.id),
    );
    const learned = new Set((await this.db.query<{ id: string }>('SELECT dance_video_id AS id FROM learned_choreography')).map((row) => row.id));
    // D-110: a song the operator linked to a learned dance video is learned, whatever was found for it.
    const linked = new Set(
      (
        await this.db.query<{ video_id: string; song_key: string | null }>(
          'SELECT s.song_video_id AS video_id, r.song_key FROM learned_song_links s LEFT JOIN review_videos r ON r.video_id = s.song_video_id',
        )
      ).flatMap((row) => [row.video_id, ...(row.song_key ? [row.song_key.split('|').slice(1).join('|')] : [])]),
    );
    const items: LearnQueueItem[] = [];
    const notLookedUp: string[] = [];
    const offered = new Set<string>();
    const seenVideos = new Set<string>();
    const soloPending = new Set<string>();
    // A song is the same whatever channel sang it: title and singer, without the channel.
    const songOf = (row: Row): string => (row.song_key ? row.song_key.split('|').slice(1).join('|') : `video:${row.video_id}`);
    // A song whose video in another channel already found its dance videos needs no look-up.
    const handledSongs = new Set<string>(ordered.filter((row) => row.found === true && Array.isArray(row.candidates) && row.candidates.length > 0).map(songOf));
    for (const row of ordered) {
      if (seenVideos.has(row.video_id)) continue;
      seenVideos.add(row.video_id);
      const song = songOf(row);
      if (linked.has(row.video_id) || linked.has(song)) continue;
      if (row.found === null || row.found === undefined) {
        if (!handledSongs.has(song) && notLookedUp.length < 50) {
          handledSongs.add(song);
          notLookedUp.push(row.video_id);
        }
        continue;
      }
      const candidates = (Array.isArray(row.candidates) ? row.candidates : [])
        .map((item) => item as { videoId?: unknown; title?: unknown; solo?: unknown } | null)
        .filter((item): item is { videoId: string; title?: unknown; solo?: unknown } => typeof item?.videoId === 'string' && isVideoId(item.videoId));
      if (candidates.some((candidate) => learned.has(candidate.videoId))) continue;
      // D-107: one person dancing the song is looked for before anything of it is learned.
      if (!row.solo_searched) {
        if (notLookedUp.length < 50 && !soloPending.has(song)) {
          soloPending.add(song);
          notLookedUp.push(row.video_id);
        }
        continue;
      }
      if (!row.found || candidates.length === 0 || items.length >= limit) continue;
      const open = candidates.filter((candidate) => !done.has(candidate.videoId) && !offered.has(candidate.videoId));
      if (open.length === 0) continue;
      for (const candidate of open) offered.add(candidate.videoId);
      const title = (candidate: { title?: unknown }) => (typeof candidate.title === 'string' ? candidate.title.slice(0, 200) : '');
      items.push({
        songVideoId: row.video_id,
        danceVideoId: open[0]!.videoId,
        title: title(open[0]!),
        plays: row.plays,
        priority: byPriority(row.song_key),
        candidates: open.map((candidate) => ({ videoId: candidate.videoId, title: title(candidate), solo: candidate.solo === true })),
      });
    }
    return { items, notLookedUp };
  }

  async learnAttempts(): Promise<LearnAttempt[]> {
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string; title: string; status: string; reason: string; coverage: number; tried_at: Date }>(
      'SELECT dance_video_id, song_video_id, title, status, reason, coverage, tried_at FROM learn_attempts ORDER BY tried_at DESC LIMIT 500',
    );
    return rows.map((row) => ({
      danceVideoId: row.dance_video_id,
      songVideoId: row.song_video_id,
      title: row.title,
      status: (LEARN_ATTEMPT_STATUSES as readonly string[]).includes(row.status) ? (row.status as LearnAttemptStatus) : 'review',
      reason: (LEARN_ATTEMPT_REASONS as readonly string[]).includes(row.reason) ? (row.reason as LearnAttemptReason) : 'operator',
      coverage: Math.round(row.coverage * 1000) / 1000,
      triedAt: row.tried_at.toISOString(),
    }));
  }

  async recordAttempt(attempt: Omit<LearnAttempt, 'triedAt'>): Promise<void> {
    if (!isVideoId(attempt.danceVideoId)) throw invalid('VALIDATION_ERROR', 'invalid video id');
    await this.db.query(
      `INSERT INTO learn_attempts (dance_video_id, song_video_id, title, status, reason, coverage, tried_at) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (dance_video_id) DO UPDATE SET song_video_id = EXCLUDED.song_video_id, title = EXCLUDED.title, status = EXCLUDED.status,
         reason = EXCLUDED.reason, coverage = EXCLUDED.coverage, tried_at = now()`,
      [attempt.danceVideoId, attempt.songVideoId, attempt.title.trim().slice(0, 200), attempt.status, attempt.reason, Math.min(1, Math.max(0, attempt.coverage))],
    );
  }

  /** Forgets an attempt: the dance video is offered again. */
  async removeAttempt(danceVideoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM learn_attempts WHERE dance_video_id = $1 RETURNING dance_video_id', [danceVideoId])).length > 0;
  }

  async removeLearned(danceVideoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM learned_choreography WHERE dance_video_id = $1 RETURNING dance_video_id', [danceVideoId])).length > 0;
  }

  async remove(id: string): Promise<boolean> {
    return this.db.tx(async (tx) => {
      const rows = await tx.query('DELETE FROM choreographies WHERE id = $1 RETURNING id', [id]);
      if (rows.length === 0) return false;
      await tx.query('DELETE FROM choreography_videos WHERE choreography_id = $1', [id]);
      return true;
    });
  }

  // ---- videos without dance coach ---------------------------------------------------------------

  async blocked(): Promise<BlockedVideo[]> {
    const rows = await this.db.query<{ video_id: string; note: string; created_at: Date }>('SELECT * FROM dance_blocked_videos ORDER BY created_at DESC, video_id LIMIT 1000');
    return rows.map((row) => ({ videoId: row.video_id, note: row.note, createdAt: row.created_at.toISOString() }));
  }

  async block(videoId: string, note: string): Promise<void> {
    await this.db.query('INSERT INTO dance_blocked_videos (video_id, note) VALUES ($1, $2) ON CONFLICT (video_id) DO UPDATE SET note = EXCLUDED.note', [videoId, note]);
  }

  async unblock(videoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM dance_blocked_videos WHERE video_id = $1 RETURNING video_id', [videoId])).length > 0;
  }

  // -----------------------------------------------------------------------------------------------

  private toDetail(row: ChoreographyRow, bindings: Map<string, string[]>): ChoreographyDetail | null {
    const parsed = parseChoreography(row.document);
    if (!parsed.ok) return null;
    const document = parsed.value;
    return {
      id: row.id,
      title: row.title,
      artist: row.artist,
      bpm: document.bpm,
      sections: document.sections.length,
      customMoves: document.customMoves.length,
      coverage: coverageOf(document),
      covered: Math.round(coveredShare(document) * 1000) / 1000,
      rightsNote: row.rights_note,
      videoIds: bindings.get(row.id) ?? [],
      updatedAt: row.updated_at.toISOString(),
      document,
    };
  }

  private async bindings(): Promise<Map<string, string[]>> {
    const rows = await this.db.query<{ video_id: string; choreography_id: string }>('SELECT video_id, choreography_id FROM choreography_videos ORDER BY video_id');
    const map = new Map<string, string[]>();
    for (const row of rows) map.set(row.choreography_id, [...(map.get(row.choreography_id) ?? []), row.video_id]);
    return map;
  }

  private async bind(db: Queryable, id: string, videoIds: readonly string[]): Promise<void> {
    for (const videoId of videoIds) await db.query('INSERT INTO choreography_videos (video_id, choreography_id) VALUES ($1, $2)', [videoId, id]);
  }

  /** A video has one choreography: registering a second one for it is refused, not silently moved. */
  private async assertVideosFree(db: Queryable, videoIds: readonly string[], ownId: string): Promise<void> {
    for (const videoId of videoIds) {
      const rows = await db.query<{ choreography_id: string }>('SELECT choreography_id FROM choreography_videos WHERE video_id = $1', [videoId]);
      const other = rows[0]?.choreography_id;
      if (other && other !== ownId) throw invalid(DANCE_ERRORS.DANCE_VIDEO_TAKEN, `Video "${videoId}" already has other choreography`, 409, { videoId, choreographyId: other });
    }
  }

  /** Validate what the operator typed. Nothing is stored without a stated right to use it (work order §14.4). */
  private check(input: ChoreographyInput) {
    if (input.rightsConfirmed !== true) throw invalid(DANCE_ERRORS.DANCE_RIGHTS_REQUIRED, 'Choreography can only be stored after you confirm that the service may use it');
    const rightsNote = input.rightsNote.trim();
    if (rightsNote.length < 3) throw invalid(DANCE_ERRORS.DANCE_RIGHTS_REQUIRED, 'Say who made the choreography or which licence covers it');
    const parsed = parseChoreography(input.document);
    if (!parsed.ok) throw invalid(DANCE_ERRORS.DANCE_INVALID_CHOREOGRAPHY, 'The choreography document is not valid', 400, parsed.issues);
    const videoIds = [...new Set(input.videoIds.map((id) => id.trim()).filter(Boolean))];
    const bad = videoIds.find((id) => !isVideoId(id));
    if (bad !== undefined) throw invalid('VALIDATION_FAILED', `"${bad}" is not a YouTube video id`);
    return { title: input.title.trim(), artist: input.artist.trim(), document: parsed.value, rightsNote, videoIds };
  }
}
