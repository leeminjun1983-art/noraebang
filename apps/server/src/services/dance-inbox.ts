import { danceInboxSkip, danceTitleWords, mirroredTitle, parseSongInfo, partialTitle, scoreSongMatch, tokenize, isOrdinaryTrack, type NameAliases, type RawVideo } from '@gk/search';
import { AppError, isVideoId, type Video } from '@gk/shared-types';
import type { Db } from '../db';
import type { LearnedLibrary, SongMatch } from './dance-learned';
import { inLastHours } from './api-usage';
import type { SearchService } from './search';

/**
 * D-113 — what became of a dance video put in the inbox:
 *  - 'ready': its noraebang song is known; the automatic learning learns it.
 *  - 'no_song': no noraebang song was found from its title; the operator picks one.
 *  - 'skipped': left out (a tutorial, mirrored, a short, not playable here, by the operator, or
 *    D-117: a group, a stage or music video, or a channel's upload that is not a dance).
 * Once learned it is in learned_choreography, and when learning failed in learn_attempts.
 */
export const INBOX_STATUSES = ['ready', 'no_song', 'skipped'] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];
export type InboxSource = 'link' | 'channel';

export interface InboxItem {
  danceVideoId: string;
  source: InboxSource;
  channelId: string;
  title: string;
  songVideoId: string;
  /** The review catalogue's title of the noraebang video ('' when not in it). */
  songTitle: string;
  status: InboxStatus;
  reason: string;
  addedAt: string;
}

export interface DanceChannel {
  channelId: string;
  title: string;
  addedAt: string;
  checkedAt: string | null;
  lastError: string;
  /** Its videos in the inbox that are not learned yet, by status. */
  counts: Record<InboxStatus, number>;
}

/** How many of the videos given were put where. */
export interface InboxIntake {
  added: number;
  ready: number;
  noSong: number;
  skipped: number;
  /** Already in the inbox, learned or tried. */
  known: number;
  /** Private, removed or not a video. */
  missing: number;
}

/** At most this many links in one paste, and videos read from a channel when it is registered. */
export const INBOX_PASTE_MAX = 50;
export const CHANNEL_FIRST_READ = 500;
/** A registered channel is read again after this long (its newest videos only). */
const CHANNEL_RECHECK_MS = 20 * 3_600_000;
const CHANNEL_DAILY_READ = 50;
/** YouTube API data may be kept 30 days at most: the titles kept here are cleared after 29. */
const TITLE_KEEP_MS = 29 * 24 * 3_600_000;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{6,30}$/;

const invalid = (code: string, message: string, status = 400) => new AppError(code, message, { status, module: 'M12' });

/** D-130: song searches for dance videos in any 24 hours (about 100 quota units each: 4,000 at most of the 9,000 a day). */
export const SONG_SEARCHES_PER_DAY = 40;
/** D-130: a video whose song the search did not find is searched again after this long at the earliest. */
const SONG_RESEARCH_MS = 7 * 24 * 3_600_000;

/** D-132: words that say how a noraebang video was made, not which song it is. */
const NOT_SONG_WORDS = new Set(['mr', 'inst', 'instrumental', 'karaoke', 'karaoké', 'karaokê', '노래방', '반주', '반주곡', '반주기', 'ver', 'version', 'key', '키', 'lyrics', '가사', 'tj', 'ky', '금영', '태진', 'with', 'backing', 'vocals', 'official', 'kpop', '무료', 'free']);

/** D-132: a song's own words: what is in brackets and how it was made left out ("SOLO(MR)" → "solo"). */
export function songWords(text: string): string {
  const words = tokenize(text.replace(/[([（［{][^)\]）］}]*[)\]）］}]/g, ' ')).filter((word) => !NOT_SONG_WORDS.has(word) && !/^[-+]?\d+키?$/.test(word));
  return (words.length > 0 ? words : tokenize(text)).join('');
}

/**
 * D-132/D-133: one key for one song: the song's and the singer's own words, in either order (a
 * title read the other way round is the same song); '*' marks those naming the dance title's singer.
 */
function songKey(songTitle: string, artist: string, artistFound: boolean, parts: readonly (readonly string[])[]): string {
  // The two sides are the dance title's two parts (song and singer, whichever is which): the very song it names.
  if (namesTheSong(parts, songTitle, artist)) return '=';
  return `${artistFound ? '*' : ''}|${[songWords(songTitle), songWords(artist)].sort().join('|')}`;
}

/** D-133: words that say what a dance video is, not which song. */
const DANCE_WORDS = new Set(['dance', 'cover', 'practice', 'mirror', 'mirrored', '안무', '커버', '거울모드', '연습', 'choreography', 'full', 'by']);

const BRACKETS = /[([（［{]([^)\]）］}]*)[)\]）］}]/g;

/**
 * D-133: the names one part of a title goes by: the words outside brackets and those inside each
 * ("제니(JENNIE)" → "제니", "jennie"), each as a whole ("좋은 날" is not "날").
 */
