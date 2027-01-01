import { danceInboxSkip, danceLengthFit, flatTitle, groupTitle, isKaraokeMaker, isKaraokeNotice, isOrdinaryTrack, ownSteps, parseSongInfo, partialTitle, sameSong, songFit, songNames, titleNames, type RawVideo, type SongName } from '@gk/search';
import type { Video } from '@gk/shared-types';
import type { Db } from '../db';
import type { ErrorLogService } from './error-log';
import type { ReviewService } from './review';
import type { SearchService } from './search';

/**
 * D-233 — the names of everything the known channels ever uploaded: the first place every song is
 * looked for, its karaoke video (popularity chart and dances alike) and its dances. Reading 50
 * names costs one unit, looking through them nothing; a search costs 101 and there are about 90 a
 * day, so a search is for what no known channel has.
 *  - karaoke: the channels registered for the review and the karaoke makers below;
 *  - dance: the channels of one person dancing (안무 채널).
 * Whether a title is of the song is `sameSong`'s to say; whether the video may be used, the gate's.
 */
export type ListKind = 'karaoke' | 'dance';

/** Korean karaoke makers whose videos play inside other sites. They pass the gate by their names (`karaoke-gate`). */
export const MAKER_CHANNELS: ReadonlyArray<{ channelId: string; title: string }> = [
  { channelId: 'UCDqaUIUSJP5EVMEI178Zfag', title: '금영 노래방 공식 유튜브 채널' },
  { channelId: 'UC58ttsbMu6kCeWRrEsDI2ww', title: 'JWPlay 노래방' },
  { channelId: 'UCITMoOflMQ8Qk5HOvotPceQ', title: '여기MR 노래방 Karaoke music' },
  { channelId: 'UCzv4mCu3YS_9WjAWSt9Xg9Q', title: 'ZZang KARAOKE' },
  { channelId: 'UCBzmRbnpN_-KtODf77EnDIA', title: '싱잇 Singit' },
  { channelId: 'UCFumn6op29lOyzUU85bpQ2Q', title: 'ASSA KARAOKE MAGICSING' },
  { channelId: 'UCz9GBSHaCF4omH_7LdP5_CA', title: '라라노래방LaLa Karaoke' },
  { channelId: 'UCSFcaZ88ay5as6BdAVar4Yg', title: '원곡노래방' },
  { channelId: 'UCGuWJdxIqGOZYv4FfxMJnmA', title: '은성 반주기 공식 유튜브 채널' },
];

/** The first of them, KY and JW, go before all others (D-255). */
const PREFERRED = 2;

const PAGES_PER_CALL = 20;
/** At most this many calls per channel and run: 10,000 names every ten minutes. */
const CALLS_PER_RUN = 10;
/** Provider data is not kept longer than 30 days unrefreshed: read again before that. */
const READ_AGAIN_MS = 25 * 86_400_000;
const KEEP_MS = 30 * 86_400_000;
/** The newest names of a channel are read again after this long: new songs reach the songbook the day they are there (D-251). */
const NEWEST_MS = 6 * 3_600_000;
/** Pages of them read at most, until one holds a name that is known. */
const NEWEST_PAGES = 10;
/** After an error: from the first page again, but not at once. */
const AFTER_ERROR_MS = 6 * 3_600_000;
/** What needs a channel's names waits for them this long at most. */
const WAIT_MS = 24 * 3_600_000;
/** Reading titles takes look-ups, which visitors hardly need: this share of a whole day's. */
const SHARE = 0.7;
/** Videos of one song that are looked at more closely (their length, whether they play). */
const PER_SONG = 12;
const LOOKUP = 50;
const ROWS = 400;
/** Titles read at once: the server is small, and what visitors ask for goes in between. */
const AT_ONCE = 25;
const pause = (): Promise<void> => new Promise((next) => setImmediate(next));
/** "일반인 노래방": videos of people singing in a noraebang. */
const SOMEBODY_SINGING = /일반인/;

