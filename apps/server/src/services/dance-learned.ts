import { PUBLISH_SCORE, decodeLearned, encodeLearned, learnedCoverage, learnedScore, LEARNED_LIMITS, readLearnedQuality, type LearnedQuality, type StoredLearnedDance } from '@gk/dance-coach';
import { danceTitleWords, parseSongInfo, scoreSongMatch, toVideo, type NameAliases, type RawVideo } from '@gk/search';
import { AppError, isVideoId, type Video } from '@gk/shared-types';
import type { Db } from '../db';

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
  /** D-113: the operator checked where the moves start; only such links are shown to visitors. */
  timingConfirmed: boolean;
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

/**
 * D-113 — the links shown to visitors: a noraebang video and a learned dance video whose start the
 * operator checked. Search results and unchecked links are only for the operator.
 */
const PUBLISHED_LINKS = '(SELECT song_video_id AS video_id, dance_video_id, linked_at FROM learned_song_links WHERE timing_confirmed)';

const invalid = (code: string, message: string, status = 400, details?: unknown) => new AppError(code, message, { status, module: 'M12', details });

/**
 * Choreography learned from dance videos (D-100 – D-111): the stored moves, the noraebang videos
 * linked to them and where the moves start against each one. Nothing here searches.
 */
export class LearnedLibrary {
  constructor(private readonly db: Db) {}

  /**
   * The learned choreography for a video, in its stored form, or null: the video's own when it is
   * a dance video that was learned, otherwise that of the first learned dance video linked to it
   * with its start checked (D-113). Nothing is searched here.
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
    // D-105: then those linked to the same song's other versions in the same channel (an ordinary
    // backing track uses what was learned for its melody-removed video, and the other way round).
    // D-113: only links whose start the operator checked; search results are not shown to visitors.
    const links = await this.db.query<{ dance_video_id: string | null }>(
      `SELECT dance_video_id FROM (
         SELECT d.dance_video_id, 0 AS sibling, true AS standard, '' AS other, d.linked_at FROM ${PUBLISHED_LINKS} d WHERE d.video_id = $1
         UNION ALL
         SELECT d.dance_video_id, 1, o.version = 'standard', o.video_id, d.linked_at
           FROM review_videos r JOIN review_videos o ON o.song_key = r.song_key AND o.video_id <> r.video_id
           JOIN ${PUBLISHED_LINKS} d ON d.video_id = o.video_id
          WHERE r.video_id = $1 AND r.song_key <> '') AS l
       ORDER BY sibling, standard DESC, other, linked_at`,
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
        WHERE s.dance_video_id = $2 AND s.timing_confirmed
          AND (s.song_video_id = $1 OR s.song_video_id IN (SELECT o.video_id FROM review_videos r JOIN review_videos o ON o.song_key = r.song_key WHERE r.video_id = $1 AND r.song_key <> ''))
        ORDER BY (s.song_video_id = $1) DESC, (s.offset_sec <> 0) DESC, s.auto, s.linked_at LIMIT 1`,
      [videoId, source],
    );
    return rows[0] ? Math.round(rows[0].offset_sec * 10) / 10 : 0;
  }

  /**
   * Sets where the learned moves start against one linked noraebang video (seconds, at most ±120)
   * and/or whether the operator checked it (D-113: only checked links are shown to visitors).
   */
  async setLink(danceVideoId: string, songVideoId: string, change: { offsetSec?: number; timingConfirmed?: boolean }): Promise<boolean> {
    // D-115: only a scan scoring PUBLISH_SCORE or more is published after one video.
    if (change.timingConfirmed === true) {
      const score = await this.score(danceVideoId);
      if (score !== 'missing' && (score === null || score < PUBLISH_SCORE)) {
        throw invalid('DANCE_SCORE_TOO_LOW', `The scan scored ${score ?? 'nothing'}; ${PUBLISH_SCORE} is needed to publish it`, 409, { score, needed: PUBLISH_SCORE });
      }
    }
    const value = change.offsetSec === undefined ? null : Math.round(Math.max(-LINK_OFFSET_MAX, Math.min(LINK_OFFSET_MAX, change.offsetSec)) * 10) / 10;
    const rows = await this.db.query(
      // A changed start that was not checked with it is no longer checked (it was not seen yet).
      `UPDATE learned_song_links SET offset_sec = COALESCE($3::real, offset_sec),
              timing_confirmed = CASE WHEN $4::boolean IS NOT NULL THEN $4::boolean
                                      WHEN $3::real IS NOT NULL AND $3::real <> offset_sec THEN false
                                      ELSE timing_confirmed END
        WHERE dance_video_id = $1 AND song_video_id = $2 RETURNING song_video_id`,
      [danceVideoId, songVideoId, value, change.timingConfirmed ?? null],
    );
    return rows.length > 0;
  }

  /** D-115: the score of a stored scan (null: not measured; 'missing': nothing stored). */
  async score(danceVideoId: string): Promise<number | null | 'missing'> {
    const rows = await this.db.query<{ data: unknown }>('SELECT data FROM learned_choreography WHERE dance_video_id = $1', [danceVideoId]);
    if (!rows[0]) return 'missing';
    const dance = decodeLearned(rows[0].data);
    return dance ? (learnedScore(dance)?.score ?? null) : null;
  }

  /**
   * Which of these videos have learned choreography (D-104: the "dance" mark on songs): their own,
   * or that of a learned dance video linked to them with its start checked (D-113). Nothing is searched here.
   */
  async learnedAmong(videoIds: readonly string[]): Promise<Set<string>> {
    const ids = [...new Set(videoIds.filter((id) => isVideoId(id)))];
    if (ids.length === 0) return new Set();
    const rows = await this.db.query<{ id: string }>(
      `SELECT v.id FROM unnest($1::text[]) AS v(id)
        WHERE EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = v.id)
           OR EXISTS (
             SELECT 1 FROM ${PUBLISHED_LINKS} k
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
      // A song is learned when any of its versions in a channel is linked to a learned dance video
      // with its start checked (D-113); every version of it in that channel can then be offered
      // (the coach uses the same, see learned()).
      `WITH learned_keys AS (
         SELECT COALESCE(NULLIF(r.song_key, ''), 'video:' || r.video_id) AS key, max(l.learned_at) AS learned_at
           FROM ${PUBLISHED_LINKS} k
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
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string; auto: boolean; offset_sec: number; timing_confirmed: boolean; title: string | null }>(
      `SELECT s.dance_video_id, s.song_video_id, s.auto, s.offset_sec, s.timing_confirmed, r.title
         FROM learned_song_links s LEFT JOIN review_videos r ON r.video_id = s.song_video_id
        ORDER BY s.dance_video_id, s.auto, s.linked_at, s.song_video_id`,
    );
    const out: Record<string, SongLink[]> = {};
    for (const row of rows) (out[row.dance_video_id] ??= []).push({
        songVideoId: row.song_video_id,
        auto: row.auto,
        offsetSec: Math.round(row.offset_sec * 10) / 10,
        timingConfirmed: row.timing_confirmed,
        title: row.title ?? '',
      });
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

  async removeLearned(danceVideoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM learned_choreography WHERE dance_video_id = $1 RETURNING dance_video_id', [danceVideoId])).length > 0;
  }
}
