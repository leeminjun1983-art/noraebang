import { chartTitleKey, classifyVideo, parseSongInfo, popularSongs, sameSong, type ChartSong, type KaraokeChartView, type RawVideo } from '@gk/search';
import type { Db } from '../db';
import type { ErrorLogService } from './error-log';
import type { KaraokeGateService, KaraokeJudge } from './karaoke-gate';
import type { ReviewService, ReviewState } from './review';
import { reviveRawVideos, type SearchService } from './search';
import { isPlainTrack, type VideoListService } from './video-list';

/**
 * D-177 — the popularity charts the review and the app follow, read again by themselves.
 *  - A country whose noraebang chart can be read (`sources`; Korea: TJ) has that one. It orders the
 *    review queue and is shown in the app.
 *  - Any other country with registered channels has YouTube's music chart of the country, for the
 *    review queue only: the app shows that one already ("popular music now").
 * A reading that fails leaves the last chart in place.
 */
export interface ChartSource {
  /** Shown as the source of the chart. */
  id: string;
  fetch: (now: number) => Promise<ChartSong[]>;
}

export const CHART_EVERY_MS = 3_600_000;
const YOUTUBE_CHART = 'YouTube';
/** A chart nobody could read again for this long is no longer "popular now". */
const CHART_KEEP_MS = 30 * 86_400_000;
const TICK_MS = 10 * 60_000;
/** Chart songs without a video are looked for on YouTube: this many a day, and each at most once a week. */
export const CHART_FINDS_PER_DAY = 20;
const FINDS_PER_RUN = 5;
const FIND_AGAIN_MS = 7 * 86_400_000;
/** Provider data is not kept longer unrefreshed. */
const FOUND_KEEP_MS = 30 * 86_400_000;
/** Of the program's part of the day's searches this uses at most this share (D-210). */
const FIND_SHARE = 0.9;
/** A song the channels' lists did not have, or not to be used, is looked up in them again after this long. */
const LIST_AGAIN_MS = 20 * 3_600_000;
const VIEW_KEEP_MS = 60_000;

interface Chart {
  source: string;
  songs: ChartSong[];
  fetchedAt: number;
}

export interface KaraokeChartAdmin {
  source: string;
  fetchedAt: number;
  failed: boolean;
  /** elsewhere: the app plays it from a channel that is not registered; missing: no ordinary backing track was found. */
  songs: Array<ChartSong & { state: ReviewState | 'elsewhere' | 'missing' }>;
}

const songKeyOf = (song: ChartSong): string => `${chartTitleKey(song.title)}|${song.artist.toLowerCase()}`;
const finds = (country: string, song: ChartSong): string => `${country}|${songKeyOf(song)}`;
const time = (value: unknown): number => (value instanceof Date ? value.getTime() : Date.parse(String(value)) || 0);
const isSong = (value: unknown): value is ChartSong => {
  const song = value as ChartSong | null;
  return typeof song === 'object' && song !== null && Number.isInteger(song.rank) && typeof song.title === 'string' && typeof song.artist === 'string';
};

export class KaraokeChartService {
  private readonly charts = new Map<string, Chart>();
  private readonly found = new Map<string, { video: RawVideo | null; at: number; searched: boolean }>();
  private readonly tried = new Map<string, number>();
  private readonly failed = new Set<string>();
  private readonly views = new Map<string, { at: number; view: KaraokeChartView | null }>();
  private running: Promise<void> | null = null;
  /** When each song was last looked up in the channels' lists. */
  private readonly listed = new Map<string, number>();
  private unfinished = false;

  constructor(
    private readonly deps: {
      db: Db;
      now: () => number;
      search: Pick<SearchService, 'direct' | 'spare' | 'popularMusic' | 'searchCost' | 'present' | 'providerInfo'>;
      review: Pick<ReviewService, 'chartVideos' | 'chartCountries' | 'adopt' | 'channelsOf' | 'has'>;
      errorLog: Pick<ErrorLogService, 'record'>;
      gate: Pick<KaraokeGateService, 'judge'>;
      /** D-241: chart songs are searched for in this channel only. */
      karaokeChannelId?: string | undefined;
      sources: Readonly<Record<string, ChartSource>>;
      /** A singer's known spellings in other scripts. */
      spellings?: (name: string) => readonly string[];
      /** The names of the known channels' videos (D-233): looked through before any search. */
      lists: Pick<VideoListService, 'read' | 'karaokeOf'>;
    },
  ) {}

  /** Chart songs are still to be looked for today: other work that runs by itself leaves searches for them (D-180). */
  get waiting(): boolean {
    return this.unfinished;
  }

  async load(): Promise<void> {
    const { db } = this.deps;
    const [charts, found] = await Promise.all([db.query('SELECT country, source, songs, fetched_at FROM karaoke_charts'), db.query('SELECT country, song_key, video, tried_at, searched FROM karaoke_chart_finds')]);
    for (const row of charts) this.charts.set(String(row.country), { source: String(row.source), songs: Array.isArray(row.songs) ? row.songs.filter(isSong) : [], fetchedAt: time(row.fetched_at) });
    for (const row of found) this.found.set(`${String(row.country)}|${String(row.song_key)}`, { video: reviveRawVideos([row.video])?.[0] ?? null, at: time(row.tried_at), searched: row.searched !== false });
  }