interface Scan {
  nextPage: string;
  startedAt: number;
  doneAt: number | null;
  failedAt: number | null;
  newestAt: number | null;
}
interface Listed {
  videoId: string;
  channelId: string;
  title: string;
  channelTitle: string;
}
export interface ListState {
  channelId: string;
  title: string;
  kind: ListKind;
  names: number;
  startedAt: string | null;
  doneAt: string | null;
  failedAt: string | null;
  newestAt: string | null;
}

const time = (value: unknown): number | null => (value === null || value === undefined ? null : value instanceof Date ? value.getTime() : Date.parse(String(value)) || 0);
const date = (value: number | null): Date | null => (value === null ? null : new Date(value));
const iso = (value: number | null): string | null => date(value)?.toISOString() ?? null;
const like = (names: readonly string[]): string[] => names.map((name) => `%${name}%`);

/** Sung in another language than the song is known in; taken when there is nothing else. */
const OTHER_LANGUAGE = /(?:english|japanese|chinese|korean|영어|일본어|중국어|한국어)\s*(?:ver|버전)/i;

/** The ordinary backing track, by its titles: no version of it (D-194), nobody singing it, no notice. */
export const isPlainTrack = (video: { title: string; channelTitle: string }): boolean =>
  isOrdinaryTrack(video.title) && songFit(video.title) === 0 && songFit(video.channelTitle) === 0 && !SOMEBODY_SINGING.test(video.title) && !isKaraokeNotice(video.title);

export class VideoListService {
  constructor(
    private readonly deps: {
      db: Db;
      now: () => number;
      search: Pick<SearchService, 'direct' | 'spare' | 'providerInfo' | 'present' | 'karaokeFit' | 'danceVideoAllowed'>;
      review: Pick<ReviewService, 'channelsOf' | 'adopt'>;
      errorLog: Pick<ErrorLogService, 'record'>;
      spellings?: (name: string) => readonly string[];
      /** The names titles tell of one singer in two scripts ("Nell(넬)"): a whole channel's titles are the best place to read them. */
      learn?: (videos: ReadonlyArray<{ videoId: string; title: string; channelTitle: string }>) => void;
      makers?: ReadonlyArray<{ channelId: string; title: string }>;
    },
  ) {}

  private async channels(kind?: ListKind): Promise<Array<{ channelId: string; title: string; kind: ListKind }>> {
    const { db, review, makers = [] } = this.deps;
    const known = new Map<string, { channelId: string; title: string; kind: ListKind }>();
    // The few names of the dancers first, then the makers', then what the operator registered.
    if (kind !== 'karaoke') for (const row of await db.query<{ channel_id: string; title: string }>('SELECT channel_id, title FROM dance_channels ORDER BY added_at, channel_id')) known.set(row.channel_id, { channelId: row.channel_id, title: row.title, kind: 'dance' });
    if (kind !== 'dance') for (const channel of [...review.channelsOf('KR'), ...makers]) if (!known.has(channel.channelId)) known.set(channel.channelId, { channelId: channel.channelId, title: channel.title, kind: 'karaoke' });
    return [...known.values()];
  }

  /** The karaoke makers whose videos may play here, for the songbook (D-251). TJ's are refused outside YouTube. */
  async bookChannels(): Promise<Array<{ channelId: string; title: string }>> {
    return (await this.channels('karaoke')).filter((channel) => isKaraokeMaker(channel.title) && !/^tj/i.test(channel.title.trim()));
  }

  // ---- reading ---------------------------------------------------------------------------------

  /**
   * Reads on where the last run stopped. True once the names of every channel were read, or cannot
   * be read now: what is missing is worth a search then.
   */
  async read(): Promise<boolean> {
    const { db, now } = this.deps;
    await this.flatten();
    let read = true;
    const channels = await this.channels();
    // Begun for all at once, so that `ready` waits for those whose turn has not come yet.
    for (const { channelId } of channels) if (!(await this.scanOf(channelId))) await this.save(channelId, { nextPage: '', startedAt: now(), doneAt: null, failedAt: null, newestAt: null });
    for (const { channelId } of channels) read = (await this.readChannel(channelId)) && read;
    await db.query('DELETE FROM channel_titles WHERE read_at < $1', [new Date(now() - KEEP_MS)]);
    return read;
  }

