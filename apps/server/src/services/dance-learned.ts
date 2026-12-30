import { PUBLISH_SCORE, compareLearned, decodeLearned, encodeLearned, learnedCoverage, learnedOutdated, learnedScore, LEARNED_LIMITS, mergeLearned, mirrorLearned, neededScore, readLearnedQuality, scoreOf, voteLearned, type LearnedComparison, type LearnedDance, type LearnedQuality, type StoredLearnedDance } from '@gk/dance-coach';
import { canBeShown, type DanceFind } from '@gk/dance-board';
import { danceTitleWords, duetTitle, parseSongInfo, scoreSongMatch, songKey, toVideo, type NameAliases, type RawVideo } from '@gk/search';
import { AppError, isVideoId, type Video } from '@gk/shared-types';
import type { KaraokeGateService } from './karaoke-gate';
import type { Db } from '../db';
import { karaokeNames } from './song-names';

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
  videos: Array<{ videoId: string; title: string; channelTitle: string; channelId?: string }>;
}

export const SONG_LINKS_MAX = 10;
export const LINK_OFFSET_MAX = 120;

/** Why a scanned dance is not finished by the program (D-181). `another`: visitors have a dance for the song already; `said`: a person said that something is wrong. */
export type FinishRefusal = 'off' | 'unknown' | 'another' | 'taken_back' | 'timing' | 'said' | 'score' | 'karaoke';
/**
 * D-181 — '': nothing. wait: finished by the program, the operator looks at it when there is time.
 * back: taken from visitors, only a person gives it to them again. scan: turned down, to be scanned
 * again. poor: scanned again since, not better. A new scan ends the last two.
 */
export type LinkReview = '' | 'wait' | 'back' | 'scan' | 'poor';
const TURNED_DOWN = "(s.review IN ('scan', 'poor') AND l.learned_at <= s.review_at)";

export interface SongLink {
  songVideoId: string;
  offsetSec: number;
  /** Found by the automatic learning (not confirmed by the operator). */
  auto: boolean;
  /** D-113: the operator checked where the moves start; only such links are shown to visitors. */
  timingConfirmed: boolean;
  review: LinkReview;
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
  /** D-116: the channel of the dance video ('' when not known). */
  channelId: string;
  /** D-116: the other dance videos of the song merged into this one (they agreed with it). */
  verifiedWith: string[];
  /** D-116: videos learned into this dance from its own channel (itself included) and from other channels. */
  sameChannel: number;
  otherChannels: number;
  /** D-116: merged into this learned dance video ('' when not); kept only as a source. */
  mergedInto: string;
  /** D-157: how often this video was scanned, and when for the first time. */
  scans: number;
  firstLearnedAt: string;
  votes: LearnedVotes | null;
  /** D-116: the last comparison with another learned dance of the song (null: none yet). */
  compare: LearnedCompare | null;
}

/** D-157 — what the scanned videos of the song say together of one dance. */
export interface LearnedVotes {
  /** Videos of the song scanned, this one included; of these, how many show the same choreography. */
  scanned: number;
  videos: number;
  /** Share of the dance put right by the others, and share in which they do not agree either. */
  corrected: number;
  split: number;
  /** Not put right yet, as visitors have the dance: the operator is asked. */
  pending: boolean;
}

/** D-116 — a comparison with another learned dance video of the same song. */
export interface LearnedCompare extends LearnedComparison {
  withVideoId: string;
}

/** D-116 — what saving a dance video did to the song's learned dances. */
export interface LearnedUpgrade {
  /** alone: no other learned dance of the song; merged: this video made another one surer; base: others were merged into this one; different: not the same dance. */
  status: 'alone' | 'merged' | 'base' | 'different';
  /** The learned dance video that holds the moves now. */
  baseVideoId: string;
  compare: LearnedCompare | null;
}

/** At most this many other learned dances of a song are compared with a new one. */
const UPGRADE_COMPARE_MAX = 5;
/** D-157: at most this many other videos of the song have a say. */
const VOTE_VIDEOS_MAX = 6;

/**
 * D-113 — the links shown to visitors: a noraebang video and a learned dance video whose start the
 * operator checked. Search results and unchecked links are only for the operator.
 */
const PUBLISHED_LINKS = '(SELECT song_video_id AS video_id, dance_video_id, linked_at FROM learned_song_links WHERE timing_confirmed)';