  private chart(country: string): Chart | null {
    const chart = this.charts.get(country.toUpperCase());
    return chart && this.deps.now() - chart.fetchedAt < CHART_KEEP_MS ? chart : null;
  }

  /** The chart the review of a country follows. */
  songs(country: string): readonly ChartSong[] {
    return this.chart(country)?.songs ?? [];
  }

  // ---- reading ---------------------------------------------------------------------------------

  /** Reads the charts that are due, then looks for videos of chart songs that have none. */
  run(): Promise<void> {
    this.running ??= this.runNow().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runNow(): Promise<void> {
    const { now, sources, review } = this.deps;
    const countries = new Set([...Object.keys(sources), ...(await review.chartCountries())]);
    for (const country of countries) {
      const last = this.charts.get(country);
      // Checked every ten minutes; a failed reading is tried again then.
      if (last && now() - last.fetchedAt < CHART_EVERY_MS) continue;
      if (now() - (this.tried.get(country) ?? Number.NEGATIVE_INFINITY) < TICK_MS) continue;
      this.tried.set(country, now());
      await this.read(country);
    }
    let unfinished = false;
    const read = await this.deps.lists.read();
    for (const country of Object.keys(sources)) {
      const chart = this.chart(country);
      if (!chart) continue;
      // The known channels' own videos first: far cheaper than a search. Searches only for what they lack, once their names are read.
      await this.fromLists(country, read);
      if (!read || !(await this.findMissing(country))) unfinished = true;
    }
    this.unfinished = unfinished;
    this.views.clear();
  }

  private async read(country: string): Promise<void> {
    const { db, now, sources, errorLog } = this.deps;
    const source = sources[country];
    try {
      const songs = source ? await source.fetch(now()) : await this.youtubeChart(country);
      if (!songs) return;
      const chart: Chart = { source: source?.id ?? YOUTUBE_CHART, songs, fetchedAt: now() };
      await db.query(
        `INSERT INTO karaoke_charts (country, source, songs, fetched_at) VALUES ($1, $2, $3::jsonb, $4)
         ON CONFLICT (country) DO UPDATE SET source = EXCLUDED.source, songs = EXCLUDED.songs, fetched_at = EXCLUDED.fetched_at`,
        [country, chart.source, JSON.stringify(songs), new Date(chart.fetchedAt)],
      );
      this.charts.set(country, chart);
      this.failed.delete(country);
    } catch (error) {
      // One entry per outage, not one every ten minutes.
      if (!this.failed.has(country)) void errorLog.record({ source: 'server', level: 'warn', module: 'M02', code: 'CHART_UNAVAILABLE', message: `The popularity chart of ${country} could not be read; the last one stays`, context: { detail: error instanceof Error ? error.message : String(error) } });
      this.failed.add(country);
    }
  }

  private async youtubeChart(country: string): Promise<ChartSong[] | null> {
    const popular = await this.deps.search.popularMusic(country, CHART_EVERY_MS);
    // An older reading than that is the chart we have already.
    if (!popular || popular.videos.length === 0 || this.deps.now() - popular.at >= CHART_EVERY_MS) return null;
    return popularSongs(popular.videos)
      .map((video) => parseSongInfo(video.title, video.channelTitle))
      .filter((info) => info.songTitle && info.artist)
      .map((info, index) => ({ rank: index + 1, title: info.songTitle, artist: info.artist }));
  }

  /** Chart songs without a video that may play get the one a known channel has of them. */
  private async fromLists(country: string, /** All names are there: a song they do not have need not be asked for again soon. */ whole: boolean): Promise<void> {
    const { now, review, gate, lists } = this.deps;
    const songs = this.songs(country);
    const judge = await gate.judge();
    const reviewed = review.chartVideos(country, songs);
    for (const song of songs) {
      const key = finds(country, song);
      if (reviewed.get(song.rank)?.some((entry) => entry.state !== 'refused') || this.foundFor(country, song, judge)?.video) continue;
      if (now() - (this.listed.get(key) ?? Number.NEGATIVE_INFINITY) < LIST_AGAIN_MS) continue;
      const videos = await lists.karaokeOf(song);
      if (videos === 'busy') return;
      if (whole) this.listed.set(key, now());
      if (videos[0]) await this.remember(country, song, videos[0], false);
    }
  }

  private async remember(country: string, song: ChartSong, video: RawVideo | null, searched: boolean): Promise<void> {
    const at = this.deps.now();
    this.found.set(finds(country, song), { video, at, searched });
    await this.deps.db.query(
      `INSERT INTO karaoke_chart_finds (country, song_key, video, tried_at, searched) VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (country, song_key) DO UPDATE SET video = EXCLUDED.video, tried_at = EXCLUDED.tried_at, searched = EXCLUDED.searched`,
      [country, songKeyOf(song), JSON.stringify(video), new Date(at), searched],
    );
  }

  /** Searches for chart songs without an ordinary backing track in the registered channels that may play, best placed first. False when more is to be done today. */
  private async findMissing(country: string): Promise<boolean> {
    const { now, search, review, gate, karaokeChannelId } = this.deps;
    const chart = this.chart(country);
    if (!chart) return true;
    const judge = await gate.judge();
    const listed = review.chartVideos(country, chart.songs);
    const today = [...this.found.values()].filter((entry) => entry.searched && now() - entry.at < 86_400_000).length;
    const dayEnds = CHART_FINDS_PER_DAY - today <= FINDS_PER_RUN;
    let left = Math.min(FINDS_PER_RUN, CHART_FINDS_PER_DAY - today);
    for (const song of chart.songs) {
      if (listed.get(song.rank)?.some((entry) => entry.state !== 'refused')) continue;
      const known = this.foundFor(country, song, judge);
      if (known && now() - known.at < (known.video ? FOUND_KEEP_MS : FIND_AGAIN_MS)) continue;
      if (left <= 0) return dayEnds;
      if (!(await search.spare(search.searchCost, FIND_SHARE))) return false;
      left -= 1;
      const answer = await search.direct(search.searchCost, (provider) => provider.search({ query: `${song.title} ${song.artist}${karaokeChannelId ? '' : ' 노래방'}`, regionCode: country, maxResults: 50, channelId: karaokeChannelId }), 'search');
      if (!answer.ok) return false;
      // Those of registered channels join the review; the best of the others is what the app plays.
      await review.adopt(answer.value.videos);
      const raws = answer.value.videos.filter((video) => classifyVideo(video) === 'karaoke' && this.isVideoOf(song, video) && judge(video).state === 'pass');
      const [best] = await search.present(raws, country);
      const video = raws.find((raw) => raw.videoId === best?.videoId) ?? null;
      await this.remember(country, song, video, true);
    }
    return true;
  }

  /** What a search found for a song. A video kept from before that would not be taken today does not count: the song is looked for again. */
  private foundFor(country: string, song: ChartSong, judge: KaraokeJudge): { video: RawVideo | null; at: number } | null {
    const found = this.found.get(finds(country, song));
    return found && (!found.video || (this.isVideoOf(song, found.video) && judge(found.video).state === 'pass')) ? found : null;
  }

  /**
   * The song and its singer are named (`sameSong`). Somebody singing it (a cover, a live recording) is no backing track,
   * and one without the melody or in another key is not the ordinary one (D-194).
   */
  private isVideoOf(song: ChartSong, video: RawVideo): boolean {
    return isPlainTrack(video) && sameSong(video, song, this.deps.spellings);
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    const tick = () => void this.run().catch((error: unknown) => onError?.(error));
    tick();
    const timer = setInterval(tick, TICK_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  // ---- what is shown ---------------------------------------------------------------------------

  /** The country's noraebang chart for the app, each song with the video that plays here; null without one. */
  async view(country: string | null): Promise<KaraokeChartView | null> {
    const where = country?.toUpperCase() ?? '';
    const { now, search, review, sources, gate } = this.deps;
    if (!sources[where]) return null;
    const kept = this.views.get(where);
    if (kept && now() - kept.at < VIEW_KEEP_MS) return kept.view;
    const chart = this.chart(where);
    let view: KaraokeChartView | null = null;
    if (chart && chart.songs.length > 0) {
      const listed = review.chartVideos(where, chart.songs);
      const judge = await gate.judge();
      const songs: KaraokeChartView['songs'] = [];
      for (const song of chart.songs) {
        const own = (listed.get(song.rank) ?? []).filter((entry) => judge(entry.video).state === 'pass');
        // Ordinary versions only (D-194), one that was seen to play here first.
        const verified = own.filter((entry) => entry.state === 'verified').map((entry) => entry.video);
        const open = own.filter((entry) => entry.state === 'unverified').map((entry) => entry.video);
        const found = this.foundFor(where, song, judge);
        const other = found?.video && now() - found.at < FOUND_KEEP_MS ? [found.video] : [];
        const [video] = await search.present([...verified, ...open, ...other], where);
        songs.push({ ...song, video: video ?? null });
      }
      view = { source: chart.source, songs };
    }
    this.views.set(where, { at: now(), view });
    return view;
  }

  /** The chart as the operator sees it: how far the review of each song is. */
  async admin(country: string): Promise<KaraokeChartAdmin | null> {
    const where = country.toUpperCase();
    const chart = this.chart(where);
    if (!chart) return null;
    const judge = await this.deps.gate.judge();
    const listed = this.deps.review.chartVideos(where, chart.songs);
    return {
      source: chart.source,
      fetchedAt: chart.fetchedAt,
      failed: this.failed.has(where),
      songs: chart.songs.map((song) => {
        const states = (listed.get(song.rank) ?? []).map((entry) => entry.state);
        const state = states.includes('verified') ? 'verified' : states.includes('unverified') ? 'unverified' : this.foundFor(where, song, judge)?.video ? 'elsewhere' : states.length > 0 ? 'refused' : 'missing';
        return { ...song, state };
      }),
    };
  }
}
