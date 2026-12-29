import { PASSED_NOTE, FIND_LOOKS, FIND_REASONS, readScanChecks, readSections, type FindLook, type FindReason, type FindVerdict, type ScanChecks, type TimeSection } from '@gk/dance-coach';
import { NAMED_ENOUGH, danceInboxSkip, danceLengthFit, groupTitle, isKaraokeNotice, isOrdinaryTrack, mirroredTitle, namesSongAndSinger, officialUpload, ownSteps, parseSongInfo, partialTitle, readOnce, sameUpload, soloTitle, type DanceLengthFit, type KaraokeGate, type RawVideo } from '@gk/search';
import { isRefused, judgeVideo, mayUse } from '@gk/dance-board';
import { AppError, isVideoId } from '@gk/shared-types';
import type { Db } from '../db';
import type { DanceVideoCandidate, DanceVideoService } from './dance-video';
import { artistMatcher } from './dance-learn-queue';
import { avoidedChannels, moveProblems } from './dance-problems';
import type { KaraokeGateService } from './karaoke-gate';
import type { SearchService } from './search';

/** What the sound of the two videos said of the start ('': not listened to; 'guess': found, not surely; 'drift': right at first, not later on; 'none': no match; 'parts': matched section by section, D-147). */
export const FIND_SOUNDS = ['', 'sure', 'guess', 'drift', 'none', 'parts'] as const;
export type FindSound = (typeof FIND_SOUNDS)[number];
/** D-139: a dance video, or the song's music video. */
export const FIND_KINDS = ['dance', 'mv'] as const;
export type FindKind = (typeof FIND_KINDS)[number];

/** D-138 — a dance video matched to a karaoke video. */
export interface DanceFind {
  danceVideoId: string;
  kind: FindKind;
  title: string;
  channelTitle: string;
  durationSec: number | null;
  /** D-169: the operator gave its link for this song (not one collected from a channel). */
  given: boolean;
  /** Its length against the karaoke video's. */
  fit: DanceLengthFit;
  mirrored: boolean;
  /** D-157: its channel's dance videos were wrong several times: the automatic choice takes it last. */
  avoid: boolean;
  /** The title says that more than one person dances. */
  group: boolean;
  /** D-141: the title says shorts, one verse, an angle...: left out unless a person chose it. */
  partial: boolean;
  /** D-142: another upload of a video of this song that comes before it: left out unless a person chose it. */
  duplicate: boolean;
  /** D-142: the title says that one person dances. */
  single: boolean;
  /** Dance time = karaoke time + offsetSec. */
  offsetSec: number;
  /** D-147: from these seconds of the karaoke video on, this much more than offsetSec ([]: one start for all of it). */
  sections: TimeSection[];
  sound: FindSound;
  /** D-199: its start was a guess, and it was heard from beginning to end for it. */
  heardWhole?: boolean;
  /** D-200: nothing came of it in time, so the song goes on without it for now. */
  aside?: boolean;
  /** 'use': visitors can choose it. */
  verdict: FindVerdict;
  /** D-139: confirmed by the program (the sound matched surely), not by a person. */
  byProgram: boolean;
  reasons: FindReason[];
  /** The reason in the operator's own words. */
  note: string;
  /** D-139: sent to the dance motion review. One person dances (the operator said; null: not said). */
  solo: boolean | null;
  /** What the look for one person saw (null: not looked at). */
  look: FindLook | null;
  checks: ScanChecks | null;
  /** D-231: its moves were read and kept. */
  scanned: boolean;
  /** D-231: a person sent it on, whatever the look says. */
  said: boolean;
  /** D-231: a music video uploaded by the singer or the label. */
  official: boolean;
}

export interface FindSong {
  songVideoId: string;
  title: string;
  durationSec: number | null;
  /** D-142: its music video was looked for. */
  mvLooked: boolean;
  /** D-143: false when its karaoke video is known not to play inside this site, or did not pass the gate (D-231). */
  playable: boolean;
  /** D-231: what the gate says of its karaoke video. */
  karaoke: KaraokeGate;
  /** D-194: false when its karaoke video has the melody removed, chorus or another key: nothing goes on by itself until it has the ordinary one. */
  ordinary: boolean;
  finds: DanceFind[];
}

export interface FindIntake {
  added: number;
  known: number;
  /** Added, but much shorter or longer than the song, or a piece or angle by its title (shown apart). */
  unfit: number;
  /** Cannot be played here (live, no embedding), private or removed. */
  unplayable: number;
}

export interface FindAutoStep extends FindIntake {
  /** The song looked for ('' when only waiting videos were taken in, or nothing was left). */
  songVideoId: string;
  /** 'more': call again; 'done': no song left; 'busy': the day's songs or budget are used up. */
  state: 'more' | 'done' | 'busy';
}

export interface FindChange {
  offsetSec?: number;
  sections?: readonly TimeSection[];
  sound?: FindSound;
  /** D-199: heard from beginning to end; a new start is not. */
  heardWhole?: boolean;
  verdict?: FindVerdict;
  byProgram?: boolean;
  reasons?: readonly FindReason[];
  note?: string;
  solo?: boolean | null;
  said?: boolean | undefined;
  look?: FindLook;
  checks?: ScanChecks | null;
}

type Refusal = 'budget' | 'not_configured' | 'paused';
const DAY_MS = 24 * 3_600_000;
/** YouTube API data may be kept 30 days at most: read again after 25 days, cleared after 29. */
const REFRESH_MS = 25 * DAY_MS;
/** D-169: a video whose length is not known is asked about again after this long: short ones cannot be told without it. */
const NO_LENGTH_MS = 6 * 3_600_000;
const KEEP_MS = 29 * DAY_MS;
/** A song without a karaoke video that plays is looked for again after this long. */
const SWAP_AGAIN_MS = 7 * DAY_MS;
/** D-153: two versions of a song in one channel run alike when their lengths differ by this much at most. */
const SAME_LENGTH_SEC = 2;
/** Songs matched automatically a day: three searches each at most (300 units), so the visitors' search keeps most of the budget. */
export const FIND_AUTO_SONGS_PER_DAY = 12;
/** A karaoke video shorter or longer than this is not one song. */
const SONG_SEC = { shortest: 90, longest: 480 } as const;
/** Most dance videos offered to a visitor for one song. */
const MATCHED_MAX = 10;
const MUSIC_VIDEOS_MAX = 3;
const PROVIDER_PAGE = 50;

/** Said of a video the program chose and the gate refused. */
const GATE_NOTE = '심사에서 탈락';
const readLook = (look: string | null): FindLook | null => ((FIND_LOOKS as readonly string[]).includes(look ?? '-') ? (look as FindLook) : null);
const none = (): FindIntake => ({ added: 0, known: 0, unfit: 0, unplayable: 0 });
const clean = (value: string) => value.slice(0, 200);
const strings = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : null);
const regionOf = (video: RawVideo) => JSON.stringify({ embeddable: video.embeddable, blockedIn: video.blockedIn, allowedIn: video.allowedIn, channelId: video.channelId });

/** D-231: the moves of the dance video (f) were read, and kept. */
const SCANNED = 'EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = f.dance_video_id)';

/** Karaoke videos (r) of the dance work that are not the ordinary backing track. */
const OTHER_VERSION = `r.version <> 'standard' AND r.song_key <> '' AND r.video_id IN (
         SELECT song_video_id FROM dance_find_songs WHERE NOT hidden
         UNION SELECT song_video_id FROM learned_song_links
         UNION SELECT song_video_id FROM dance_inbox WHERE status = 'ready'
         UNION SELECT song_video_id FROM song_work)`;

/** Which of two uploads stays: a person's choice, then what is shown, then the one found first. */
const standing = (find: DanceFind): number => (find.verdict === 'use' ? (find.byProgram ? 1 : 0) : 2);
/** D-142 — of the same video uploaded several times, one stays; a person's O always does. */
/** What the titles tell of the listed songs and videos: the list is read for every step of the work. */
const songInfoOf = readOnce((title = '', channelTitle = '') => parseSongInfo(title, channelTitle));
const isPartial = readOnce((title = '', song, kind) => partialTitle(title, song, kind === 'mv' ? 'mv' : 'dance'));
const isOwnSteps = readOnce((title = '', song) => ownSteps(title, song));
const namesBoth = readOnce((title = '', channelTitle = '', songTitle = '', artist = '') => namesSongAndSinger({ title, channelTitle }, { songTitle, artist }));