  /** Names kept from before D-233 are written the way they are looked for now. */
  private async flatten(): Promise<void> {
    for (;;) {
      const rows = await this.deps.db.query<{ video_id: string; title: string }>("SELECT video_id, title FROM channel_titles WHERE flat IS NULL LIMIT 5000");
      if (rows.length === 0) return;
      await this.learn(rows.map((row) => ({ videoId: row.video_id, title: row.title })));
      await this.deps.db.query('UPDATE channel_titles t SET flat = s.flat FROM unnest($1::text[], $2::text[]) AS s (video_id, flat) WHERE t.video_id = s.video_id', [rows.map((row) => row.video_id), rows.map((row) => flatTitle(row.title))]);
    }
  }

  private async learn(titles: ReadonlyArray<{ videoId: string; title: string }>): Promise<void> {
    if (!this.deps.learn) return;
    for (let i = 0; i < titles.length; i += AT_ONCE) {
      this.deps.learn(titles.slice(i, i + AT_ONCE).map(({ videoId, title }) => ({ videoId, title, channelTitle: '' })));
      await pause();
    }
  }

  private async scanOf(channelId: string): Promise<Scan | null> {
    const [row] = await this.deps.db.query('SELECT next_page, started_at, done_at, failed_at, newest_at FROM channel_title_scans WHERE channel_id = $1', [channelId]);
    return row ? { nextPage: String(row.next_page), startedAt: time(row.started_at)!, doneAt: time(row.done_at), failedAt: time(row.failed_at), newestAt: time(row.newest_at) } : null;
  }

  private async readChannel(channelId: string): Promise<boolean> {
    const { db, now, search, errorLog } = this.deps;
    let scan: Scan = (await this.scanOf(channelId)) ?? { nextPage: '', startedAt: now(), doneAt: null, failedAt: null, newestAt: null };
    const finished = () => scan.doneAt !== null && scan.doneAt >= scan.startedAt;
    if (scan.failedAt !== null && now() - scan.failedAt < AFTER_ERROR_MS) return true;
    const failed = async (error: unknown) => {
      // The mark of a page may no longer hold: from the start, later.
      scan = { ...scan, nextPage: finished() ? scan.nextPage : '', failedAt: now() };
      void errorLog.record({ source: 'server', level: 'warn', module: 'M02', code: 'CHANNEL_TITLES_UNAVAILABLE', message: 'The video names of a listed channel could not be read; tried again in six hours', context: { channelId, detail: error instanceof Error ? error.message : String(error) } });
      await this.save(channelId, scan);
    };
    if (finished()) {
      if (now() - scan.startedAt < READ_AGAIN_MS) {
        // What was uploaded since: the first page, and on while a page holds nothing known.
        if (now() - (scan.newestAt ?? scan.startedAt) < NEWEST_MS || !(await search.spare(2, SHARE, 'lookup'))) return true;
        try {
          let next = '';
          for (let page = 0; page < NEWEST_PAGES; page += 1) {
            const answer = await search.direct(2 * search.providerInfo.videosCost, (provider) => provider.channelTitles(channelId, 1, next));
            if (!answer.ok) return true;
            const ids = answer.value.titles.map((entry) => entry.videoId);
            const known = await db.query('SELECT 1 FROM channel_titles WHERE video_id = ANY($1::text[]) LIMIT 1', [ids]);
            await this.keep(channelId, answer.value.titles);
            next = answer.value.next;
            if (known.length > 0 || !next) break;
          }
          await this.save(channelId, { ...scan, newestAt: now(), failedAt: null });
        } catch (error) {
          await failed(error);
        }
        return true;
      }
      scan = { ...scan, nextPage: '', startedAt: now() };
    }
    const cost = search.providerInfo.videosCost * (PAGES_PER_CALL + 1);
    for (let i = 0; i < CALLS_PER_RUN && !finished(); i += 1) {
      if (!(await search.spare(cost, SHARE, 'lookup'))) break;
      try {
        const answer = await search.direct(cost, (provider) => provider.channelTitles(channelId, PAGES_PER_CALL, scan.nextPage));
        if (!answer.ok) break;
        await this.keep(channelId, answer.value.titles);
        scan = { ...scan, nextPage: answer.value.next, doneAt: answer.value.next ? scan.doneAt : now(), failedAt: null, newestAt: scan.startedAt };
        // What was not seen again is gone from the channel.
        if (finished()) await db.query('DELETE FROM channel_titles WHERE channel_id = $1 AND read_at < $2', [channelId, new Date(scan.startedAt)]);
        await this.save(channelId, scan);
      } catch (error) {
        await failed(error);
        return true;
      }
    }
    return scan.doneAt !== null;
  }