export function partNames(text: string): string[] {
  const clean = (words: string[]) => words.filter((word) => !NOT_SONG_WORDS.has(word) && !DANCE_WORDS.has(word) && !/^[-+]?\d+키?$/.test(word)).join(' ');
  const names = [clean(tokenize(text.replace(BRACKETS, ' ')))];
  for (const inside of text.matchAll(BRACKETS)) names.push(clean(tokenize(inside[1] ?? '')));
  return [...new Set(names.filter((name) => name !== ''))];
}

/** D-133: the dance title's two parts (song and singer, whichever is which), each with its names. */
export function danceTitleParts(danceTitle: string): string[][] {
  const info = parseSongInfo(danceTitle);
  const parts = [partNames(info.songTitle), partNames(info.artist)];
  return parts.every((part) => part.length > 0) ? parts : [];
}

/** D-133: a noraebang video's side ("제니 (JENNIE)", "SOLO 노래방") goes by one of the names of a part. */
function sideOf(side: string, part: readonly string[]): boolean {
  return partNames(side).some((name) => part.includes(name));
}

/** D-133: song and singer of a noraebang video are the dance title's two parts, either way round. */
export function namesTheSong(parts: readonly (readonly string[])[], songTitle: string, artist: string): boolean {
  if (parts.length !== 2) return false;
  const [a, b] = parts as [readonly string[], readonly string[]];
  return (sideOf(songTitle, a) && sideOf(artist, b)) || (sideOf(songTitle, b) && sideOf(artist, a));
}

/**
 * D-133 — a second look at a match, apart from the scoring: the noraebang video's song and singer
 * (read either way round) are the dance title's two parts by one of their names. 'sure' when they do,
 * 'check' when the operator should look (a different spelling, or a wrong song).
 */
export function songCheck(danceTitle: string, songVideoTitle: string): 'sure' | 'check' {
  if (!songVideoTitle) return 'check';
  const info = parseSongInfo(songVideoTitle);
  return namesTheSong(danceTitleParts(danceTitle), info.songTitle, info.artist) ? 'sure' : 'check';
}

/**
 * D-131 — why the song search did not settle a dance video's song: no noraebang video came back,
 * none of them is the song the title names, the best one does not name the singer, or two songs
 * match equally well.
 */
/** no_ordinary (D-194): the song is known, but only without its melody, with chorus or in another key. */
export type SongMiss = 'no_karaoke' | 'no_match' | 'no_artist' | 'tie' | 'no_ordinary';

export function songMiss(matches: readonly SongMatch[], karaoke: number): SongMiss {
  const [best, next] = matches;
  if (karaoke === 0) return 'no_karaoke';
  if (!best) return 'no_match';
  if (!best.artistFound) return 'no_artist';
  return next && next.score >= best.score ? 'tie' : 'no_match';
}

/**
 * D-113 — the song a dance video dances, when its title tells it surely enough to learn it
 * without asking: the best match names the singer too and no other song matches as well.
 */
export function surestSong(matches: readonly SongMatch[]): string | null {
  const [best, next] = matches;
  if (!best || !best.artistFound || !best.videos[0]) return null;
  if (next && next.score >= best.score) return null;
  return best.videos[0].videoId;
}

/** D-194 — the ordinary backing track of that song; null when it is there in other versions only. */
const ordinaryOf = (matches: readonly SongMatch[]): { videoId: string; title: string } | null => (surestSong(matches) ? (matches[0]!.videos.find((video) => isOrdinaryTrack(video.title)) ?? null) : null);

/**
 * D-212 — what is searched for when the song and its singer are known: their names as they are. Out
 * of a dance video's title the words such videos share are left out ("solo", "pop", "one"), but the
 * song "SOLO" was searched for by its singer alone.
 */
const askedFor = ({ songTitle, artist }: { songTitle: string; artist: string }): string => tokenize(`${artist} ${songTitle}`).join(' ').slice(0, 100);

/**
 * D-113 — video first: the operator pastes dance video links or registers whole channels of one
 * person dancing songs, and each video is matched to its noraebang song from its title. Reading
 * costs little quota (1 unit per 50 videos), unlike searching (100 units a search).
 */
export class DanceInboxService {
  constructor(
    private readonly db: Db,
    private readonly search: SearchService,
    private readonly learned: LearnedLibrary,
    private readonly aliases: () => Promise<NameAliases>,
    private readonly now: () => number = () => Date.now(),
    /** D-211: songs of the list still wait for a search of the server. */
    private readonly songsWait: () => Promise<boolean> = async () => false,
    /** D-233: the karaoke videos of the known channels whose song a dance title names. */
    private readonly listed: (danceTitle: string) => Promise<Video[] | 'busy'> = async () => [],
  ) {}