function markDuplicates(finds: DanceFind[]): void {
  // D-225: another upload of what the operator passed over is as little use.
  const kept = finds.filter((find) => find.kind === 'dance' && find.verdict === 'drop' && find.note === PASSED_NOTE);
  const able = finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !find.partial && find.fit !== 'short' && find.fit !== 'long');
  for (const find of able.sort((a, b) => standing(a) - standing(b))) {
    if (standing(find) === 0 || !kept.some((other) => sameUpload(other, find))) {
      kept.push(find);
      continue;
    }
    find.duplicate = true;
    if (find.byProgram) Object.assign(find, { verdict: '', byProgram: false });
  }
}

/**
 * D-138 — 안무영상검수: karaoke song by karaoke song, the dance videos that can be played beside it
 * from beginning to end (the singer's own or a cover), with where they start. Those the operator
 * confirmed are what visitors choose from.
 */
export class DanceFindsService {
  constructor(
    private readonly db: Db,
    private readonly search: SearchService,
    private readonly danceVideo: DanceVideoService,
    private readonly now: () => number = () => Date.now(),
    /** D-143: another karaoke video of the song (by the title of one that does not play here). */
    private readonly findPlayable: (title: string, channelTitle: string, search?: boolean) => Promise<string | 'busy' | null> = async () => null,
    /** D-185: an announcement of a karaoke channel, not a song. */
    private readonly isNotice: (video: { title: string; channelId: string }) => boolean = () => false,
    /** D-231: the gate for karaoke videos. */
    private readonly gate: Pick<KaraokeGateService, 'judge'> = { judge: async () => () => ({ state: 'pass', why: 'registered' }) },
  ) {}

  /** The program may take this one of the catalogue for a song. */
  private async fits(row: { video_id: string; title: string; channel_id: string; channel_title: string }): Promise<boolean> {
    return (await this.search.karaokeFit([{ videoId: row.video_id, title: row.title, channelId: row.channel_id, channelTitle: row.channel_title }])).length > 0;
  }

  async list(): Promise<FindSong[]> {
    const songs = await this.db.query<{ song_video_id: string; title: string; duration_sec: number | null; mv_looked: boolean; channel_id: string; channel_title: string; other: boolean }>(
      `SELECT s.song_video_id, COALESCE(NULLIF(s.channel_id, ''), r.channel_id, '') AS channel_id, COALESCE(NULLIF(s.channel_title, ''), c.title, '') AS channel_title, s.mv_looked_at IS NOT NULL AS mv_looked, COALESCE(NULLIF(s.title, ''), r.title, '') AS title, s.duration_sec, COALESCE(r.version <> 'standard', false) AS other
         FROM dance_find_songs s LEFT JOIN review_videos r ON r.video_id = s.song_video_id LEFT JOIN review_channels c ON c.channel_id = COALESCE(NULLIF(s.channel_id, ''), r.channel_id) WHERE NOT s.hidden ORDER BY s.added_at DESC, s.song_video_id`,
    );
    const rows = await this.db.query<{ song_video_id: string; dance_video_id: string; kind: string; by_program: boolean; title: string; channel_title: string; soloist: boolean; duration_sec: number | null; mirrored: boolean; is_group: boolean; offset_sec: number; sections: unknown; sound: string; heard_whole: boolean; aside: boolean; verdict: string; reasons: string[]; note: string; solo: boolean | null; said: boolean; look: string | null; checks: unknown; given: boolean; scanned: boolean }>(
      `SELECT f.song_video_id, f.dance_video_id, f.kind, f.by_program, f.title, f.channel_title, f.duration_sec, f.source = 'link' AND i.source IS DISTINCT FROM 'channel' AS given, f.region->>'channelId' IN (SELECT channel_id FROM dance_channels) AS soloist, COALESCE(m.mirrored, f.mirrored) AS mirrored, f.is_group, f.offset_sec, f.sections, f.sound, f.heard_whole, f.verdict, f.reasons, f.note, f.solo, f.said, f.look, f.checks, ${SCANNED} AS scanned,
              EXISTS (SELECT 1 FROM dance_aside a WHERE a.song_video_id = f.song_video_id AND a.dance_video_id = f.dance_video_id AND a.until > $1) AS aside
         FROM dance_finds f LEFT JOIN dance_mirrors m ON m.dance_video_id = f.dance_video_id LEFT JOIN dance_inbox i ON i.dance_video_id = f.dance_video_id ORDER BY f.position, f.dance_video_id`,
      [new Date(this.now()).toISOString()],
    );
    const avoided = await avoidedChannels(this.db);
    const bySong = new Map<string, DanceFind[]>();
    const names = new Map(songs.map((song) => [song.song_video_id, song.title]));
    const lengths = new Map(songs.map((song) => [song.song_video_id, song.duration_sec]));
    const singers = new Map(songs.map((song) => [song.song_video_id, songInfoOf(song.title, song.channel_title).artist]));
    for (const row of rows) {
      const partial = isPartial(row.title, names.get(row.song_video_id) ?? '', row.kind);
      // What the program let in before it knew these words is taken back; a person's O stays.
      const undone = partial && row.by_program;
      const find: DanceFind = {
        danceVideoId: row.dance_video_id,
        kind: row.kind === 'mv' ? 'mv' : 'dance',
        title: row.title,
        channelTitle: row.channel_title,
        durationSec: row.duration_sec,
        // D-169: from the lengths known now; what was stored when one of them was missing would let short ones through for good.
        fit: danceLengthFit(row.duration_sec, lengths.get(row.song_video_id) ?? null),
        given: row.given,
        mirrored: row.mirrored,
        // D-167: a line dance is taken only when nothing else is left.
        avoid: avoided.has(row.channel_title) || (row.kind !== 'mv' && isOwnSteps(row.title, names.get(row.song_video_id) ?? '')),
        group: row.is_group,
        partial,
        duplicate: false,
        // D-233: the registered channels are of one person dancing, whether the title says so or not.
        single: soloTitle(row.title) || (row.soloist === true && !row.is_group),
        offsetSec: Math.round(row.offset_sec * 100) / 100,
        sections: readSections(row.sections),
        sound: (FIND_SOUNDS as readonly string[]).includes(row.sound) ? (row.sound as FindSound) : '',
        heardWhole: row.heard_whole,
        ...(row.aside ? { aside: true } : {}),
        verdict: !undone && (row.verdict === 'use' || row.verdict === 'drop') ? row.verdict : '',
        byProgram: row.by_program && !undone,
        reasons: row.reasons.filter((reason): reason is FindReason => (FIND_REASONS as readonly string[]).includes(reason)),
        note: row.note,
        solo: row.solo,
        said: row.said,
        look: readLook(row.look),
        checks: readScanChecks(row.checks) ?? null,
        scanned: row.scanned,
        official: row.kind === 'mv' && officialUpload(row.channel_title, singers.get(row.song_video_id) ?? ''),
      };
      // D-231: what the program let in and the gate does not let through (any more) is taken back too.
      if (find.byProgram && !mayUse(find)) Object.assign(find, { verdict: '', byProgram: false });
      const list = bySong.get(row.song_video_id);
      if (list) list.push(find);
      else bySong.set(row.song_video_id, [find]);
    }
    for (const finds of bySong.values()) markDuplicates(finds);
    const out: FindSong[] = [];
    const judge = await this.gate.judge();
    for (const song of songs) {
      const karaoke = judge({ videoId: song.song_video_id, title: song.title, channelId: song.channel_id, channelTitle: song.channel_title });
      const plays = await this.search.karaokePlays({ videoId: song.song_video_id, title: song.title, channelId: song.channel_id, channelTitle: song.channel_title });
      const finds = bySong.get(song.song_video_id) ?? [];
      // D-165: another song that came in with this one is taken last, once enough name both song and singer.
      const name = songInfoOf(song.title, song.channel_title);
      const dances = finds.filter((find) => find.kind === 'dance');
      const both = new Set(dances.filter((find) => namesBoth(find.title, find.channelTitle, name.songTitle, name.artist)));
      if (both.size >= NAMED_ENOUGH) for (const find of dances) if (!both.has(find)) find.avoid = true;
      out.push({ songVideoId: song.song_video_id, title: song.title, durationSec: song.duration_sec, mvLooked: song.mv_looked, playable: plays && karaoke.state === 'pass', karaoke, ordinary: !song.other && isOrdinaryTrack(song.title), finds });
    }
    return out;
  }