  private async save(channelId: string, scan: Scan): Promise<void> {
    await this.deps.db.query(
      `INSERT INTO channel_title_scans (channel_id, next_page, started_at, done_at, failed_at, newest_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (channel_id) DO UPDATE SET next_page = EXCLUDED.next_page, started_at = EXCLUDED.started_at, done_at = EXCLUDED.done_at, failed_at = EXCLUDED.failed_at, newest_at = EXCLUDED.newest_at`,
      [channelId, scan.nextPage, date(scan.startedAt), date(scan.doneAt), date(scan.failedAt), date(scan.newestAt)],
    );
  }

  private async keep(channelId: string, titles: ReadonlyArray<{ videoId: string; title: string }>): Promise<void> {
    // One statement must not name a video twice.
    const rows = [...new Map(titles.map((entry) => [entry.videoId, entry])).values()].map((entry) => ({ ...entry, flat: flatTitle(entry.title) })).filter((entry) => entry.flat !== '');
    if (rows.length === 0) return;
    await this.learn(rows);
    await this.deps.db.query(
      `INSERT INTO channel_titles (video_id, channel_id, title, flat, read_at)
       SELECT video_id, $1, title, flat, $5 FROM unnest($2::text[], $3::text[], $4::text[]) AS seen (video_id, title, flat)
       ON CONFLICT (video_id) DO UPDATE SET channel_id = EXCLUDED.channel_id, title = EXCLUDED.title, flat = EXCLUDED.flat, read_at = EXCLUDED.read_at`,
      [channelId, rows.map((row) => row.videoId), rows.map((row) => row.title), rows.map((row) => row.flat), new Date(this.deps.now())],
    );
  }

  /** Whether the names of a kind are there: a search made while they are still being read could be one for nothing. */
  async ready(kind: ListKind): Promise<boolean> {
    for (const { channelId } of await this.channels(kind)) {
      const scan = await this.scanOf(channelId);
      if (scan && scan.doneAt === null && scan.failedAt === null && this.deps.now() - scan.startedAt < WAIT_MS) return false;
    }
    return true;
  }

  /** The kinds whose names are read, or being read: without any there is nothing to look through. */
  async kinds(): Promise<Set<ListKind>> {
    const scans = new Set((await this.deps.db.query<{ id: string }>('SELECT channel_id AS id FROM channel_title_scans')).map((row) => row.id));
    return new Set((await this.channels()).filter((channel) => scans.has(channel.channelId)).map((channel) => channel.kind));
  }