  /** Video ids in a pasted text (links or bare ids), in order, without repeats. */
  static videoIds(text: string): string[] {
    const ids: string[] = [];
    for (const part of text.split(/[\s,]+/)) {
      const link = /(?:[?&]v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(part);
      const id = link?.[1] ?? (/^[A-Za-z0-9_-]{11}$/.test(part) ? part : null);
      if (id && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }

  idsOf(text: string): string[] {
    return DanceInboxService.videoIds(text);
  }

  /** D-129: the video's title said it is mirrored (kept after the title itself is cleared), or a person did (D-157). */
  async mirrored(danceVideoId: string): Promise<boolean> {
    const rows = await this.db.query<{ mirrored: boolean }>('SELECT mirrored FROM (SELECT mirrored, 0 AS o FROM dance_mirrors WHERE dance_video_id = $1 UNION ALL SELECT mirrored, 1 FROM dance_inbox WHERE dance_video_id = $1) m ORDER BY o LIMIT 1', [danceVideoId]);
    return rows[0]?.mirrored === true;
  }

  /** Puts pasted dance videos in the inbox (their details: 1 unit per 50). */
  async addVideos(ids: readonly string[]): Promise<InboxIntake | 'budget' | 'not_configured' | 'paused'> {
    const wanted = [...new Set(ids.filter((id) => isVideoId(id)))].slice(0, INBOX_PASTE_MAX);
    // D-118: pasted again by the operator: a scan that failed, or a video the operator skipped,
    // is tried again. What the title rules left out (mirrored, a tutorial ...) stays left out, and
    // so does what the operator took off the lists for good (D-122).
    await this.db.query("DELETE FROM learn_attempts WHERE dance_video_id = ANY($1::text[]) AND reason <> 'excluded'", [wanted]);
    // D-127: the group, stage and length rules were taken away: what they left out is read again.
    await this.db.query("DELETE FROM dance_inbox WHERE dance_video_id = ANY($1::text[]) AND status = 'skipped' AND reason IN ('group', 'moving_camera', 'too_long', 'not_dance', 'mirrored', 'partial')", [wanted]);
    await this.db.query("UPDATE dance_inbox SET status = CASE WHEN song_video_id <> '' THEN 'ready' ELSE 'no_song' END, reason = '' WHERE dance_video_id = ANY($1::text[]) AND status = 'skipped' AND reason = 'operator'", [wanted]);
    const known = await this.knownIds(wanted);
    const fresh = wanted.filter((id) => !known.has(id));
    const intake: InboxIntake = { added: 0, ready: 0, noSong: 0, skipped: 0, known: wanted.length - fresh.length, missing: 0 };
    if (fresh.length === 0) return intake;
    const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos(fresh));
    if (!answer.ok) return answer.reason;
    const found = answer.value.videos.filter((video) => fresh.includes(video.videoId));
    intake.missing = fresh.length - found.length;
    await this.intake(found, 'link', '', intake);
    return intake;
  }

  /**
   * The channel of a pasted text: a channel id or link, a handle ("@name" or its link), or a link
   * of one of its videos. Null when none is found.
   */
  async resolveChannel(text: string): Promise<string | null | 'budget' | 'not_configured' | 'paused'> {
    const input = text.trim();
    const id = /(?:^|\/channel\/)(UC[A-Za-z0-9_-]{6,30})(?:[/?#]|$)/.exec(input)?.[1];
    if (id) return id;
    const handle = /(?:^|youtube\.com\/)(@[\p{L}\p{N}._-]{3,100})(?:[/?#]|$)/u.exec(input)?.[1];
    if (handle) {
      const answer = await this.search.direct(this.search.providerInfo.videosCost, async (provider) => (provider.channelForHandle ? provider.channelForHandle(handle) : { channelId: '', units: 0 }));
      if (!answer.ok) return answer.reason;
      return answer.value.channelId || null;
    }
    const videoId = DanceInboxService.videoIds(input)[0];
    if (!videoId) return null;
    const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos([videoId]));
    if (!answer.ok) return answer.reason;
    return answer.value.videos.find((video) => video.videoId === videoId)?.channelId || null;
  }

  /** Registers a channel and puts its newest videos (at most 200) in the inbox. */
  async addChannel(channelId: string, { search = true } = {}): Promise<{ channel: DanceChannel; intake: InboxIntake } | 'budget' | 'not_configured' | 'paused' | 'not_found'> {
    if (!CHANNEL_ID.test(channelId)) throw invalid('VALIDATION_ERROR', 'invalid channel id');
    const read = await this.readChannel(channelId, CHANNEL_FIRST_READ);
    if (typeof read === 'string') return read;
    if (!read.title && read.videos.length === 0) return 'not_found';
    await this.db.query(
      `INSERT INTO dance_channels (channel_id, title, added_at, checked_at, last_error) VALUES ($1, $2, $3, $3, '')
       ON CONFLICT (channel_id) DO UPDATE SET title = EXCLUDED.title, checked_at = EXCLUDED.checked_at, last_error = ''`,
      [channelId, read.title.slice(0, 200), new Date(this.now()).toISOString()],
    );
    const intake = await this.intakeNew(read.videos, channelId, search);
    const channel = (await this.channels()).find((item) => item.channelId === channelId)!;
    return { channel, intake };
  }

  async removeChannel(channelId: string): Promise<boolean> {
    const rows = await this.db.query('DELETE FROM dance_channels WHERE channel_id = $1 RETURNING channel_id', [channelId]);
    // Its videos not learned yet go with it; what was learned stays.
    await this.db.query('DELETE FROM dance_inbox WHERE channel_id = $1 AND source = $2', [channelId, 'channel']);
    return rows.length > 0;
  }

  async channels(): Promise<DanceChannel[]> {
    const rows = await this.db.query<{ channel_id: string; title: string; added_at: Date; checked_at: Date | null; last_error: string }>(
      'SELECT channel_id, title, added_at, checked_at, last_error FROM dance_channels ORDER BY added_at, channel_id',
    );
    const counts = await this.db.query<{ channel_id: string; status: string; n: string | number }>(
      `SELECT i.channel_id, i.status, count(*) AS n FROM dance_inbox i
        WHERE i.channel_id <> '' AND ${this.openClause('i')} GROUP BY i.channel_id, i.status`,
    );
    return rows.map((row) => {
      const tally: Record<InboxStatus, number> = { ready: 0, no_song: 0, skipped: 0 };
      for (const count of counts) if (count.channel_id === row.channel_id && (INBOX_STATUSES as readonly string[]).includes(count.status)) tally[count.status as InboxStatus] = Number(count.n);
      return { channelId: row.channel_id, title: row.title, addedAt: row.added_at.toISOString(), checkedAt: row.checked_at?.toISOString() ?? null, lastError: row.last_error, counts: tally };
    });
  }

  /** The inbox videos not learned or tried yet, oldest first. */
  async list(): Promise<InboxItem[]> {
    const rows = await this.db.query<{ dance_video_id: string; source: string; channel_id: string; title: string; song_video_id: string; song_title: string | null; status: string; reason: string; added_at: Date }>(
      `SELECT i.dance_video_id, i.source, i.channel_id, i.title, i.song_video_id, r.title AS song_title, i.status, i.reason, i.added_at
         FROM dance_inbox i LEFT JOIN review_videos r ON r.video_id = NULLIF(i.song_video_id, '')
        WHERE ${this.openClause('i')}
        ORDER BY i.added_at, i.dance_video_id LIMIT 2000`,
    );
    return rows.map((row) => ({
      danceVideoId: row.dance_video_id,
      source: row.source === 'channel' ? 'channel' : 'link',
      channelId: row.channel_id,
      title: row.title,
      songVideoId: row.song_video_id,
      songTitle: row.song_title ?? '',
      status: (INBOX_STATUSES as readonly string[]).includes(row.status) ? (row.status as InboxStatus) : 'no_song',
      reason: row.reason,
      addedAt: row.added_at.toISOString(),
    }));
  }

  /** The operator names the song of a video (it is then learned), or leaves it out. */
  async setSong(danceVideoId: string, songVideoId: string): Promise<boolean> {
    if (!isVideoId(songVideoId) || songVideoId === danceVideoId) throw invalid('VALIDATION_ERROR', 'invalid video id');
    const rows = await this.db.query("UPDATE dance_inbox SET song_video_id = $2, status = 'ready', reason = '' WHERE dance_video_id = $1 RETURNING dance_video_id", [danceVideoId, songVideoId]);
    return rows.length > 0;
  }

  async skip(danceVideoId: string): Promise<boolean> {
    const rows = await this.db.query("UPDATE dance_inbox SET status = 'skipped', reason = 'operator' WHERE dance_video_id = $1 RETURNING dance_video_id", [danceVideoId]);
    return rows.length > 0;
  }

  /** D-122: off the lists for good: pasting it again or reading its channel does not bring it back. */
  async exclude(danceVideoId: string): Promise<boolean> {
    const rows = await this.db.query("UPDATE dance_inbox SET status = 'skipped', reason = 'excluded' WHERE dance_video_id = $1 RETURNING dance_video_id", [danceVideoId]);
    return rows.length > 0;
  }

  async remove(danceVideoId: string): Promise<boolean> {
    return (await this.db.query('DELETE FROM dance_inbox WHERE dance_video_id = $1 RETURNING dance_video_id', [danceVideoId])).length > 0;
  }

  /**
   * D-130 — the songs a dance video's title names, looked for with the song search itself (the
   * noraebang videos it finds, any channel), when the reviewed channels' lists do not hold the song
   * (they list a channel's newest videos first, so older songs may not be there yet). One provider call.
   */
  async searchSongs(danceTitle: string, aliases: NameAliases, limit = 5): Promise<SongMatch[]> {
    return (await this.trySearchSongs(danceTitle, aliases, limit))?.matches ?? [];
  }

  /**
   * D-143 — a karaoke video of the same song that plays here, for one that does not: from the
   * reviewed channels' lists, else one song search. `busy`: it could not be searched for now.
   */
  async playableSong(title: string, channelTitle: string, search = true): Promise<string | 'busy' | null> {
    const info = parseSongInfo(title, channelTitle);
    const name = [info.artist, info.songTitle].filter(Boolean).join(' - ');
    if (!info.songTitle) return null;
    return this.songOf(name, search ? 1 : 0, askedFor(info));
  }

  /** D-168 — the same, searched for in other words than songOf does; `busy`: not now. */
  async playableSongOther(title: string, channelTitle: string): Promise<string | 'busy' | null> {
    const info = parseSongInfo(title, channelTitle);
    const name = [info.artist, info.songTitle].filter(Boolean).join(' - ');
    const aliases = await this.aliases();
    const words = askedFor(info);
    if (!info.songTitle || !words) return null;
    const results = await this.search.karaokeForSong(words, 'karaoke 반주 MR');
    return results ? (ordinaryOf(this.rankSongs(name, aliases, await this.search.karaokeFit(results), 3).matches)?.videoId ?? null) : 'busy';
  }

  /** D-144 — the karaoke video of the song a title or a name ("singer - song") tells; `busy`: it could not be searched for now. */
  async songOf(name: string, searches = 1, asked = ''): Promise<string | 'busy' | null> {
    const aliases = await this.aliases();
    if (!asked && danceTitleWords(name, aliases).length === 0) return null;
    const answer = await this.matchSong(name, aliases, { searches }, null, asked);
    return answer.song ?? (answer.searched ? null : 'busy');
  }

  /** null: no search was made (no words to search, the day's quota used up, the provider unavailable). */
  private async trySearchSongs(danceTitle: string, aliases: NameAliases, limit: number, known: readonly SongMatch[] = [], asked = '', /** D-225: nobody looks at what is taken. */ unseen = false): Promise<{ matches: SongMatch[]; karaoke: number } | null> {
    const words = asked || danceTitleWords(danceTitle, aliases).slice(0, 6).join(' ').slice(0, 100);
    if (!words) return null;
    const results = await this.search.karaokeForSong(words);
    if (!results) return null;
    return this.rankSongs(danceTitle, aliases, unseen ? await this.search.karaokeFit(results) : results, limit, known);
  }

  /**
   * The songs found, grouped and ranked best first (D-130, D-132, D-133): what the reviewed
   * channels' lists matched (`known`, their videos offered first) and what the search answered are
   * put together, so a song both name is one song.
   */
  rankSongs(danceTitle: string, aliases: NameAliases, results: readonly Video[], limit: number, known: readonly SongMatch[] = []): { matches: SongMatch[]; karaoke: number } {
    const groups = new Map<string, Omit<SongMatch, 'videos'> & { picks: Array<{ videoId: string; title: string; channelTitle: string; rank: number; score: number; order: number; standard: boolean }> }>();
    let karaoke = 0;
    const parts = danceTitleParts(danceTitle);
    for (const match of known) {
      const key = songKey(match.songTitle, match.artist, match.artistFound, parts);
      const picks = match.videos.map((video, order) => ({ ...video, rank: -1, score: match.score, order: order - 1000, standard: isOrdinaryTrack(video.title) }));
      const group = groups.get(key);
      if (!group) groups.set(key, { songTitle: match.songTitle, artist: match.artist, score: match.score, artistFound: match.artistFound, picks });
      else group.picks.push(...picks.filter((pick) => !group.picks.some((have) => have.videoId === pick.videoId)));
    }
    for (let video of results) {
      // D-143: also not one of a channel whose videos are known not to play here (TJ).
      if (video.kind !== 'karaoke' || video.playback === 'blocked' || video.playback === 'suspect' || !video.songTitle) continue;
      karaoke += 1;
      // Some channels put the singer first ("제니 (JENNIE) - SOLO"), read as a song "제니": both ways are tried.
      // D-242: only when both names stand whole in the dance title. "Oh My" is a part of the singer
      // "OH MY GIRL", so read the other way round it was the karaoke video of every song of theirs.
      const straight = scoreSongMatch(danceTitle, { songTitle: video.songTitle, artist: video.artist }, aliases);
      const swapped = scoreSongMatch(danceTitle, { songTitle: video.artist, artist: video.songTitle }, aliases);
      const turned = straight !== null && swapped !== null && swapped.score > straight.score;
      const score = turned ? swapped : straight;
      if (!score) continue;
      if (turned) video = { ...video, songTitle: video.artist, artist: video.songTitle };
      // D-132: one song however a channel writes it ("SOLO(MR)", "SOLO 노래방", "제니 _ SOLO (-1키)"):
      // when the singer of the dance title is found, the song's own words decide; otherwise the singer too.
      const key = songKey(video.songTitle, video.artist, score.artist, parts);
      const pick = { videoId: video.videoId, title: video.title, channelTitle: video.channelTitle, rank: (video.trusted ? 0 : 2) + (video.version ? 1 : 0), score: score.score, order: karaoke, standard: video.trusted === true && isOrdinaryTrack(video.title) };
      const group = groups.get(key);
      if (!group) {
        groups.set(key, { songTitle: video.songTitle, artist: video.artist, score: score.score, artistFound: score.artist, picks: [pick] });
        continue;
      }
      if (group.picks.some((known) => known.videoId === video.videoId)) continue;
      // The way of writing the song that matches the dance title best names it.
      if (score.score > group.score) Object.assign(group, { songTitle: video.songTitle, artist: video.artist, score: score.score });
      group.picks.push(pick);
      group.artistFound ||= score.artist;
    }
    // D-132: a song that names the singer, written with fewer words than one ranked above it
    // ("JENNIE - Solo" under "SOLO - 제니 (JENNIE)"), is that same song: it does not compete with it.
    const kept: Array<{ words: Set<string> }> = [];
    const exact = groups.get('=');
    const ranked = [...groups.values()]
      .sort((a, b) => b.score - a.score || b.picks.length - a.picks.length)
      .filter((group) => {
        if (!group.artistFound) return true;
        // The very song the dance title names (D-133) is never taken for a shorter writing of another.
        if (group === exact) {
          kept.push({ words: new Set(tokenize(`${group.songTitle} ${group.artist}`).filter((word) => !NOT_SONG_WORDS.has(word))) });
          return true;
        }
        const words = new Set(tokenize(`${group.songTitle} ${group.artist}`).filter((word) => !NOT_SONG_WORDS.has(word)));
        if (kept.some((above) => [...words].every((word) => above.words.has(word)))) return false;
        kept.push({ words });
        return true;
      });
    // D-133: two songs naming the singer match equally well: the one whose song and singer words are
    // both in the dance title leads, when only one of them is.
    const [first, second, third] = ranked;
    if (first && second && first.artistFound && second.artistFound && first.score === second.score && !(third && third.score >= first.score)) {
      // Song and singer are the dance title's two parts by name ("좋은 날", not "날").
      const told = (group: typeof first) => namesTheSong(parts, group.songTitle, group.artist);
      if (told(first) !== told(second)) {
        const [lead, other] = told(first) ? [first, second] : [second, first];
        other.score -= 0.5;
        ranked.splice(0, 2, lead, other);
      }
    }
    const matches = ranked
      .slice(0, limit)
      .map(({ picks, ...match }) => ({
        ...match,
        // D-153: the ordinary backing track of a reviewed or trusted channel before any other version.
        // Then the reviewed channels' videos; then those matching as well as the song's best (so a
        // video of another song read into the same words never leads); trusted channels, the ordinary
        // version, then search order.
        videos: [...picks]
          .sort((a, b) => Number(b.standard && (b.rank < 0 || b.score === match.score)) - Number(a.standard && (a.rank < 0 || a.score === match.score)) || Number(b.rank < 0) - Number(a.rank < 0) || Number(b.score === match.score) - Number(a.score === match.score) || a.rank - b.rank || b.score - a.score || a.order - b.order)
          .slice(0, 10)
          .map(({ videoId, title, channelTitle }) => ({ videoId, title, channelTitle })),
      }));
    return { matches, karaoke };
  }

  /** What the lists had nothing for is looked up in them again after this long: a title each hour would be work for nothing. */
  private readonly lookedAt = new Map<string, number>();
  private async lookedUp(title: string): Promise<Video[]> {
    if (this.now() - (this.lookedAt.get(title) ?? Number.NEGATIVE_INFINITY) < CHANNEL_RECHECK_MS) return [];
    const found = await this.listed(title);
    if (found === 'busy') return [];
    if (found.length === 0) this.lookedAt.set(title, this.now());
    return found;
  }

  /**
   * D-130: the catalogue first; when it names nothing, the song search — once per video a week at
   * most and while the day's searches last. `searched` says the search was asked.
   * D-153: it is asked too when the catalogue has the song only in another version (melody removed
   * ...). D-194: such a version is never linked; without an ordinary one the song stays without.
   */
  private async matchSong(title: string, aliases: NameAliases, budget: { searches: number }, searchedAt: string | Date | null = null, asked = ''): Promise<{ song: string | null; searched: boolean; miss: SongMiss | ''; searches: number; detail: string; label: string }> {
    // D-133: the reviewed channels' lists, read several ways (both orders, one song however written,
    // the dance title's own words breaking a tie) before any search.
    const catalogue = await this.search.playableSongs(await this.learned.songsForDance(title, 5, aliases));
    const listed = this.rankSongs(title, aliases, [], 3, catalogue).matches;
    const found = ordinaryOf(listed);
    // The song is known, though only in another version.
    const other = surestSong(listed);
    const recent = searchedAt !== null && new Date(searchedAt).getTime() > this.now() - SONG_RESEARCH_MS;
    const none = { song: null, searched: false, miss: '' as const, searches: 0, detail: '', label: '' };
    if (found) return { ...none, song: found.videoId, label: found.title };
    // D-233: the names of everything the known karaoke channels uploaded, before any search.
    const named = await this.lookedUp(title);
    const fromList = named.length > 0 ? ordinaryOf(this.rankSongs(title, aliases, named, 3, catalogue).matches) : null;
    if (fromList) return { ...none, song: fromList.videoId, label: fromList.title };
    if (budget.searches <= 0 || recent) return none;
    // One search; its answers and the lists' are weighed together.
    const answer = await this.trySearchSongs(title, aliases, 3, catalogue, asked, true);
    // Not searched (nothing to search, quota used up, provider down): not counted, tried again later.
    if (!answer) return none;
    budget.searches -= 1;
    const own = other ? answer.matches.find((match) => match.videos.some((video) => video.videoId === other)) : undefined;
    const ordinary = own?.videos.find((video) => isOrdinaryTrack(video.title)) ?? ordinaryOf(answer.matches);
    if (ordinary) return { song: ordinary.videoId, searched: true, miss: '', searches: 1, detail: '', label: ordinary.title };
    // D-133: the two best songs, for the public status (which songs it could not tell apart).
    const detail = answer.matches.slice(0, 2).map((match) => `${match.songTitle} / ${match.artist} (${match.score}${match.artistFound ? ', singer' : ''})`).join(' | ').slice(0, 300);
    return { ...none, searched: true, miss: other || surestSong(answer.matches) ? 'no_ordinary' : songMiss(answer.matches, answer.karaoke), searches: 1, detail };
  }

  /** D-130: the song searches still left in the last 24 hours. */
  private async searchBudget(): Promise<{ searches: number }> {
    const since = new Date(this.now() - 24 * 3_600_000).toISOString();
    const used = Number((await this.db.query<{ n: string | number | null }>('SELECT SUM(song_searches) AS n FROM dance_inbox WHERE song_searched_at > $1', [since]))[0]?.n ?? 0);
    return { searches: Math.max(0, SONG_SEARCHES_PER_DAY - used) };
  }

  /**
   * D-211: whether the hourly round may search. A video a channel uploaded was not chosen by anybody:
   * while songs of the list wait, its song is looked for in the lists only (free), and searched for in
   * the last hours of the day with what is left. What the operator pasted or presses is searched for at once.
   */
  private async mayUseSearches(): Promise<boolean> {
    return inLastHours(this.now()) || !(await this.songsWait());
  }

  /** Videos whose song was not found are matched again (the catalogue grows, aliases are added). */
  async rematch(search = true): Promise<number> {
    // D-233: a search for what may be in a list that is still being read would be one for nothing; a pasted link does not wait.
    const reading = (await this.listed('')) === 'busy';
    const rows = await this.db.query<{ dance_video_id: string; title: string; song_searched_at: string | Date | null; source: InboxSource }>(
      `SELECT i.dance_video_id, i.source, i.title, i.song_searched_at FROM dance_inbox i WHERE i.status = 'no_song' AND i.title <> '' AND ${this.openClause('i')}
       ORDER BY i.song_searched_at ASC NULLS FIRST LIMIT 500`,
    );
    const aliases = await this.aliases();
    let matched = 0;
    // D-130: those never searched first, then those searched longest ago, while the day's searches last.
    const budget = await this.searchBudget();
    for (const row of rows) {
      const { song, searched, miss, searches, detail, label } = await this.matchSong(row.title, aliases, (search && !reading) || row.source === 'link' ? budget : { searches: 0 }, row.song_searched_at);
      if (searched) await this.db.query('UPDATE dance_inbox SET song_searched_at = $2, song_miss = $3, song_searches = $4, song_miss_detail = $5 WHERE dance_video_id = $1', [row.dance_video_id, new Date(this.now()).toISOString(), miss, searches, detail]);
      if (!song) continue;
      await this.db.query("UPDATE dance_inbox SET song_video_id = $2, status = 'ready', reason = '', song_label = $3, song_check = $4 WHERE dance_video_id = $1", [row.dance_video_id, song, label.slice(0, 200), songCheck(row.title, label)]);
      matched += 1;
    }
    return matched;
  }

  /** Reads the newest videos of the channels not read for 20 hours. */
  async daily(search = true): Promise<void> {
    const before = new Date(this.now() - CHANNEL_RECHECK_MS).toISOString();
    const due = await this.db.query<{ channel_id: string; fresh: boolean }>('SELECT channel_id, checked_at IS NULL AS fresh FROM dance_channels WHERE checked_at IS NULL OR checked_at < $1 ORDER BY checked_at NULLS FIRST LIMIT 20', [before]);
    for (const { channel_id: channelId, fresh } of due) {
      // Registered without being read (D-233): as when the operator registers one.
      const read = await this.readChannel(channelId, fresh ? CHANNEL_FIRST_READ : CHANNEL_DAILY_READ).catch((error: unknown) => (error instanceof AppError ? error.code : 'failed'));
      const at = new Date(this.now()).toISOString();
      if (typeof read === 'string') {
        // The budget may come back tomorrow: tried again at the next round.
        if (read !== 'budget' && read !== 'paused') await this.db.query('UPDATE dance_channels SET checked_at = $2, last_error = $3 WHERE channel_id = $1', [channelId, at, read]);
        if (read === 'budget' || read === 'paused' || read === 'not_configured') break;
        continue;
      }
      // Marked as read once its videos are in (a failure in between reads it again next round).
      await this.intakeNew(read.videos, channelId, search);
      await this.db.query("UPDATE dance_channels SET checked_at = $2, last_error = '', title = COALESCE(NULLIF($3, ''), title) WHERE channel_id = $1", [channelId, at, read.title.slice(0, 200)]);
    }
  }

  /** Reads the channels that are due and matches again; titles past their age are cleared whatever failed. */
  round(): Promise<void> {
    // One after another: two at a time would search for the same videos twice.
    this.rounds = this.rounds.catch(() => undefined).then(() => this.oneRound());
    return this.rounds;
  }

  private rounds: Promise<void> = Promise.resolve();

  private async oneRound(): Promise<void> {
    try {
      const search = await this.mayUseSearches();
      await this.daily(search);
      await this.rematch(search);
    } finally {
      await this.clearOldTitles();
    }
  }

  async clearOldTitles(): Promise<number> {
    const rows = await this.db.query("UPDATE dance_inbox SET title = '' WHERE title <> '' AND read_at < $1 RETURNING dance_video_id", [new Date(this.now() - TITLE_KEEP_MS).toISOString()]);
    return rows.length;
  }

  /** Runs a round at start and every hour (only channels that are due are read). */
  startMaintenance(onError?: (error: unknown) => void): () => void {
    const run = (): void => {
      this.round().catch((error: unknown) => onError?.(error));
    };
    run();
    const timer = setInterval(run, 3_600_000);
    timer.unref();
    return () => clearInterval(timer);
  }

  // ---- helpers ------------------------------------------------------------------------------

  /** Not learned and not tried yet (those are shown in their own lists). */
  private openClause(alias: string): string {
    return `NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = ${alias}.dance_video_id)
        AND NOT EXISTS (SELECT 1 FROM learn_attempts a WHERE a.dance_video_id = ${alias}.dance_video_id)`;
  }

  private async knownIds(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.query<{ id: string }>(
      `SELECT dance_video_id AS id FROM dance_inbox WHERE dance_video_id = ANY($1::text[])
       UNION SELECT dance_video_id FROM learned_choreography WHERE dance_video_id = ANY($1::text[])
       UNION SELECT dance_video_id FROM learn_attempts WHERE dance_video_id = ANY($1::text[])`,
      [ids],
    );
    return new Set(rows.map((row) => row.id));
  }

  private async readChannel(channelId: string, max: number): Promise<{ title: string; videos: RawVideo[] } | 'budget' | 'not_configured' | 'paused'> {
    const { uploadsPageCost } = this.search.providerInfo;
    const answer = await this.search.direct(uploadsPageCost * Math.ceil(max / 50), (provider) => provider.channelUploads(channelId, max));
    if (!answer.ok) return answer.reason;
    return { title: answer.value.channelTitle, videos: answer.value.videos };
  }

  private async intakeNew(videos: readonly RawVideo[], channelId: string, search = true): Promise<InboxIntake> {
    const known = await this.knownIds(videos.map((video) => video.videoId));
    const fresh = videos.filter((video) => !known.has(video.videoId));
    const intake: InboxIntake = { added: 0, ready: 0, noSong: 0, skipped: 0, known: videos.length - fresh.length, missing: 0 };
    await this.intake(fresh, 'channel', channelId, intake, search);
    return intake;
  }

  /** Left out, matched to its song, or waiting for the operator to name it (without `search`: the hourly round searches for it). */
  private async intake(videos: readonly RawVideo[], source: InboxSource, channelId: string, intake: InboxIntake, search = true): Promise<void> {
    const aliases = await this.aliases();
    const at = new Date(this.now()).toISOString();
    const budget = search ? await this.searchBudget() : { searches: 0 };
    const ids = videos.map((video) => video.videoId);
    const known = new Set((ids.length > 0 ? await this.db.query<{ id: string }>('SELECT dance_video_id AS id FROM dance_inbox WHERE dance_video_id = ANY($1::text[])', [ids]) : []).map((row) => row.id));
    for (const video of videos) {
      // D-142: what a channel uploads is not chosen one by one: its shorts and angles are left out.
      const skip: string | null = danceInboxSkip(video) ?? (source === 'channel' && partialTitle(video.title) ? 'partial' : null);
      // A video already in the inbox is not searched again here (rematch does, once a week at most).
      const match = skip || known.has(video.videoId) ? { song: null, searched: false, miss: '', searches: 0, detail: '', label: '' } : await this.matchSong(video.title, aliases, budget);
      const song = match.song;
      // D-127: a channel's upload is no longer left out by its title (D-117's "not a dance"); without
      // its song it waits under "곡 확인" and is never learned (D-118).
      const status: InboxStatus = skip ? 'skipped' : song ? 'ready' : 'no_song';
      const rows = await this.db.query(
        `INSERT INTO dance_inbox (dance_video_id, source, channel_id, title, song_video_id, status, reason, added_at, read_at, mirrored, song_searched_at, song_miss, song_searches, song_miss_detail, song_label, song_check, duration_sec) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         ON CONFLICT (dance_video_id) DO NOTHING RETURNING dance_video_id`,
        [video.videoId, source, channelId || video.channelId || '', video.title.slice(0, 200), song ?? '', status, skip ?? '', at, mirroredTitle(video.title), match.searched ? at : null, match.miss, match.searches, match.detail, match.label.slice(0, 200), match.song ? songCheck(video.title, match.label) : '', video.durationSec],
      );
      if (rows.length === 0) {
        intake.known += 1;
        continue;
      }
      intake.added += 1;
      if (status === 'ready') intake.ready += 1;
      else if (status === 'no_song') intake.noSong += 1;
      else intake.skipped += 1;
    }
  }
}