  /** Puts a karaoke video on the list (or back on it); its title and length are asked for once. */
  async addSong(songVideoId: string): Promise<number | null> {
    const known = (await this.db.query<{ title: string; duration_sec: number | null }>('SELECT title, duration_sec FROM dance_find_songs WHERE song_video_id = $1', [songVideoId]))[0];
    if (known?.title) {
      await this.db.query('UPDATE dance_find_songs SET hidden = false WHERE song_video_id = $1', [songVideoId]);
      return known.duration_sec;
    }
    const video = await this.search.video(songVideoId, null).then((lookup) => (lookup.known ? lookup.video : null), () => null);
    await this.db.query(
      `INSERT INTO dance_find_songs (song_video_id, title, duration_sec, added_at, read_at, channel_id, channel_title) VALUES ($1, $2, $3, $4, $4, $5, $6)
       ON CONFLICT (song_video_id) DO UPDATE SET title = EXCLUDED.title, duration_sec = EXCLUDED.duration_sec, read_at = EXCLUDED.read_at, channel_id = EXCLUDED.channel_id, channel_title = EXCLUDED.channel_title, hidden = false`,
      [songVideoId, clean(video?.title ?? ''), video?.durationSec ?? null, new Date(this.now()).toISOString(), video?.channelId ?? '', clean(video?.channelTitle ?? '')],
    );
    return video?.durationSec ?? null;
  }

  /** Off the list; what was decided stays, and so does what visitors get. */
  async removeSong(songVideoId: string): Promise<boolean> {
    return (await this.db.query('UPDATE dance_find_songs SET hidden = true WHERE song_video_id = $1 AND NOT hidden RETURNING song_video_id', [songVideoId])).length > 0;
  }

  /**
   * D-185 — announcements and contests that came on the list as if they were songs (before D-138
   * looked for a catalogue number, any new upload did) go off it. What a person settled stays, and
   * so does a video "song - singer" the operator put in: its number may only be missing. Nothing is
   * deleted. Returns how many went.
   */
  async dropNotices(): Promise<number> {
    const rows = await this.db.query<{ id: string; title: string; channel_id: string; channel_title: string; given: boolean }>(
      `SELECT s.id, COALESCE(NULLIF(f.title, ''), r.title, '') AS title, COALESCE(NULLIF(f.channel_id, ''), r.channel_id, '') AS channel_id, COALESCE(NULLIF(f.channel_title, ''), c.title, '') AS channel_title,
              EXISTS (SELECT 1 FROM song_work w WHERE w.song_video_id = s.id AND w.priority <= 2) AS given
         FROM (SELECT song_video_id AS id FROM dance_find_songs WHERE NOT hidden UNION SELECT song_video_id FROM song_work WHERE song_video_id <> '') s
              LEFT JOIN dance_find_songs f ON f.song_video_id = s.id LEFT JOIN review_videos r ON r.video_id = s.id LEFT JOIN review_channels c ON c.channel_id = r.channel_id
        WHERE NOT EXISTS (SELECT 1 FROM dance_finds d WHERE d.song_video_id = s.id AND d.verdict = 'use' AND NOT d.by_program)
          AND NOT EXISTS (SELECT 1 FROM learned_song_links l WHERE l.song_video_id = s.id AND l.timing_confirmed)`,
    );
    const ids = rows
      .filter((row) => row.title !== '' && this.isNotice({ title: row.title, channelId: row.channel_id }))
      .filter((row) => !row.given || isKaraokeNotice(row.title) || parseSongInfo(row.title, row.channel_title).artist === '')
      .map((row) => row.id);
    if (ids.length === 0) return 0;
    await this.db.tx(async (tx) => {
      await tx.query('UPDATE dance_find_songs SET hidden = true WHERE song_video_id = ANY($1::text[])', [ids]);
      await tx.query('DELETE FROM song_work WHERE song_video_id = ANY($1::text[])', [ids]);
    });
    return ids.length;
  }

  /** Looks for the song's dance videos (the singer's own and covers), and its music video. */
  async find(songVideoId: string, music = false): Promise<FindIntake & { busy: boolean }> {
    const karaokeSec = await this.addSong(songVideoId);
    const { videos, busy } = await this.danceVideo.findAll(songVideoId);
    const intake = await this.put(songVideoId, karaokeSec, 'search', videos);
    if (busy) return { ...intake, busy };
    const more = await this.findExtras(songVideoId, music);
    return { added: intake.added + more.added, known: intake.known + more.known, unfit: intake.unfit + more.unfit, unplayable: 0, busy: more.busy };
  }

  /** D-143, D-194 — can a listed song be worked on: its karaoke video plays here, as far as is known, and is the ordinary backing track? */
  async plays(songVideoId: string): Promise<boolean> {
    const song = (await this.list()).find((entry) => entry.songVideoId === songVideoId);
    return !song || (song.playable && song.ordinary);
  }

  /** D-143 — the next song whose karaoke video does not play here gets one that does; its id, or null when none is waiting. */
  private async swapNext(): Promise<string | null> {
    const silent = (await this.list()).filter((song) => !song.playable || !song.ordinary).map((song) => song.songVideoId);
    if (silent.length === 0) return null;
    const rows = await this.db.query<{ song_video_id: string }>('SELECT song_video_id FROM dance_find_songs WHERE song_video_id = ANY($1::text[]) AND (swap_looked_at IS NULL OR swap_looked_at < $2) ORDER BY added_at, song_video_id LIMIT 1', [silent, new Date(this.now() - SWAP_AGAIN_MS).toISOString()]);
    if (!rows[0]) return null;
    const answer = await this.swap(rows[0].song_video_id);
    // Not now (the day's budget): the other work goes on, it is tried again next time.
    return answer === 'busy' ? null : (answer ?? rows[0].song_video_id);
  }

  /**
   * D-143 — another karaoke video of the song in place of one that does not play here: the given
   * one, or one looked for. The dances found stay with the song, to be timed anew; the old karaoke
   * video is hidden, not deleted. Returns the new video, or null when there is none.
   */
  async swap(songVideoId: string, chosen?: string, search = true): Promise<string | 'busy' | null> {
    const song = (await this.db.query<{ title: string; channel_title: string }>("SELECT COALESCE(NULLIF(s.title, ''), r.title, '') AS title, s.channel_title FROM dance_find_songs s LEFT JOIN review_videos r ON r.video_id = s.song_video_id WHERE s.song_video_id = $1", [songVideoId]))[0];
    if (!song) return null;
    const next = chosen ?? (await this.findPlayable(song.title, song.channel_title, search));
    if (next === 'busy') return 'busy';
    await this.db.query('UPDATE dance_find_songs SET swap_looked_at = $2 WHERE song_video_id = $1', [songVideoId, new Date(this.now()).toISOString()]);
    if (!next || next === songVideoId) return null;
    const unfit = (await this.list()).some((entry) => entry.songVideoId === songVideoId && entry.karaoke.state !== 'pass');
    const karaokeSec = await this.addSong(next);
    const finds = await this.db.query<{ id: string; duration_sec: number | null }>('SELECT dance_video_id AS id, duration_sec FROM dance_finds f WHERE song_video_id = $1 AND NOT EXISTS (SELECT 1 FROM dance_finds n WHERE n.song_video_id = $2 AND n.dance_video_id = f.dance_video_id)', [songVideoId, next]);
    await this.db.tx(async (tx) => {
      // The start belongs to the old karaoke video: only what a person left out stays decided.
      for (const find of finds)
        await tx.query("UPDATE dance_finds SET song_video_id = $2, fit = $4, offset_sec = 0, sections = '[]', sound = '', by_program = false, verdict = CASE WHEN verdict = 'drop' THEN 'drop' ELSE '' END WHERE song_video_id = $1 AND dance_video_id = $3", [songVideoId, next, find.id, danceLengthFit(find.duration_sec, karaokeSec)]);
      await tx.query('UPDATE dance_find_songs n SET mv_looked_at = COALESCE(n.mv_looked_at, o.mv_looked_at), solo_looked_at = COALESCE(n.solo_looked_at, o.solo_looked_at) FROM dance_find_songs o WHERE n.song_video_id = $2 AND o.song_video_id = $1', [songVideoId, next]);
      await tx.query('UPDATE dance_find_songs SET hidden = true WHERE song_video_id = $1', [songVideoId]);
      // D-225, D-231: what does not pass the gate keeps no finished dance: it is finished with the new one.
      if (unfit) await tx.query('UPDATE learned_song_links SET timing_confirmed = false WHERE song_video_id = $1', [songVideoId]);
      await tx.query('UPDATE song_work SET song_video_id = $2 WHERE song_video_id = $1 AND NOT EXISTS (SELECT 1 FROM song_work WHERE song_video_id = $2)', [songVideoId, next]);
      await tx.query("UPDATE dance_inbox SET song_video_id = $2 WHERE song_video_id = $1 AND status = 'ready'", [songVideoId, next]);
      await moveProblems(tx, songVideoId, next);
    });
    return next;
  }