type SummaryRow = {
  dance_video_id: string;
  title: string;
  frames: number;
  coverage: number;
  learned_at: Date;
  quality: unknown;
  channel_id: string;
  verified_with: string[];
  merged_into: string;
  compare: unknown;
  same_channel: number | string;
  scans: number;
  first_learned_at: Date | null;
  votes: LearnedVotes | null;
  /** D-123: frames per second of the stored moves (10 before D-123, 30 since). */
  fps: number | string | null;
};
/** Columns of a learned dance for its summary (`l` is learned_choreography). Never out of `data` (D-224): it is unpacked whole for every dance of a list. */
const SUMMARY_COLUMNS = `l.dance_video_id, l.title, l.frames, l.fps, l.coverage, l.learned_at, l.quality, l.channel_id, l.verified_with, l.merged_into, l.compare, l.scans, l.first_learned_at, l.votes,
  (SELECT count(*) FROM learned_choreography m WHERE m.dance_video_id = ANY(l.verified_with) AND m.channel_id = l.channel_id) AS same_channel`;

const readCompare = (raw: unknown): LearnedCompare | null => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const num = (key: string) => (typeof value[key] === 'number' && Number.isFinite(value[key]) ? (value[key] as number) : 0);
  if (typeof value.withVideoId !== 'string') return null;
  return { withVideoId: value.withVideoId, agree: value.agree === true, mirrored: value.mirrored === true, offsetSec: num('offsetSec'), overlap: num('overlap'), median: num('median'), p90: num('p90') };
};

const toSummary = (row: SummaryRow): LearnedSummary => {
  const same = Number(row.same_channel) || 0;
  return {
    danceVideoId: row.dance_video_id,
    title: row.title,
    seconds: row.frames / (Number(row.fps) || 10),
    coverage: Math.round(row.coverage * 1000) / 1000,
    learnedAt: row.learned_at.toISOString(),
    quality: readLearnedQuality(row.quality) ?? null,
    channelId: row.channel_id,
    verifiedWith: row.verified_with,
    sameChannel: 1 + same,
    otherChannels: Math.max(0, row.verified_with.length - same),
    mergedInto: row.merged_into,
    scans: row.scans,
    firstLearnedAt: (row.first_learned_at ?? row.learned_at).toISOString(),
    votes: row.votes,
    compare: readCompare(row.compare),
  };
};

const invalid = (code: string, message: string, status = 400, details?: unknown) => new AppError(code, message, { status, module: 'M12', details });

/**
 * Choreography learned from dance videos (D-100 – D-111): the stored moves, the noraebang videos
 * linked to them and where the moves start against each one. Nothing here searches.
 */
export class LearnedLibrary {
  constructor(
    private readonly db: Db,
    /** D-185: an announcement of a karaoke channel, not a song. */
    private readonly isNotice: (video: { title: string; channelId: string }) => boolean = () => false,
    /** D-231: visitors are offered only karaoke videos that pass the gate. */
    private readonly gate: Pick<KaraokeGateService, 'judge'> = { judge: async () => () => ({ state: 'pass', why: 'registered' }) },
  ) {}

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

  /** The dance video whose learned moves this video shows. */
  private async learnedSource(videoId: string): Promise<{ dance_video_id: string; title: string } | null> {
    const order = await this.learnedOrder(videoId);
    const rows = await this.db.query<{ dance_video_id: string; title: string }>('SELECT dance_video_id, title FROM learned_choreography WHERE dance_video_id = ANY($1::text[])', [order]);
    for (const id of order) {
      const row = rows.find((candidate) => candidate.dance_video_id === id);
      if (row) return row;
    }
    return null;
  }

  /** D-205: the moves this video shows were learned from a dance for two (its title says so). */
  async learnedDuet(videoId: string): Promise<boolean> {
    return duetTitle((await this.learnedSource(videoId))?.title ?? '');
  }

  /**
   * Where the learned moves start against this noraebang video, in seconds: the value the operator
   * set for the pair (this video, or else another version of the same song in the same channel);
   * 0 when none was set. A visitor's own shift is added to it.
   */
  async learnedOffset(videoId: string): Promise<number> {
    const source = (await this.learnedSource(videoId))?.dance_video_id;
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
  async setLink(danceVideoId: string, songVideoId: string, change: { offsetSec?: number; timingConfirmed?: boolean; /** D-156: changes nothing for a dance shown to visitors. */ keepShown?: boolean; /** D-237: no person looked: visitors get it, and it is still to be checked. */ byProgram?: boolean }): Promise<boolean> {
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
      `UPDATE learned_song_links SET offset_sec = CASE WHEN $5::boolean AND timing_confirmed THEN offset_sec ELSE COALESCE($3::real, offset_sec) END,
              timing_confirmed = CASE WHEN $5::boolean AND timing_confirmed THEN true
                                      WHEN $4::boolean IS NOT NULL THEN $4::boolean
                                      WHEN $3::real IS NOT NULL AND $3::real <> offset_sec THEN false
                                      ELSE timing_confirmed END,
              review = CASE WHEN $4::boolean IS NULL OR ($5::boolean AND timing_confirmed) THEN review WHEN $4::boolean THEN CASE WHEN $6::boolean THEN 'wait' ELSE '' END WHEN timing_confirmed THEN 'back' ELSE review END
        WHERE dance_video_id = $1 AND song_video_id = $2 RETURNING song_video_id`,
      [danceVideoId, songVideoId, value, change.timingConfirmed ?? null, change.keepShown === true, change.byProgram === true],
    );
    return rows.length > 0;
  }