  /** For the read-only report: how much of each channel is known. */
  async states(): Promise<ListState[]> {
    const counts = new Map((await this.deps.db.query<{ id: string; n: string | number }>('SELECT channel_id AS id, count(*) AS n FROM channel_titles GROUP BY channel_id')).map((row) => [row.id, Number(row.n)]));
    const out: ListState[] = [];
    for (const channel of await this.channels()) {
      const scan = await this.scanOf(channel.channelId);
      out.push({ ...channel, names: counts.get(channel.channelId) ?? 0, startedAt: iso(scan?.startedAt ?? null), doneAt: iso(scan?.doneAt ?? null), failedAt: iso(scan?.failedAt ?? null), newestAt: iso(scan?.newestAt ?? null) });
    }
    return out;
  }

  // ---- looking up ------------------------------------------------------------------------------

  /** D-255 — whose video is taken when several makers have the song: 0 KY's, 1 JW's, 2 any other's. */
  preference(channelId: string): number {
    const at = (this.deps.makers ?? MAKER_CHANNELS).findIndex((maker) => maker.channelId === channelId);
    return at < 0 ? PREFERRED : Math.min(at, PREFERRED);
  }

  /** The titles of a kind that name the song and its singer. */
  async titlesOf(kind: ListKind, song: SongName): Promise<Listed[]> {
    const { db, spellings } = this.deps;
    const channels = new Map((await this.channels(kind)).map((channel) => [channel.channelId, channel]));
    const { titles, singers } = songNames(song, spellings);
    if (channels.size === 0 || titles.length === 0 || singers.length === 0) return [];
    const rows = await db.query<{ video_id: string; channel_id: string; title: string }>(
      'SELECT video_id, channel_id, title FROM channel_titles WHERE channel_id = ANY($1::text[]) AND flat LIKE ANY($2::text[]) AND flat LIKE ANY($3::text[]) ORDER BY length(flat), video_id LIMIT $4',
      [[...channels.keys()], like(titles), like(singers), ROWS],
    );
    const out: Listed[] = [];
    for (const [i, row] of rows.entries()) {
      const entry = { videoId: row.video_id, channelId: row.channel_id, title: row.title, channelTitle: channels.get(row.channel_id)!.title };
      if (sameSong(entry, song, spellings)) out.push(entry);
      if (i % AT_ONCE === AT_ONCE - 1) await pause();
    }
    return out;
  }

  /** What the provider knows of listed videos (1 unit for 50); those that are gone leave the list. `busy`: not now. */
  private async details(entries: readonly Listed[]): Promise<RawVideo[] | 'busy'> {
    const { db, search } = this.deps;
    const out: RawVideo[] = [];
    for (let i = 0; i < entries.length; i += LOOKUP) {
      const ids = entries.slice(i, i + LOOKUP).map((entry) => entry.videoId);
      const answer = await search.direct(search.providerInfo.videosCost, (provider) => provider.videos(ids)).catch(() => null);
      if (!answer?.ok) return 'busy';
      const there = new Map(answer.value.videos.map((video) => [video.videoId, video]));
      const gone = ids.filter((id) => !there.has(id));
      if (gone.length > 0) await db.query('DELETE FROM channel_titles WHERE video_id = ANY($1::text[])', [gone]);
      out.push(...ids.flatMap((id) => there.get(id) ?? []));
    }
    return out;
  }

  /** The song's ordinary karaoke videos that may be used and play here, best first. Those of registered channels join the review. */
  async karaokeOf(song: SongName, without: ReadonlySet<string> = new Set()): Promise<RawVideo[] | 'busy'> {
    const { review } = this.deps;
    const listed = (await this.titlesOf('karaoke', song)).filter((entry) => isPlainTrack(entry) && !without.has(entry.videoId))
      .sort((a, b) => Number(OTHER_LANGUAGE.test(a.title)) - Number(OTHER_LANGUAGE.test(b.title)) || this.preference(a.channelId) - this.preference(b.channelId))
      .slice(0, PER_SONG);
    if (listed.length === 0) return [];
    const videos = await this.details(listed);
    if (videos === 'busy') return videos;
    await review.adopt(videos);
    const usable = await this.usable(videos);
    return usable.flatMap((video) => videos.find((raw) => raw.videoId === video.videoId) ?? []);
  }