  /**
   * D-153 — the ordinary backing track for what is linked to another version of the song (melody
   * removed, chorus, another key): the same channel's first, then another registered channel's.
   * Read from the review catalogue only. The same channel's runs alike (D-105), so the start and
   * what was decided go with it. For any other the start has to be set anew, so a song that has a
   * start already is left as it is. Returns the new video, or null when nothing was changed.
   */
  async toStandard(songVideoId: string): Promise<string | null> {
    const options = await this.db.query<{ video_id: string; title: string; channel_id: string; channel_title: string; alike: boolean }>(
      `SELECT n.video_id, n.title, n.channel_id, COALESCE(c.title, '') AS channel_title,
              n.song_key = r.song_key AND (n.duration_sec IS NULL OR r.duration_sec IS NULL OR abs(n.duration_sec - r.duration_sec) <= ${SAME_LENGTH_SEC}) AS alike
         FROM review_videos r
         JOIN review_videos n ON n.version = 'standard' AND n.song_key <> ''
              AND (n.song_key = r.song_key OR (split_part(r.song_key, '|', 3) <> '' AND substr(n.song_key, strpos(n.song_key, '|') + 1) = substr(r.song_key, strpos(r.song_key, '|') + 1)))
         LEFT JOIN review_channels c ON c.channel_id = n.channel_id
         LEFT JOIN review_results v ON v.video_id = n.video_id AND v.country = 'KR'
        WHERE r.video_id = $1 AND r.version <> 'standard' AND r.song_key <> ''
          AND n.gone_at IS NULL AND n.embeddable IS NOT FALSE AND n.live = false AND v.verdict IS DISTINCT FROM 'refused'
          AND NOT EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = n.video_id)
        ORDER BY alike DESC, (n.song_key = r.song_key) DESC, (v.verdict IS NOT DISTINCT FROM 'verified') DESC, n.rank, n.video_id LIMIT 20`,
      [songVideoId],
    );
    for (const option of options) {
      if (!(await this.fits(option))) continue;
      if (!option.alike && (await this.hasStart(songVideoId))) return null;
      await this.moveSong(songVideoId, option.video_id, option.alike);
      return option.video_id;
    }
    return null;
  }

  /**
   * D-157 — the operator wants the ordinary backing track for this song, whatever it takes: as
   * toStandard; failing that, another channel's from the catalogue, or one looked for, with the
   * start to be set anew. What visitors have stays with the old one until the new one is finished.
   */
  async wantStandard(songVideoId: string): Promise<{ swapped: string | null; retime: boolean } | 'busy'> {
    const alike = await this.toStandard(songVideoId);
    if (alike) return { swapped: alike, retime: false };
    const rows = await this.db.query<{ video_id: string; title: string; channel_id: string; channel_title: string }>(
      `SELECT n.video_id, n.title, n.channel_id, COALESCE(c.title, '') AS channel_title
         FROM review_videos r JOIN review_videos n ON n.version = 'standard' AND n.video_id <> r.video_id
              AND split_part(r.song_key, '|', 3) <> '' AND substr(n.song_key, strpos(n.song_key, '|') + 1) = substr(r.song_key, strpos(r.song_key, '|') + 1)
         LEFT JOIN review_channels c ON c.channel_id = n.channel_id
         LEFT JOIN review_results v ON v.video_id = n.video_id AND v.country = 'KR'
        WHERE r.video_id = $1 AND n.gone_at IS NULL AND n.embeddable IS NOT FALSE AND n.live = false AND v.verdict IS DISTINCT FROM 'refused'
          AND NOT EXISTS (SELECT 1 FROM dance_blocked_videos b WHERE b.video_id = n.video_id)
        ORDER BY (v.verdict IS NOT DISTINCT FROM 'verified') DESC, n.rank, n.video_id LIMIT 20`,
      [songVideoId],
    );
    for (const row of rows) {
      if (!(await this.fits(row))) continue;
      return { swapped: (await this.swap(songVideoId, row.video_id)) as string | null, retime: true };
    }
    const title = (await this.db.query<{ title: string; channel_title: string }>('SELECT title, channel_title FROM dance_find_songs WHERE song_video_id = $1', [songVideoId]))[0];
    const found = title ? await this.findPlayable(title.title, title.channel_title) : null;
    if (found === 'busy') return 'busy';
    // The search may know the song only in another version too: then it stays as it is.
    if (!found || (await this.db.query("SELECT 1 FROM review_videos WHERE video_id = $1 AND version <> 'standard'", [found])).length > 0) return { swapped: null, retime: false };
    return { swapped: (await this.swap(songVideoId, found)) as string | null, retime: true };
  }

  /** Mirrored, as a person said, or as the title does. */
  async isMirrored(danceVideoId: string): Promise<boolean> {
    const rows = await this.db.query<{ mirrored: boolean }>(
      `SELECT mirrored FROM (SELECT mirrored, 0 AS o FROM dance_mirrors WHERE dance_video_id = $1
         UNION ALL SELECT bool_or(mirrored), 1 FROM (SELECT mirrored FROM dance_finds WHERE dance_video_id = $1 UNION ALL SELECT mirrored FROM dance_inbox WHERE dance_video_id = $1) t) m
        WHERE mirrored IS NOT NULL ORDER BY o LIMIT 1`,
      [danceVideoId],
    );
    return rows[0]?.mirrored === true;
  }

  /** D-157 — a person said whether the dance video is mirrored; the title is not asked any more. */
  async setMirrored(danceVideoId: string, mirrored: boolean): Promise<void> {
    await this.db.query('INSERT INTO dance_mirrors (dance_video_id, mirrored) VALUES ($1, $2) ON CONFLICT (dance_video_id) DO UPDATE SET mirrored = EXCLUDED.mirrored', [danceVideoId, mirrored]);
  }

  /** A start was set or confirmed for a dance against this karaoke video. */
  private async hasStart(songVideoId: string): Promise<boolean> {
    const rows = await this.db.query(
      `SELECT 1 FROM learned_song_links WHERE song_video_id = $1 AND (timing_confirmed OR offset_sec <> 0)
       UNION ALL SELECT 1 FROM dance_finds WHERE song_video_id = $1 AND (verdict = 'use' OR offset_sec <> 0) LIMIT 1`,
      [songVideoId],
    );
    return rows.length > 0;
  }

  /** D-158 — the same song came in once more with another karaoke video: its dances go to the one that is finished, to be timed there. */
  async mergeSong(from: string, to: string): Promise<void> {
    await this.addSong(to);
    // Its starts belong to the other karaoke video.
    await this.db.query("UPDATE dance_finds SET offset_sec = 0, sections = '[]', sound = '', by_program = false, verdict = CASE WHEN verdict = 'drop' THEN 'drop' ELSE '' END WHERE song_video_id = $1", [from]);
    await this.db.query('UPDATE learned_song_links SET offset_sec = 0, timing_confirmed = false WHERE song_video_id = $1', [from]);
    await this.moveSong(from, to, false);
  }