  /** D-231: the song's karaoke video passes the gate. */
  private async karaokeFits(songVideoId: string): Promise<boolean> {
    const rows = await this.db.query<{ title: string; channel_id: string; channel_title: string }>(
      `SELECT COALESCE(NULLIF(s.title, ''), r.title, '') AS title, COALESCE(NULLIF(s.channel_id, ''), r.channel_id, '') AS channel_id, COALESCE(NULLIF(s.channel_title, ''), c.title, '') AS channel_title
         FROM (SELECT $1::text AS id) v LEFT JOIN dance_find_songs s ON s.song_video_id = v.id LEFT JOIN review_videos r ON r.video_id = v.id
         LEFT JOIN review_channels c ON c.channel_id = COALESCE(NULLIF(s.channel_id, ''), r.channel_id)`,
      [songVideoId],
    );
    const { title = '', channel_id: channelId = '', channel_title: channelTitle = '' } = rows[0] ?? {};
    return (await this.gate.judge())({ videoId: songVideoId, title, channelId, channelTitle }).state === 'pass';
  }

  /**
   * D-181: gives a scanned dance to visitors without a press, to be looked at later: its score is
   * enough and no other dance of the song is shown. What the program doubts (the moves, a start the
   * sound only guessed) is no reason to wait; what a person said or took back is. Null when it was
   * given, or why not.
   */
  async finishByItself(danceVideoId: string, songVideoId: string): Promise<FinishRefusal | null> {
    // D-200: scanned for another karaoke video, but on the list of this song too: it is this one's as well.
    await this.db.query(
      `INSERT INTO learned_song_links (dance_video_id, song_video_id, auto) SELECT l.dance_video_id, f.song_video_id, true
         FROM learned_choreography l JOIN dance_finds f ON f.dance_video_id = l.dance_video_id WHERE l.dance_video_id = $1 AND f.song_video_id = $2 ON CONFLICT DO NOTHING`,
      [danceVideoId, songVideoId],
    );
    const row = (
      await this.db.query<{ shown: boolean; back: boolean; merged: boolean; kind: string | null; solo: boolean | null; verdict: string; sound: string; start: number | null; said: boolean; other: boolean }>(
        `SELECT s.timing_confirmed AS shown, s.review = 'back' OR ${TURNED_DOWN} AS back, l.merged_into <> '' AS merged, f.kind, f.solo, f.verdict, f.sound, f.offset_sec AS start,
                EXISTS (SELECT 1 FROM dance_problems p WHERE p.dance_video_id = $1 AND p.song_video_id = $2 AND p.by_person AND p.fixed_at IS NULL) AS said,
                EXISTS (SELECT 1 FROM learned_song_links o WHERE o.song_video_id = $2 AND o.dance_video_id <> $1 AND o.timing_confirmed) AS other
           FROM learned_song_links s JOIN learned_choreography l ON l.dance_video_id = s.dance_video_id
           LEFT JOIN dance_finds f ON f.song_video_id = s.song_video_id AND f.dance_video_id = s.dance_video_id
          WHERE s.dance_video_id = $1 AND s.song_video_id = $2`,
        [danceVideoId, songVideoId],
      )
    )[0];
    if (!row) return 'unknown';
    if (row.shown) return null;
    if (row.merged || row.other) return 'another';
    if (row.back) return 'taken_back';
    // The same question the live board and the laptop ask (D-200).
    if (!row.kind || !canBeShown(row as Pick<DanceFind, 'kind' | 'solo' | 'verdict' | 'sound'>)) return 'timing';
    if (row.said) return 'said';
    if (!(await this.karaokeFits(songVideoId))) return 'karaoke';
    const score = await this.score(danceVideoId);
    if (score === 'missing' || score === null || score < PUBLISH_SCORE) return 'score';
    await this.setLink(danceVideoId, songVideoId, { offsetSec: row.start ?? 0, timingConfirmed: true });
    await this.db.query("UPDATE learned_song_links SET review = 'wait', review_at = now() WHERE dance_video_id = $1 AND song_video_id = $2", [danceVideoId, songVideoId]);
    // A guessed start is used as it is, and still known as a guess.
    await this.db.query("UPDATE dance_finds SET verdict = 'use', by_program = true, decided_at = now() WHERE dance_video_id = $1 AND song_video_id = $2 AND verdict = ''", [danceVideoId, songVideoId]);
    return null;
  }

