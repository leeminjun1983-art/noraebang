import type { PlayTestOutcome } from '@gk/youtube-player';

export interface KaraokeVideo {
  videoId: string;
  title: string;
  chartRank?: number | null;
}
interface Pace {
  remaining: number;
  gapSeconds: number;
}
export interface KaraokeDeps {
  isOn: () => boolean;
  call: <T>(path: string, options?: { method?: 'POST'; body?: unknown }) => Promise<T>;
  /** Plays a video for a moment in the player on screen. */
  tryPlay: (videoId: string) => Promise<PlayTestOutcome | 'stopped'>;
  /** Before each video: what is played now. */
  say: (video: KaraokeVideo) => void;
  /** The country this device is in, as its browser tells ('' when unknown). */
  country: string;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

const PAGE = 100;
/** So many without a verdict in a row: it is the connection, not the videos. */
const UNSURE_MAX = 5;
/** Nothing was left, or it did not work: looked at again after this long. */
const REST_MS = 10 * 60_000;

/**
 * D-191 — the play test of karaoke videos (노래방영상검수) as part of the one run of the dance songs:
 * on the same screen, in the pauses of the scans. Results are stored for the country this device is
 * in; when no channel is registered for it, nothing is played (a result would be about another place).
 */
export class KaraokeTurns {
  checked = 0;
  refused = 0;
  /** Passed over in this run: no verdict. */
  private readonly passed = new Set<string>();
  private registered: boolean | null = null;
  private restUntil = 0;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly deps: KaraokeDeps) {
    this.now = deps.now ?? Date.now;
    this.wait = deps.wait ?? ((ms) => new Promise((next) => setTimeout(next, ms)));
  }

  private rest(): false {
    this.restUntil = this.now() + REST_MS;
    return false;
  }

  /** Plays what waits for its test, until `ms` have passed. False: nothing is left for now. */
  async play(ms: number, /** Only the songs of the popularity chart. */ chartOnly = false): Promise<boolean> {
    const { deps } = this;
    const until = this.now() + ms;
    if (!deps.country || this.now() < this.restUntil) return false;
    try {
      if (this.registered !== true) {
        const board = await deps.call<{ pace: Pace; countries: Array<{ country: string }> }>('/review');
        this.registered = board.countries.some((entry) => entry.country === deps.country);
        if (!this.registered) return this.rest();
        if (board.pace.remaining <= 0) return this.rest();
      }
      let unsure = 0;
      while (deps.isOn() && this.now() < until) {
        const offset = this.passed.size;
        // Those passed over stay in the list: enough is asked for to get past them.
        const { videos } = await deps.call<{ videos: KaraokeVideo[] }>(`/review/queue?country=${deps.country}&limit=${Math.min(200, PAGE + offset)}&offset=0`);
        const open = videos.filter((video) => !this.passed.has(video.videoId) && (!chartOnly || video.chartRank));
        if (open.length === 0) {
          if (chartOnly) return false;
          // The next older part of the channels, as in 노래방영상검수.
          const chunk = await deps.call<{ state: string }>('/review/next-chunk', { method: 'POST', body: { country: deps.country, skipped: this.passed.size } });
          if (chunk.state === 'added') continue;
          return this.rest();
        }
        for (const video of open) {
          if (!deps.isOn() || this.now() >= until) return true;
          deps.say(video);
          const outcome = await deps.tryPlay(video.videoId);
          if (outcome === 'stopped') return true;
          if (outcome.verdict === 'unknown') {
            this.passed.add(video.videoId);
            unsure += 1;
            if (unsure >= UNSURE_MAX) return this.rest();
            continue;
          }
          unsure = 0;
          const answer = await deps.call<{ stored: number; pace: Pace }>('/review/results', {
            method: 'POST',
            body: { country: deps.country, results: [{ videoId: video.videoId, verdict: outcome.verdict === 'played' ? 'verified' : 'refused', code: outcome.ytCode !== null ? `YT_${outcome.ytCode}` : '' }] },
          });
          if (answer.stored === 0) this.passed.add(video.videoId);
          else {
            this.checked += 1;
            if (outcome.verdict === 'refused') this.refused += 1;
          }
          // The day's maximum.
          if (answer.pace.remaining <= 0) return this.rest();
          await this.wait(answer.pace.gapSeconds * 1000);
        }
      }
      return true;
    } catch {
      // The scans go on: this is tried again later.
      return this.rest();
    }
  }
}