  /** Everything linked to one karaoke video goes to another of the same song; `alike`: with its start and what was decided. */
  private async moveSong(from: string, to: string, alike: boolean): Promise<void> {
    await this.db.tx(async (tx) => {
      const listed = await tx.query('SELECT 1 FROM dance_find_songs WHERE song_video_id = $1 AND NOT hidden', [from]);
      if (listed.length > 0) {
        // Its title and length are the catalogue's, as old as they were read there (30 days at most).
        await tx.query(
          `INSERT INTO dance_find_songs (song_video_id, title, duration_sec, added_at, read_at, channel_id, channel_title, mv_looked_at, solo_looked_at)
           SELECT r.video_id, left(r.title, 200), r.duration_sec, o.added_at, r.checked_at, r.channel_id, left(COALESCE(c.title, ''), 200), o.mv_looked_at, o.solo_looked_at
             FROM review_videos r LEFT JOIN review_channels c ON c.channel_id = r.channel_id, dance_find_songs o
            WHERE r.video_id = $2 AND o.song_video_id = $1
           ON CONFLICT (song_video_id) DO UPDATE SET hidden = false, mv_looked_at = COALESCE(dance_find_songs.mv_looked_at, EXCLUDED.mv_looked_at), solo_looked_at = COALESCE(dance_find_songs.solo_looked_at, EXCLUDED.solo_looked_at)`,
          [from, to],
        );
        // Of a dance on both lists, the one something was decided for stays (the new video's first).
        await tx.query(
          `DELETE FROM dance_finds n USING dance_finds o WHERE n.song_video_id = $2 AND o.song_video_id = $1 AND o.dance_video_id = n.dance_video_id
              AND n.verdict = '' AND n.offset_sec = 0 AND (o.verdict <> '' OR o.offset_sec <> 0)`,
          [from, to],
        );
        const finds = await tx.query<{ id: string; duration_sec: number | null; karaoke_sec: number | null }>(
          `SELECT f.dance_video_id AS id, f.duration_sec, s.duration_sec AS karaoke_sec FROM dance_finds f, dance_find_songs s
            WHERE f.song_video_id = $1 AND s.song_video_id = $2 AND NOT EXISTS (SELECT 1 FROM dance_finds n WHERE n.song_video_id = $2 AND n.dance_video_id = f.dance_video_id)`,
          [from, to],
        );
        for (const find of finds)
          await tx.query(
            `UPDATE dance_finds SET song_video_id = $2, fit = CASE WHEN $4::boolean THEN fit ELSE $5 END, sound = CASE WHEN $4::boolean THEN sound ELSE '' END,
                    sections = CASE WHEN $4::boolean THEN sections ELSE '[]' END WHERE song_video_id = $1 AND dance_video_id = $3`,
            [from, to, find.id, alike, danceLengthFit(find.duration_sec, find.karaoke_sec)],
          );
        await tx.query('UPDATE dance_find_songs SET hidden = true WHERE song_video_id = $1', [from]);
      }
      // The new video's own link stays when its start was set; otherwise it takes over the old one's.
      await tx.query(
        `INSERT INTO learned_song_links AS l (dance_video_id, song_video_id, auto, offset_sec, timing_confirmed, review, review_at, linked_at)
         SELECT dance_video_id, $2, auto, offset_sec, timing_confirmed, review, review_at, linked_at FROM learned_song_links WHERE song_video_id = $1 AND dance_video_id <> $2
         ON CONFLICT (dance_video_id, song_video_id) DO UPDATE SET auto = l.auto AND EXCLUDED.auto, offset_sec = EXCLUDED.offset_sec, timing_confirmed = EXCLUDED.timing_confirmed, review = EXCLUDED.review, review_at = EXCLUDED.review_at
           WHERE NOT l.timing_confirmed AND (EXCLUDED.timing_confirmed OR l.offset_sec = 0)`,
        [from, to],
      );
      await tx.query('DELETE FROM learned_song_links WHERE song_video_id = $1 AND dance_video_id <> $2', [from, to]);
      await tx.query('UPDATE learn_attempts SET song_video_id = $2 WHERE song_video_id = $1', [from, to]);
      await tx.query("UPDATE dance_inbox SET song_video_id = $2, song_label = COALESCE((SELECT left(title, 200) FROM review_videos WHERE video_id = $2), song_label) WHERE song_video_id = $1 AND status = 'ready'", [from, to]);
      // One row a song on the work list: the one further on stays.
      await tx.query(
        `DELETE FROM song_work WHERE song_video_id IN ($1, $2) AND id <> (SELECT id FROM song_work WHERE song_video_id IN ($1, $2)
            ORDER BY (status = 'doing') DESC, (status = 'motion') DESC, (searched_at IS NOT NULL) DESC, priority, id LIMIT 1)`,
        [from, to],
      );
      await tx.query('UPDATE song_work SET song_video_id = $2 WHERE song_video_id = $1', [from, to]);
      await moveProblems(tx, from, to);
    });
  }

  /** D-153 — every dance linked to another version gets the ordinary one the catalogue has by now. Returns how many songs changed. */
  async standardFirst(): Promise<number> {
    const rows = await this.db.query<{ id: string }>(
      `SELECT r.video_id AS id FROM review_videos r WHERE ${OTHER_VERSION} ORDER BY r.video_id`,
    );
    let changed = 0;
    for (const row of rows) if (await this.toStandard(row.id)) changed += 1;
    return changed;
  }

  /** What was not looked for with the song's dances: one person dancing it (D-142), and with `music` its music video. */
  private async findExtras(songVideoId: string, music: boolean): Promise<FindIntake & { busy: boolean }> {
    const solo = await this.findSolo(songVideoId);
    if (solo.busy || !music) return solo;
    const video = await this.findMusicVideo(songVideoId);
    return { added: solo.added + video.added, known: solo.known + video.known, unfit: solo.unfit + video.unfit, unplayable: 0, busy: video.busy };
  }

  /** D-142 — one person dancing the song, asked for by name ("1인 안무"): one search a month at most. */
  private async findSolo(songVideoId: string): Promise<FindIntake & { busy: boolean }> {
    const song = (await this.db.query<{ duration_sec: number | null; fresh: boolean | null }>('SELECT duration_sec, solo_looked_at > $2 AS fresh FROM dance_find_songs WHERE song_video_id = $1', [songVideoId, new Date(this.now() - REFRESH_MS).toISOString()]))[0];
    if (!song || song.fresh === true) return { ...none(), busy: false };
    // The same words as in the first search of a new song: answered from the cache then, at no cost.
    const found = await this.search.danceVideos({ videoId: songVideoId, admit: () => true, solo: true }).catch((error: unknown) => (error instanceof AppError && error.status === 404 ? { videos: [], reason: null } : null));
    if (!found || found.reason === 'budget' || found.reason === 'limit') return { ...none(), busy: true };
    const intake = await this.put(songVideoId, song.duration_sec, 'search', found.videos);
    await this.db.query('UPDATE dance_find_songs SET solo_looked_at = $2 WHERE song_video_id = $1', [songVideoId, new Date(this.now()).toISOString()]);
    return { ...intake, busy: false };
  }

  /** D-168 — dances of the song asked for in other words (one search); `busy`: not now. */
  async findOther(songVideoId: string): Promise<FindIntake & { busy: boolean }> {
    const karaokeSec = await this.addSong(songVideoId);
    const found = await this.search.danceVideos({ videoId: songVideoId, admit: () => true, solo: true, other: true }).catch((error: unknown) => (error instanceof AppError && error.status === 404 ? { videos: [], reason: null } : null));
    if (!found || found.reason === 'budget' || found.reason === 'limit') return { ...none(), busy: true };
    return { ...(await this.put(songVideoId, karaokeSec, 'search', found.videos)), busy: false };
  }

  /** D-233 — dances of the song from the lists of the registered channels. */
  async addListed(songVideoId: string, videos: readonly RawVideo[]): Promise<FindIntake> {
    return this.put(songVideoId, await this.addSong(songVideoId), 'search', videos);
  }