  /** D-181: the operator looked at a finished dance: right, or taken from visitors to be scanned again (`poor`: that did not make it better; D-240: or one not in use was read once more, no better). */
  async review(danceVideoId: string, songVideoId: string, answer: 'ok' | 'scan' | 'poor'): Promise<boolean> {
    const rows = await this.db.query(
      `UPDATE learned_song_links SET review = $3, review_at = CASE WHEN $3 = 'poor' AND review = 'scan' THEN review_at ELSE now() END, timing_confirmed = timing_confirmed AND $3 <> 'scan'
        WHERE dance_video_id = $1 AND song_video_id = $2 AND ($3 <> 'poor' OR review = 'scan' OR NOT timing_confirmed) RETURNING song_video_id`,
      [danceVideoId, songVideoId, answer === 'ok' ? '' : answer],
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
    const judge = await this.gate.judge();
    const songs = new Set<string>();
    const out: Video[] = [];
    for (const row of ordered) {
      if (judge({ videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title ?? '' }).state !== 'pass') continue;
      // The same song in several channels or versions: one entry.
      const song = row.song_key ? row.song_key.split('|').slice(1).join('|') : `video:${row.video_id}`;
      if (songs.has(song)) continue;
      songs.add(song);
      const raw: RawVideo = { videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title ?? '', durationSec: row.duration_sec, embeddable: true, blockedIn: null, allowedIn: null, viewCount: null, live: false };
      out.push(toVideo(raw, undefined, { trustedChannels: [] }));
      if (out.length >= limit) return out;
    }
    // D-171: finished with a karaoke video of a channel that is not registered: visitors can dance it all the same.
    const others = await this.db.query<{ video_id: string; title: string; channel_id: string; channel_title: string; duration_sec: number | null }>(
      `SELECT f.song_video_id AS video_id, f.title, f.channel_id, f.channel_title, f.duration_sec
         FROM dance_find_songs f
         JOIN (SELECT k.video_id, max(l.learned_at) AS learned_at FROM ${PUBLISHED_LINKS} k JOIN learned_choreography l ON l.dance_video_id = k.dance_video_id GROUP BY 1) p ON p.video_id = f.song_video_id
        WHERE f.title <> ''
          AND NOT EXISTS (SELECT 1 FROM review_videos r WHERE r.video_id = f.song_video_id)
          AND NOT EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = f.song_video_id)
        ORDER BY p.learned_at DESC, f.song_video_id`,
    );
    const names = await karaokeNames(this.db, others.map((row) => ({ videoId: row.video_id, title: row.title, channelTitle: row.channel_title, songKey: null })));
    for (const [index, row] of others.entries()) {
      if (judge({ videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title }).state !== 'pass') continue;
      const name = names[index]!;
      const song = songKey({ channelId: '-', ...name }).slice(2) || `video:${row.video_id}`;
      if (songs.has(song)) continue;
      songs.add(song);
      const raw: RawVideo = { videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title, durationSec: row.duration_sec, embeddable: true, blockedIn: null, allowedIn: null, viewCount: null, live: false };
      out.push({ ...toVideo(raw, undefined, { trustedChannels: [] }), kind: 'karaoke', ...name });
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
    const rows = await this.db.query<SummaryRow>(`SELECT ${SUMMARY_COLUMNS} FROM learned_choreography l ORDER BY l.learned_at DESC LIMIT 500`);
    return rows.map(toSummary);
  }

  /**
   * D-116 — after a dance video was saved and linked: the other learned dances of the same song
   * (linked to the same noraebang video, or to another channel's video of the same song) are
   * compared with it. When one agrees, the two are merged into the surer one (published first, then
   * the one checked by more videos, then the higher score) and the other is kept only as a source.
   */
  upgradeWith(danceVideoId: string): Promise<LearnedUpgrade> {
    return this.serial(() => this.upgrade(danceVideoId));
  }

  /**
   * Merging and removing read several rows, then write them: one at a time in this server (there is
   * one), so two saves of the same song do not merge into each other's old moves.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The other learned dances of the same song (by the noraebang video, or the song in another channel), surest first. */
  private async sameSong(danceVideoId: string, mergedToo = false): Promise<string[]> {
    const rows = await this.db.query<{ dance_video_id: string }>(
      `WITH mine AS (
         SELECT s.song_video_id AS vid, CASE WHEN strpos(r.song_key, '|') > 0 THEN substr(r.song_key, strpos(r.song_key, '|') + 1) ELSE '' END AS song
           FROM learned_song_links s LEFT JOIN review_videos r ON r.video_id = s.song_video_id
          WHERE s.dance_video_id = $1)
       SELECT l.dance_video_id FROM learned_choreography l
        WHERE l.dance_video_id <> $1 AND (l.merged_into = '' OR $2::boolean)
          AND EXISTS (
            SELECT 1 FROM learned_song_links o LEFT JOIN review_videos r2 ON r2.video_id = o.song_video_id
             WHERE o.dance_video_id = l.dance_video_id
               AND EXISTS (SELECT 1 FROM mine m WHERE m.vid = o.song_video_id OR (m.song <> '' AND strpos(r2.song_key, '|') > 0 AND m.song = substr(r2.song_key, strpos(r2.song_key, '|') + 1))))
        ORDER BY EXISTS (SELECT 1 FROM learned_song_links p WHERE p.dance_video_id = l.dance_video_id AND p.timing_confirmed) DESC, cardinality(l.verified_with) DESC, l.learned_at DESC, l.dance_video_id
        LIMIT 50`,
      [danceVideoId, mergedToo],
    );
    return rows.map((row) => row.dance_video_id);
  }

  /**
   * D-157 — what most of the song's videos show, for the dance this video went into. A dance
   * visitors have is only told what it would change (`pending`) until the operator asks (`apply`).
   */
  vote(danceVideoId: string, apply = false): Promise<LearnedVotes | null> {
    return this.serial(async () => {
      const votes = await this.voteOne(danceVideoId, apply);
      // One more video of the song counts for its other dances as well.
      if (votes) await this.voteAll(await this.sameSong(danceVideoId));
      return votes;
    });
  }
  private async voteAll(danceVideoIds: readonly string[]): Promise<void> {
    for (const id of danceVideoIds.slice(0, VOTE_VIDEOS_MAX)) await this.voteOne(id, false);
  }

  private async voteOne(danceVideoId: string, apply: boolean): Promise<LearnedVotes | null> {
    const read = async (ids: readonly string[]) =>
      this.db.query<{ id: string; data: unknown; merged_into: string; shown: boolean }>(
        'SELECT l.dance_video_id AS id, l.data, l.merged_into, EXISTS (SELECT 1 FROM learned_song_links p WHERE p.dance_video_id = l.dance_video_id AND p.timing_confirmed) AS shown FROM learned_choreography l WHERE l.dance_video_id = ANY($1::text[])',
        [ids],
      );
    let row = (await read([danceVideoId]))[0];
    if (row?.merged_into) row = (await read([row.merged_into]))[0];
    const base = row && decodeLearned(row.data);
    if (!row || !base) return null;
    const ids = (await this.sameSong(row.id, true)).slice(0, VOTE_VIDEOS_MAX);
    const kept = await read(ids);
    const others = ids.flatMap((id) => decodeLearned(kept.find((one) => one.id === id)?.data) ?? []);
    const result = voteLearned(base, others);
    const write = result.corrected > 0 && (apply || !row.shown);
    const votes: LearnedVotes = { scanned: others.length + 1, videos: result.videos, corrected: result.corrected, split: result.split, pending: result.corrected > 0 && !write };
    if (write) {
      const json = JSON.stringify(encodeLearned(result.dance));
      if (json.length <= LEARNED_LIMITS.maxBytes) await this.db.query('UPDATE learned_choreography SET data = $2::jsonb WHERE dance_video_id = $1', [row.id, json]);
    }
    await this.db.query('UPDATE learned_choreography SET votes = $2::jsonb WHERE dance_video_id = $1', [row.id, JSON.stringify(votes)]);
    return votes;
  }

  /** D-157 — the stored moves with left and right swapped: the dance video turned out to be mirrored, or not to be. */
  async turnRound(danceVideoId: string): Promise<boolean> {
    return this.serial(async () => {
      const dance = decodeLearned((await this.db.query<{ data: unknown }>('SELECT data FROM learned_choreography WHERE dance_video_id = $1', [danceVideoId]))[0]?.data);
      if (!dance) return false;
      await this.db.query('UPDATE learned_choreography SET data = $2::jsonb WHERE dance_video_id = $1', [danceVideoId, JSON.stringify(encodeLearned(mirrorLearned(dance)))]);
      return true;
    });
  }

  private async upgrade(danceVideoId: string): Promise<LearnedUpgrade> {
    type Row = { dance_video_id: string; data: unknown; channel_id: string; verified_with: string[]; published: boolean };
    const load = async (ids: readonly string[]) =>
      this.db.query<Row>(
        `SELECT l.dance_video_id, l.data, l.channel_id, l.verified_with,
                EXISTS (SELECT 1 FROM learned_song_links p WHERE p.dance_video_id = l.dance_video_id AND p.timing_confirmed) AS published
           FROM learned_choreography l WHERE l.dance_video_id = ANY($1::text[])`,
        [ids],
      );
    const others = await this.sameSong(danceVideoId);
    const selfRows = await load([danceVideoId]);
    if (!selfRows[0]) return { status: 'alone', baseVideoId: danceVideoId, compare: null };
    const candidates = await load(others);
    const decoded = new Map<string, LearnedDance>();
    const dance = (row: Row) => {
      if (!decoded.has(row.dance_video_id)) {
        const value = decodeLearned(row.data);
        if (value) decoded.set(row.dance_video_id, value);
      }
      return decoded.get(row.dance_video_id) ?? null;
    };
    const rank = (row: Row): [number, number, number] => {
      const value = dance(row);
      return [row.published ? 1 : 0, row.verified_with.length, value ? (learnedScore(value)?.score ?? 0) : 0];
    };
    /** Above 0 when a is surer than b (on a tie the dance kept before stays the base). */
    const order = (a: Row, b: Row) => {
      const [x, y] = [rank(a), rank(b)];
      for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i]! - y[i]!;
      return 0;
    };
    candidates.sort((a, b) => order(b, a) || a.dance_video_id.localeCompare(b.dance_video_id));

    let self = selfRows[0];
    let status: LearnedUpgrade['status'] = candidates.length === 0 ? 'alone' : 'different';
    let firstDifferent: LearnedCompare | null = null;
    let lastMerged: LearnedCompare | null = null;
    for (const candidate of candidates.slice(0, UPGRADE_COMPARE_MAX)) {
      const selfBase = order(self, candidate) > 0;
      const [base, other] = selfBase ? [self, candidate] : [candidate, self];
      const baseDance = dance(base);
      const otherDance = dance(other);
      if (!baseDance || !otherDance) continue;
      const comparison = compareLearned(baseDance, otherDance);
      if (!comparison.agree) {
        firstDifferent ??= { ...comparison, withVideoId: candidate.dance_video_id };
        continue;
      }
      const merged = mergeLearned(baseDance, otherDance, comparison);
      if (!merged) continue;
      const stored = encodeLearned(merged.dance);
      const json = JSON.stringify(stored);
      if (json.length > LEARNED_LIMITS.maxBytes) continue;
      const compare: LearnedCompare = { ...comparison, withVideoId: base.dance_video_id };
      const verified = [...new Set([...base.verified_with, other.dance_video_id, ...other.verified_with])].filter((id) => id !== base.dance_video_id);
      await this.db.tx(async (tx) => {
        await tx.query('UPDATE learned_choreography SET data = $2::jsonb, frames = $3, coverage = $4, verified_with = $5::text[], merged_into = \'\' WHERE dance_video_id = $1', [
          base.dance_video_id,
          json,
          merged.dance.frames.length,
          learnedCoverage(merged.dance),
          verified,
        ]);
        // What was merged into the other one now belongs to the base too.
        await tx.query("UPDATE learned_choreography SET merged_into = $1, verified_with = '{}', compare = $3::jsonb WHERE dance_video_id = $2", [base.dance_video_id, other.dance_video_id, JSON.stringify(compare)]);
        await tx.query('UPDATE learned_choreography SET merged_into = $1 WHERE merged_into = $2', [base.dance_video_id, other.dance_video_id]);
        // The other's noraebang videos are kept with the base (their start is checked again there).
        await tx.query(
          `INSERT INTO learned_song_links (dance_video_id, song_video_id, auto)
           SELECT $1, s.song_video_id, true FROM learned_song_links s WHERE s.dance_video_id = $2 AND s.song_video_id <> $1
           ON CONFLICT (dance_video_id, song_video_id) DO NOTHING`,
          [base.dance_video_id, other.dance_video_id],
        );
      });
      decoded.set(base.dance_video_id, merged.dance);
      base.verified_with = verified;
      lastMerged = { ...comparison, withVideoId: candidate.dance_video_id };
      if (!selfBase) {
        // This video made the kept dance surer: it is only a source now.
        return { status: 'merged', baseVideoId: base.dance_video_id, compare: lastMerged };
      }
      self = base;
      status = 'base';
    }
    if (status === 'base') {
      await this.db.query('UPDATE learned_choreography SET compare = NULL WHERE dance_video_id = $1', [danceVideoId]);
      return { status, baseVideoId: danceVideoId, compare: lastMerged };
    }
    await this.db.query('UPDATE learned_choreography SET compare = $2::jsonb WHERE dance_video_id = $1', [danceVideoId, firstDifferent ? JSON.stringify(firstDifferent) : null]);
    return { status: firstDifferent ? 'different' : 'alone', baseVideoId: danceVideoId, compare: firstDifferent };
  }

  /** D-116: the channel of a dance video as far as it is known here without asking the provider. */
  async knownChannel(danceVideoId: string): Promise<string> {
    const rows = await this.db.query<{ channel_id: string }>(
      `SELECT channel_id FROM (
         SELECT channel_id, 0 AS o FROM learned_choreography WHERE dance_video_id = $1
         UNION ALL SELECT channel_id, 1 FROM dance_inbox WHERE dance_video_id = $1) c
        WHERE channel_id <> '' ORDER BY o LIMIT 1`,
      [danceVideoId],
    );
    return rows[0]?.channel_id ?? '';
  }

  /**
   * D-110 — the songs of the review catalogue that a dance video's title names, surest first (at
   * most `limit`). Read from the catalogue only; the title is the provider's, read by the caller.
   */
  async songsForDance(danceTitle: string, limit = 5, aliases: NameAliases = []): Promise<SongMatch[]> {
    const words = danceTitleWords(danceTitle, aliases);
    if (words.length === 0) return [];
    const patterns = words.map((word) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const rows = await this.db.query<{ video_id: string; title: string; channel_id: string; channel_title: string | null; song_key: string; version: string; rank: number; verdict: string | null }>(
      `SELECT r.video_id, r.title, r.channel_id, ch.title AS channel_title, r.song_key, r.version, r.rank, v.verdict
         FROM review_videos r LEFT JOIN review_channels ch ON ch.channel_id = r.channel_id
              LEFT JOIN review_results v ON v.video_id = r.video_id AND v.country = 'KR'
        WHERE r.gone_at IS NULL AND r.embeddable IS NOT FALSE AND r.live = false AND r.song_key <> '' AND v.verdict IS DISTINCT FROM 'refused'
          AND r.title ILIKE ANY($1::text[])
          AND NOT EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = r.video_id)
        ORDER BY (SELECT count(*) FROM unnest($1::text[]) AS p(pattern) WHERE r.title ILIKE p.pattern) DESC, r.rank, r.video_id
        LIMIT 5000`,
      [patterns],
    );
    type Group = SongMatch & { picks: Map<string, { videoId: string; title: string; channelTitle: string; channelId: string; standard: boolean; verified: boolean; rank: number }> };
    const groups = new Map<string, Group>();
    const rejected = new Set<string>();
    for (const [i, row] of rows.entries()) {
      // D-235: up to 5,000 titles are read here: other requests are answered in between.
      if (i % 25 === 24) await new Promise((resolve) => setImmediate(resolve));
      const song = row.song_key.split('|').slice(1).join('|');
      if (rejected.has(song) || this.isNotice({ title: row.title, channelId: row.channel_id })) continue;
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
      // D-143: the ordinary version first; of those, one the review saw playing.
      const verified = row.verdict === 'verified';
      if (!pick || (standard && !pick.standard) || (standard === pick.standard && ((verified && !pick.verified) || (verified === pick.verified && row.rank < pick.rank)))) {
        group.picks.set(row.channel_id, { videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title ?? '', standard, verified, rank: row.rank });
      }
    }
    return [...groups.values()]
      .sort((a, b) => b.score - a.score || b.picks.size - a.picks.size || a.songTitle.localeCompare(b.songTitle))
      .slice(0, limit)
      .map(({ picks, ...match }) => ({
        ...match,
        videos: [...picks.values()]
          .sort((a, b) => Number(b.standard) - Number(a.standard) || Number(b.verified) - Number(a.verified) || a.rank - b.rank)
          .slice(0, SONG_LINKS_MAX)
          .map(({ videoId, title, channelTitle, channelId }) => ({ videoId, title, channelTitle, channelId })),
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
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string; auto: boolean; offset_sec: number; timing_confirmed: boolean; review: LinkReview; title: string | null }>(
      `SELECT s.dance_video_id, s.song_video_id, s.auto, s.offset_sec, s.timing_confirmed, r.title,
              CASE WHEN s.review IN ('', 'wait', 'back') OR ${TURNED_DOWN} THEN s.review ELSE '' END AS review
         FROM learned_song_links s JOIN learned_choreography l ON l.dance_video_id = s.dance_video_id LEFT JOIN review_videos r ON r.video_id = s.song_video_id
        ORDER BY s.dance_video_id, s.auto, s.linked_at, s.song_video_id`,
    );
    const out: Record<string, SongLink[]> = {};
    for (const row of rows) (out[row.dance_video_id] ??= []).push({
        songVideoId: row.song_video_id,
        auto: row.auto,
        offsetSec: Math.round(row.offset_sec * 10) / 10,
        timingConfirmed: row.timing_confirmed,
        review: row.review,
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
  /**
   * D-221 — what visitors have, scanned an earlier way, is not given up for a scan that scores much
   * less (neededScore), whichever version of the program sends it. Null: the new scan is to be stored.
   * One of the person the operator pressed is what the operator wants; one turned down is not shown.
   */
  async keepsEarlier(danceVideoId: string, document: unknown): Promise<{ summary: LearnedSummary; scores: { kept: number; refused: number } } | null> {
    const dance = isVideoId(danceVideoId) ? decodeLearned(document) : null;
    if (!dance || dance.quality?.picked) return null;
    const rows = await this.db.query<SummaryRow>(`SELECT ${SUMMARY_COLUMNS} FROM learned_choreography l WHERE l.dance_video_id = $1 AND EXISTS (SELECT 1 FROM learned_song_links s WHERE s.dance_video_id = l.dance_video_id AND s.timing_confirmed)`, [danceVideoId]);
    const summary = rows[0] ? toSummary(rows[0]) : null;
    if (!summary || !learnedOutdated(summary.quality)) return null;
    const before = scoreOf(summary.coverage, summary.quality)?.score ?? null;
    const score = learnedScore(dance)?.score ?? null;
    const needed = neededScore(before, summary.quality, false);
    return before === null || needed === null || score === null || score >= needed ? null : { summary, scores: { kept: before, refused: score } };
  }

  async saveLearned(danceVideoId: string, document: unknown, title = '', channelId = ''): Promise<LearnedSummary> {
    if (!isVideoId(danceVideoId)) throw invalid('VALIDATION_ERROR', 'invalid video id');
    const dance = decodeLearned(document);
    if (!dance) throw invalid('VALIDATION_ERROR', 'The learned choreography is not well formed');
    if (dance.sourceVideoId !== danceVideoId) throw invalid('VALIDATION_ERROR', 'The learned choreography is of another dance video');
    const stored = encodeLearned(dance);
    const json = JSON.stringify(stored);
    if (json.length > LEARNED_LIMITS.maxBytes) throw invalid('VALIDATION_ERROR', 'The learned choreography is too large', 413);
    const coverage = learnedCoverage(dance);
    const name = title.trim().slice(0, 200);
    const channel = /^[\w-]{1,64}$/.test(channelId) ? channelId : '';
    // D-116: a new scan stands on its own until it is compared again (upgradeWith): what it was
    // merged into, or what was merged into it, is undone here.
    const rows = await this.serial(() => this.db.tx(async (tx) => {
      await tx.query('UPDATE learned_choreography SET verified_with = array_remove(verified_with, $1) WHERE $1 = ANY(verified_with)', [danceVideoId]);
      // Those merged into the old scan stand on their own again; upgradeWith compares them anew.
      await tx.query("UPDATE learned_choreography SET merged_into = '' WHERE merged_into = $1", [danceVideoId]);
      return tx.query<SummaryRow>(
        `INSERT INTO learned_choreography AS l (dance_video_id, title, data, frames, coverage, learned_at, channel_id, first_learned_at) VALUES ($1, $2, $3::jsonb, $4, $5, now(), $6, now())
         ON CONFLICT (dance_video_id) DO UPDATE SET title = EXCLUDED.title, data = EXCLUDED.data, frames = EXCLUDED.frames, coverage = EXCLUDED.coverage, learned_at = now(),
           channel_id = CASE WHEN EXCLUDED.channel_id <> '' THEN EXCLUDED.channel_id ELSE l.channel_id END,
           verified_with = '{}', merged_into = '', compare = NULL, scans = l.scans + 1, votes = NULL
         RETURNING ${SUMMARY_COLUMNS}`,
        [danceVideoId, name, json, dance.frames.length, coverage, channel],
      );
    }));
    await this.db.query('DELETE FROM learn_attempts WHERE dance_video_id = $1', [danceVideoId]);
    return toSummary(rows[0]!);
  }

  async removeLearned(danceVideoId: string): Promise<boolean> {
    return this.serial(async () => {
      const others = await this.sameSong(danceVideoId, true);
      const removed = await this.removeOne(danceVideoId);
      if (removed) await this.voteAll(others);
      return removed;
    });
  }
  private removeOne(danceVideoId: string): Promise<boolean> {
    return this.db.tx(async (tx) => {
      // D-116: what was merged into it stands on its own again.
      await tx.query("UPDATE learned_choreography SET merged_into = '', compare = NULL WHERE merged_into = $1", [danceVideoId]);
      await tx.query('UPDATE learned_choreography SET verified_with = array_remove(verified_with, $1) WHERE $1 = ANY(verified_with)', [danceVideoId]);
      return (await tx.query('DELETE FROM learned_choreography WHERE dance_video_id = $1 RETURNING dance_video_id', [danceVideoId])).length > 0;
    });
  }
}