  private async usable(videos: readonly RawVideo[]): Promise<Video[]> {
    const { search } = this.deps;
    const shown = await search.karaokeFit(await search.present(videos, 'KR'));
    // KY's, then JW's, then the others'; seen to play here first, and the shortest title, the plainest one, stays in front otherwise.
    const doubtful = (video: Video) => Number(video.playback === 'blocked' || video.playback === 'suspect');
    return shown.sort((a, b) => doubtful(a) - doubtful(b) || this.preference(a.channelId) - this.preference(b.channelId) || Number(b.playback === 'ok') - Number(a.playback === 'ok'));
  }

  /** The dances of the song in the registered dance channels that can be played beside a karaoke video of this length. */
  async dancesOf(song: SongName, songSec: number | null): Promise<RawVideo[] | 'busy'> {
    const listed = (await this.titlesOf('dance', song)).filter((entry) => !groupTitle(entry.title) && !partialTitle(entry.title, song.title) && !ownSteps(entry.title, song.title)).slice(0, PER_SONG);
    if (listed.length === 0) return [];
    const videos = await this.details(listed);
    if (videos === 'busy') return videos;
    const out: RawVideo[] = [];
    for (const video of videos) {
      const fit = danceLengthFit(video.durationSec, songSec);
      if (danceInboxSkip(video) === null && fit !== 'short' && fit !== 'long' && (await this.deps.search.danceVideoAllowed(video, null))) out.push(video);
    }
    return out;
  }

  /** The karaoke videos whose song a dance video's title names, whatever the song is. `busy` also while the names are still being read. */
  async songsNamedBy(danceTitle: string): Promise<Video[] | 'busy'> {
    const { db, spellings } = this.deps;
    if (!(await this.ready('karaoke'))) return 'busy';
    const channels = new Map((await this.channels('karaoke')).map((channel) => [channel.channelId, channel.title]));
    const names = titleNames(danceTitle).slice(0, 24);
    if (channels.size === 0 || names.length === 0) return [];
    // Those holding most of the title's names first: the song and the singer, not one of them.
    const rows = await db.query<{ video_id: string; channel_id: string; title: string }>(
      `SELECT video_id, channel_id, title FROM channel_titles WHERE channel_id = ANY($1::text[]) AND flat LIKE ANY($2::text[])
        ORDER BY (SELECT count(*) FROM unnest($2::text[]) AS name (pattern) WHERE flat LIKE name.pattern) DESC, length(flat), video_id LIMIT $3`,
      [[...channels.keys()], like(names), ROWS],
    );
    const flat = flatTitle(danceTitle);
    const isNamed = (entry: Listed): boolean => {
      const { songTitle, artist } = parseSongInfo(entry.title, entry.channelTitle);
      if (!songTitle || !artist) return false;
      // Both names among the letters of the dance's title, before it is read word by word.
      const { titles, singers } = songNames({ title: songTitle, artist }, spellings);
      if (!titles.some((name) => flat.includes(name)) || !singers.some((name) => flat.includes(name)) || !isPlainTrack(entry)) return false;
      return sameSong({ title: danceTitle }, { title: songTitle, artist }, spellings) || sameSong({ title: danceTitle }, { title: artist, artist: songTitle }, spellings);
    };
    const listed: Listed[] = [];
    for (let i = 0; i < rows.length && listed.length < PER_SONG; i += 1) {
      const row = rows[i]!;
      const entry = { videoId: row.video_id, channelId: row.channel_id, title: row.title, channelTitle: channels.get(row.channel_id)! };
      if (isNamed(entry)) listed.push(entry);
      if (i % AT_ONCE === AT_ONCE - 1) await pause();
    }
    if (listed.length === 0) return [];
    const videos = await this.details(listed);
    if (videos === 'busy') return videos;
    await this.deps.review.adopt(videos);
    return this.usable(videos);
  }
}