  /** D-139 — the song's music video: one search a month at most. */
  async findMusicVideo(songVideoId: string, /** D-225: those there are were passed over: asked once more, for others. */ again = false): Promise<FindIntake & { busy: boolean }> {
    const song = (await this.db.query<{ duration_sec: number | null; fresh: boolean | null }>('SELECT duration_sec, mv_looked_at > $2 AS fresh FROM dance_find_songs WHERE song_video_id = $1', [songVideoId, new Date(this.now() - REFRESH_MS).toISOString()]))[0];
    if (!song || (song.fresh === true && !again)) return { ...none(), busy: false };
    const without = again ? (await this.db.query<{ id: string }>("SELECT dance_video_id AS id FROM dance_finds WHERE song_video_id = $1 AND kind = 'mv'", [songVideoId])).map((row) => row.id) : [];
    // A karaoke video that is gone has none; anything else is tried again.
    const videos = await this.search.musicVideos(songVideoId, without).catch((error: unknown) => (error instanceof AppError && error.status === 404 ? [] : null));
    if (videos === null) return { ...none(), busy: true };
    const intake = await this.put(songVideoId, song.duration_sec, 'search', videos, 'mv');
    await this.db.query('UPDATE dance_find_songs SET mv_looked_at = $2 WHERE song_video_id = $1', [songVideoId, new Date(this.now()).toISOString()]);
    return { ...intake, busy: false };
  }

  /** Puts pasted dance videos on a song's list (1 unit). */
  async paste(songVideoId: string, ids: readonly string[], kind: FindKind = 'dance'): Promise<FindIntake | Refusal> {
    const wanted = [...new Set(ids)].filter((id) => isVideoId(id) && id !== songVideoId);
    if (wanted.length === 0) return none();
    const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos(wanted));
    if (!answer.ok) return answer.reason;
    const karaokeSec = await this.addSong(songVideoId);
    const playable = wanted.flatMap((id) => answer.value.videos.find((video) => video.videoId === id && danceInboxSkip(video) === null) ?? []);
    return { ...(await this.put(songVideoId, karaokeSec, 'link', playable, kind)), unplayable: wanted.length - playable.length };
  }

  /**
   * The automatic matching, one step: first the dance videos already paired with a karaoke song
   * (pasted or from a registered channel), then one person dancing for a listed song that has a
   * dance and was not asked for that, then the next song likely to have a dance.
   */
  async autoStep(danceArtists: readonly string[] = []): Promise<FindAutoStep> {
    const waiting = await this.takeWaiting();
    if (waiting && waiting !== 'busy') return { ...waiting, songVideoId: '', state: 'more' };
    if (waiting === 'busy') return { ...none(), songVideoId: '', state: 'busy' };
    const swapped = await this.swapNext();
    if (swapped) return { ...none(), songVideoId: swapped, state: 'more' };
    const songs = await this.list();
    const silent = songs.filter((song) => !song.playable).map((song) => song.songVideoId);
    const lacking = (
      await this.db.query<{ song_video_id: string }>(
        `SELECT s.song_video_id FROM dance_find_songs s
          WHERE NOT s.hidden AND NOT (s.song_video_id = ANY($1::text[])) AND s.solo_looked_at IS NULL
            AND EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = s.song_video_id AND f.kind = 'dance' AND (f.verdict = 'use' OR (f.verdict = '' AND f.fit IN ('fits', 'unknown'))))
          ORDER BY s.added_at DESC, s.song_video_id LIMIT 1`,
        [silent],
      )
    )[0]?.song_video_id;
    if (lacking) {
      if (!(await this.danceVideo.admitAutoSong(FIND_AUTO_SONGS_PER_DAY))) return { ...none(), songVideoId: '', state: 'busy' };
      const { busy, ...intake } = await this.findExtras(lacking, false);
      return { ...intake, songVideoId: lacking, state: busy ? 'busy' : 'more' };
    }
    const next = await this.nextSong(danceArtists);
    if (!next) return { ...none(), songVideoId: '', state: 'done' };
    if (!(await this.danceVideo.admitAutoSong(FIND_AUTO_SONGS_PER_DAY))) return { ...none(), songVideoId: '', state: 'busy' };
    const { busy, ...intake } = await this.find(next);
    // Not looked for after all: it is offered again another day.
    if (busy && intake.added === 0) await this.db.query('DELETE FROM dance_find_songs s WHERE song_video_id = $1 AND NOT EXISTS (SELECT 1 FROM dance_finds f WHERE f.song_video_id = s.song_video_id)', [next]);
    return { ...intake, songVideoId: next, state: busy ? 'busy' : 'more' };
  }

  /** Null when nothing waits. */
  private async takeWaiting(): Promise<FindIntake | 'busy' | null> {
    const rows = await this.db.query<{ dance_video_id: string; song_video_id: string }>(
      `SELECT i.dance_video_id, i.song_video_id FROM dance_inbox i
        WHERE i.status = 'ready' AND i.song_video_id <> '' AND i.taken_at IS NULL
        ORDER BY i.added_at, i.dance_video_id LIMIT $1`,
      [PROVIDER_PAGE],
    );
    if (rows.length === 0) return null;
    const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos(rows.map((row) => row.dance_video_id)));
    if (!answer.ok) return 'busy';
    const total = none();
    for (const songVideoId of new Set(rows.map((row) => row.song_video_id))) {
      const ids = rows.filter((row) => row.song_video_id === songVideoId).map((row) => row.dance_video_id);
      const videos = answer.value.videos.filter((video) => ids.includes(video.videoId) && danceInboxSkip(video) === null);
      const intake = await this.put(songVideoId, await this.addSong(songVideoId), 'link', videos);
      total.added += intake.added;
      total.known += intake.known;
      total.unfit += intake.unfit;
      total.unplayable += ids.length - videos.length;
    }
    await this.db.query('UPDATE dance_inbox SET taken_at = $2 WHERE dance_video_id = ANY($1::text[])', [rows.map((row) => row.dance_video_id), new Date(this.now()).toISOString()]);
    return total;
  }

  /**
   * The next karaoke video whose song (in any channel) is not on the list. Only songs likely to
   * have a dance are looked for, as each costs the day's budget: those of the listed dance singers,
   * then of singers whose dance was found for another song, then those sung here. What is not a
   * song is passed over: no singer in the title, no catalogue number in a channel that numbers its
   * songs, or not as long as a song.
   */
  private async nextSong(danceArtists: readonly string[]): Promise<string | null> {
    const isListed = artistMatcher(danceArtists);
    const artists = await this.db.query<{ artist: string }>("SELECT DISTINCT split_part(song_key, '|', 3) AS artist FROM review_videos WHERE gone_at IS NULL AND version = 'standard' AND split_part(song_key, '|', 3) <> ''");
    const listed = artists.map((row) => row.artist).filter(isListed);
    const rows = await this.db.query<{ video_id: string; channel_id: string; title: string; channel_title: string }>(
      `WITH plays AS (SELECT video_id, SUM(ok_count) AS n FROM playback_reports GROUP BY video_id HAVING SUM(ok_count) > 0),
            had AS (SELECT s.song_video_id, substr(r.song_key, strpos(r.song_key, '|') + 1) AS song
                      FROM dance_find_songs s LEFT JOIN review_videos r ON r.video_id = s.song_video_id AND r.song_key <> ''),
            danced AS (SELECT DISTINCT split_part(r.song_key, '|', 3) AS artist FROM dance_finds f JOIN review_videos r ON r.video_id = f.song_video_id
                        WHERE f.fit = 'fits' AND f.verdict <> 'drop' AND f.kind = 'dance'),
            numbered AS (SELECT channel_id FROM review_videos GROUP BY channel_id HAVING COUNT(*) FILTER (WHERE catalog <> '') * 2 > COUNT(*)),
            songs AS (SELECT r.video_id, r.channel_id, r.title, COALESCE(c.title, '') AS channel_title, COALESCE(v.verdict = 'verified', false) AS verified, r.rank, COALESCE(p.n, 0) AS n,
                             CASE WHEN split_part(r.song_key, '|', 3) = ANY($1::text[]) THEN 0
                                  WHEN split_part(r.song_key, '|', 3) IN (SELECT artist FROM danced) THEN 1
                                  WHEN p.n > 0 THEN 2 END AS turn
                        FROM review_videos r LEFT JOIN plays p ON p.video_id = r.video_id
                             LEFT JOIN review_channels c ON c.channel_id = r.channel_id
                             LEFT JOIN review_results v ON v.video_id = r.video_id AND v.country = 'KR'
                       WHERE r.gone_at IS NULL AND v.verdict IS DISTINCT FROM 'refused' AND r.embeddable IS NOT FALSE AND r.live = false AND r.version = 'standard' AND split_part(r.song_key, '|', 3) <> ''
                         AND (r.catalog <> '' OR r.channel_id NOT IN (SELECT channel_id FROM numbered))
                         AND (r.duration_sec IS NULL OR r.duration_sec BETWEEN ${SONG_SEC.shortest} AND ${SONG_SEC.longest})
                         AND NOT EXISTS (SELECT 1 FROM had h WHERE h.song_video_id = r.video_id OR h.song = substr(r.song_key, strpos(r.song_key, '|') + 1)))
       SELECT video_id, channel_id, title, channel_title FROM songs WHERE turn IS NOT NULL ORDER BY turn, verified DESC, n DESC, rank, video_id LIMIT 500`,
      [listed],
    );
    // D-143: seen playing by the review first; one known not to play here is passed over.
    for (const row of rows) if (!this.isNotice({ title: row.title, channelId: row.channel_id }) && (await this.fits(row))) return row.video_id;
    return null;
  }

  private async put(songVideoId: string, karaokeSec: number | null, source: 'search' | 'link', videos: readonly RawVideo[], kind: FindKind = 'dance'): Promise<FindIntake> {
    const intake = none();
    const at = new Date(this.now()).toISOString();
    const song = (await this.db.query<{ title: string }>('SELECT title FROM dance_find_songs WHERE song_video_id = $1', [songVideoId]))[0]?.title ?? '';
    for (const video of videos) {
      // Taken off every list for good (D-122): only the operator pasting it brings it here.
      if (source === 'search' && (await this.db.query("SELECT 1 FROM learn_attempts WHERE dance_video_id = $1 AND reason = 'excluded'", [video.videoId])).length > 0) continue;
      const fit = danceLengthFit(video.durationSec, karaokeSec);
      const rows = await this.db.query<{ fresh: boolean }>(
        `INSERT INTO dance_finds (song_video_id, dance_video_id, source, title, channel_title, duration_sec, region, fit, mirrored, is_group, read_at, kind)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12)
         ON CONFLICT (song_video_id, dance_video_id) DO UPDATE SET title = EXCLUDED.title, channel_title = EXCLUDED.channel_title, duration_sec = EXCLUDED.duration_sec,
           region = EXCLUDED.region, fit = EXCLUDED.fit, read_at = EXCLUDED.read_at,
           source = CASE WHEN EXCLUDED.source = 'link' THEN 'link' ELSE dance_finds.source END,
           kind = CASE WHEN EXCLUDED.source = 'link' THEN EXCLUDED.kind ELSE dance_finds.kind END
         RETURNING (xmax = 0) AS fresh`,
        [songVideoId, video.videoId, source, clean(video.title), clean(video.channelTitle), video.durationSec, regionOf(video), fit, mirroredTitle(video.title), groupTitle(video.title), at, kind],
      );
      if (!rows[0]?.fresh) {
        intake.known += 1;
        continue;
      }
      intake.added += 1;
      if (fit === 'short' || fit === 'long' || partialTitle(video.title, song, kind)) intake.unfit += 1;
    }
    return intake;
  }

  /** D-181: what the program decided for a video is right, the operator says. */
  async confirm(songVideoId: string, danceVideoId: string): Promise<void> {
    await this.db.query("UPDATE dance_finds SET by_program = false WHERE song_video_id = $1 AND dance_video_id = $2 AND verdict = 'use'", [songVideoId, danceVideoId]);
  }

  /** What the operator (or the look, or the sound) says of one video of a song. */
  async change(songVideoId: string, danceVideoId: string, change: FindChange): Promise<boolean> {
    const at = new Date(this.now()).toISOString();
    // D-231: the program may only let through what the gate does, whatever version of it asks.
    if (change.verdict === 'use' && change.byProgram === true) {
      const find = (await this.list()).find((song) => song.songVideoId === songVideoId)?.finds.find((one) => one.danceVideoId === danceVideoId);
      const { state } = find ? judgeVideo({ ...find, verdict: '', byProgram: true }) : { state: 'pass' };
      if (state === 'refused') return this.change(songVideoId, danceVideoId, { ...change, verdict: 'drop', byProgram: false, reasons: ['other'], note: GATE_NOTE });
      if (state === 'unseen') return this.change(songVideoId, danceVideoId, { ...change, verdict: '', byProgram: false });
    }
    // D-156: what the sound only guesses never replaces a start visitors have.
    const guess = change.verdict === undefined && (change.sound === 'guess' || change.sound === 'drift' || change.sound === 'none');
    if (guess && (await this.db.query("SELECT 1 FROM dance_finds WHERE song_video_id = $1 AND dance_video_id = $2 AND verdict = 'use'", [songVideoId, danceVideoId])).length > 0) return true;
    const rows = await this.db.query(
      `UPDATE dance_finds SET offset_sec = COALESCE($3::real, offset_sec), sound = COALESCE($4::text, sound), sections = COALESCE($10::jsonb, sections),
              heard_whole = COALESCE($11::boolean, heard_whole AND $4::text IS NULL),
              verdict = COALESCE($5::text, verdict),
              by_program = CASE WHEN $5::text IS NULL THEN by_program ELSE $8::boolean END,
              reasons = CASE WHEN $5::text IS NULL THEN reasons WHEN $5::text = 'drop' THEN $6::text[] ELSE '{}' END,
              note = CASE WHEN $5::text IS NULL THEN note WHEN $5::text = 'drop' THEN $9::text ELSE '' END,
              decided_at = CASE WHEN $5::text IS NULL THEN decided_at WHEN $5::text = '' THEN NULL ELSE $7::timestamptz END
        WHERE song_video_id = $1 AND dance_video_id = $2 RETURNING dance_video_id`,
      [songVideoId, danceVideoId, change.offsetSec ?? null, change.sound ?? null, change.verdict ?? null, [...new Set(change.reasons ?? [])], at, change.byProgram === true && change.verdict === 'use', clean((change.note ?? '').trim()), change.sections ? JSON.stringify(change.sections) : null, change.heardWhole ?? null],
    );
    if (rows.length === 0) return false;
    // D-139: the moves read from it start where it starts, and are not used once it is left out or
    // no longer meant for the motion review.
    if (change.offsetSec !== undefined) await this.db.query('UPDATE learned_song_links SET offset_sec = $3::real WHERE song_video_id = $1 AND dance_video_id = $2 AND NOT ($4::boolean AND timing_confirmed)', [songVideoId, danceVideoId, change.offsetSec, guess]);
    if (change.verdict === 'drop') await this.db.query('UPDATE learned_song_links SET timing_confirmed = false WHERE song_video_id = $1 AND dance_video_id = $2', [songVideoId, danceVideoId]);
    if (change.solo !== undefined && change.solo !== true) await this.db.query('UPDATE learned_song_links SET timing_confirmed = false WHERE dance_video_id = $1', [danceVideoId]);
    // D-157: nothing is left to put right in a video that is not used.
    if (change.verdict === 'drop' || change.solo === false) await this.db.query('UPDATE dance_problems SET fixed_at = now(), updated_at = now() WHERE dance_video_id = $1 AND fixed_at IS NULL', [danceVideoId]);
    // About the video itself, whichever song it is matched to.
    if (change.solo !== undefined) await this.db.query('UPDATE dance_finds SET solo = $2, said = COALESCE($2::boolean, false) AND (said OR $3::boolean) WHERE dance_video_id = $1', [danceVideoId, change.solo, change.said === true]);
    if (change.look !== undefined) await this.db.query('UPDATE dance_finds SET look = $2, checks = $3::jsonb, looked_at = $4 WHERE dance_video_id = $1', [danceVideoId, change.look, change.checks ? JSON.stringify(change.checks) : null, at]);
    return true;
  }

  /** D-231: of dance videos found by their titles alone, those left out of this song before, or refused by the gate in any song: not offered to visitors either. */
  async leftOut(songVideoId: string, videoIds: readonly string[]): Promise<Set<string>> {
    if (videoIds.length === 0) return new Set();
    const rows = await this.db.query<{ song_video_id: string; dance_video_id: string; kind: string; verdict: string; by_program: boolean; solo: boolean | null; said: boolean; is_group: boolean; look: string | null; checks: unknown; scanned: boolean }>(
      `SELECT f.song_video_id, f.dance_video_id, f.kind, f.verdict, f.by_program, f.solo, f.said, f.is_group, f.look, f.checks, ${SCANNED} AS scanned FROM dance_finds f WHERE f.dance_video_id = ANY($1::text[])`,
      [videoIds],
    );
    const out = rows.filter((row) => (row.verdict === 'drop' ? row.song_video_id === songVideoId : row.kind !== 'mv' && isRefused({ kind: 'dance', verdict: row.verdict as FindVerdict, byProgram: row.by_program, group: row.is_group, solo: row.solo, said: row.said, look: readLook(row.look), checks: readScanChecks(row.checks) ?? null, scanned: row.scanned })));
    return new Set(out.map((row) => row.dance_video_id));
  }

  /**
   * What visitors choose from beside a karaoke video: the dance videos confirmed for it, or else
   * those confirmed for the same song in another karaoke video (the start may differ: not synced).
   */
  async matched(songVideoId: string, country: string | null): Promise<DanceVideoCandidate[]> {
    const rows = await this.db.query<{ dance_video_id: string; title: string; channel_title: string; duration_sec: number | null; region: unknown; offset_sec: number; sections: unknown; own: boolean; position: number | string; kind: string; by_program: boolean; song: string; solo: boolean | null; said: boolean; is_group: boolean; look: string | null; checks: unknown; scanned: boolean }>(
      `SELECT DISTINCT ON (f.dance_video_id) f.dance_video_id, f.kind, f.by_program, f.solo, f.said, COALESCE(NULLIF(s.title, ''), o.title, '') AS song, f.title, f.channel_title, f.duration_sec, f.region, f.offset_sec, f.sections, f.song_video_id = $1 AS own, f.position, f.is_group, f.look, f.checks, ${SCANNED} AS scanned
         FROM dance_finds f LEFT JOIN review_videos o ON o.video_id = f.song_video_id AND o.song_key <> ''
              LEFT JOIN dance_find_songs s ON s.song_video_id = f.song_video_id
        WHERE f.verdict = 'use' AND (f.song_video_id = $1 OR substr(o.song_key, strpos(o.song_key, '|') + 1) =
              (SELECT substr(r.song_key, strpos(r.song_key, '|') + 1) FROM review_videos r WHERE r.video_id = $1 AND r.song_key <> ''))
        ORDER BY f.dance_video_id, (f.song_video_id = $1) DESC, f.position`,
      [songVideoId],
    );
    rows.sort((a, b) => Number(a.position) - Number(b.position));
    // D-231: visitors get what passes the gate now, not what was let through once.
    const shown = (row: (typeof rows)[number]) =>
      mayUse({ kind: row.kind === 'mv' ? 'mv' : 'dance', verdict: 'use', byProgram: row.by_program, group: row.is_group, solo: row.solo, said: row.said, look: readLook(row.look), checks: readScanChecks(row.checks) ?? null, scanned: row.scanned, official: officialUpload(row.channel_title, parseSongInfo(row.song, '').artist) });
    // Dances first, then music videos; of each kind, those of this very karaoke video if there are any.
    const chosen = FIND_KINDS.flatMap((kind) => {
      const ofKind = rows.filter((row) => row.kind === kind && !(row.by_program && (partialTitle(row.title, row.song, kind) || !shown(row))));
      // D-142: one person dancing first; of the same video uploaded twice, one.
      ofKind.sort((a, b) => Number(b.solo === true) - Number(a.solo === true) || Number(a.by_program) - Number(b.by_program));
      const once = ofKind.filter((row, i) => kind === 'mv' || !row.by_program || !ofKind.slice(0, i).some((other) => other.own === row.own && sameUpload({ title: other.title, durationSec: other.duration_sec }, { title: row.title, durationSec: row.duration_sec })));
      const own = once.filter((row) => row.own);
      return (own.length > 0 ? own : once).slice(0, kind === 'mv' ? MUSIC_VIDEOS_MAX : MATCHED_MAX);
    });
    const out: DanceVideoCandidate[] = [];
    for (const row of chosen) {
      const region = (row.region ?? {}) as Record<string, unknown>;
      const raw: RawVideo = {
        videoId: row.dance_video_id,
        title: row.title,
        channelId: typeof region.channelId === 'string' ? region.channelId : '',
        channelTitle: row.channel_title,
        durationSec: row.duration_sec,
        embeddable: typeof region.embeddable === 'boolean' ? region.embeddable : null,
        blockedIn: strings(region.blockedIn),
        allowedIn: strings(region.allowedIn),
        viewCount: null,
        live: false,
      };
      if (!(await this.search.danceVideoAllowed(raw, country))) continue;
      const sections = readSections(row.sections);
      out.push({ ...(sections.length > 0 ? { sections } : {}), videoId: row.dance_video_id, title: row.title, channelTitle: row.channel_title, durationSec: row.duration_sec, offsetSec: Math.round(row.offset_sec * 100) / 100, synced: row.own, kind: row.kind === 'mv' ? 'mv' : 'dance' });
    }
    return out;
  }

  /** Reads again what YouTube says of the videos in use before it is too old, and clears the rest in time. */
  async refresh(): Promise<void> {
    const old = new Date(this.now() - REFRESH_MS).toISOString();
    const missing = new Date(this.now() - NO_LENGTH_MS).toISOString();
    const rows = await this.db.query<{ id: string }>(
      `SELECT DISTINCT id FROM (
         SELECT dance_video_id AS id FROM dance_finds WHERE (read_at < $1 OR (duration_sec IS NULL AND read_at < $2)) AND verdict <> 'drop'
         UNION SELECT song_video_id FROM dance_find_songs WHERE (read_at < $1 OR ((duration_sec IS NULL OR channel_title = '') AND read_at < $2)) AND NOT hidden) AS v LIMIT 500`,
      [old, missing],
    );
    try {
      for (let i = 0; i < rows.length; i += PROVIDER_PAGE) {
        const ids = rows.slice(i, i + PROVIDER_PAGE).map((row) => row.id);
        const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos(ids));
        if (!answer.ok) break;
        const at = new Date(this.now()).toISOString();
        for (const video of answer.value.videos) {
          await this.db.query('UPDATE dance_finds SET title = $2, channel_title = $3, duration_sec = $4, region = $5::jsonb, read_at = $6 WHERE dance_video_id = $1', [video.videoId, clean(video.title), clean(video.channelTitle), video.durationSec, regionOf(video), at]);
          await this.db.query('UPDATE dance_find_songs SET title = $2, duration_sec = $3, read_at = $4, channel_id = $5, channel_title = $6 WHERE song_video_id = $1', [video.videoId, clean(video.title), video.durationSec, at, video.channelId, clean(video.channelTitle)]);
        }
      }
    } finally {
      const before = new Date(this.now() - KEEP_MS).toISOString();
      await this.db.query("UPDATE dance_finds SET title = '', channel_title = '', duration_sec = NULL, region = NULL WHERE read_at < $1", [before]);
      await this.db.query("UPDATE dance_find_songs SET title = '', channel_title = '', duration_sec = NULL WHERE read_at < $1", [before]);
    }
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    const run = (): void => {
      this.refresh().catch((error: unknown) => onError?.(error));
      this.standardFirst().catch((error: unknown) => onError?.(error));
      this.dropNotices().catch((error: unknown) => onError?.(error));
    };
    run();
    const timer = setInterval(run, 3_600_000);
    timer.unref();
    return () => clearInterval(timer);
  }
}
