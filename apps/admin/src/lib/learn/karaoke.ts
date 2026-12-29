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

/** What is stored with a video the operator called no karaoke video. */
export const NOT_KARAOKE = 'NOT_KARAOKE';
const PAGE = 100;
/** So many without a verdict in a row: it is the connection, not the videos. */
const UNSURE_MAX = 5;
/** Nothing was left, or it did not work: looked at again after this long. */
const REST_MS = 10 * 60_000;

/**
 * D-191 — the play test of karaoke videos (노래방영상검수) as part of the one run of the dance songs:
 * on the same screen, once no dance song is left to be worked on (D-194). Results are stored for the country this device is
 * in; when no channel is registered for it, nothing is played (a result would be about another place).
 */
export class KaraokeTurns {
  checked = 0;
  refused = 0;
  /** Passed over in this run: no verdict. */
  private readonly passed = new Set<string>();
  /** D-225: what plays now, and what the operator called no karaoke video. */
  private playing: string | null = null;
  private readonly wrong = new Set<string>();
  private registered: boolean | null = null;
  private restUntil = 0;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly deps: KaraokeDeps) {
    this.now = deps.now ?? Date.now;
    this.wait = deps.wait ?? ((ms) => new Promise((next) => setTimeout(next, ms)));
  }

  /** D-225: the operator sees that the video on screen is no karaoke video: it is refused for good. */
  notKaraoke(): void {
    if (this.playing) this.wrong.add(this.playing);
  }

  private send(videoId: string, verdict: 'verified' | 'refused', code: string): Promise<{ stored: number; pace: Pace }> {
    return this.deps.call('/review/results', { method: 'POST', body: { country: this.deps.country, results: [{ videoId, verdict, code }] } });
  }

  private rest(): false {
    this.restUntil = this.now() + REST_MS;
    return false;
  }

  /** Plays what waits for its test, until `ms` have passed. False: nothing is left for now. */
  async play(ms: number): Promise<boolean> {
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
        const open = videos.filter((video) => !this.passed.has(video.videoId));
        if (open.length === 0) {
          // The next older part of the channels, as in 노래방영상검수.
          const chunk = await deps.call<{ state: string }>('/review/next-chunk', { method: 'POST', body: { country: deps.country, skipped: this.passed.size } });
          if (chunk.state === 'added') continue;
          return this.rest();
        }
        for (const video of open) {
          if (!deps.isOn() || this.now() >= until) return true;
          this.playing = video.videoId;
          deps.say(video);
          const outcome = await deps.tryPlay(video.videoId);
          const wrong = () => this.wrong.has(video.videoId);
          if (outcome === 'stopped' && !(wrong() && deps.isOn())) return true;
          if (!wrong() && outcome !== 'stopped' && outcome.verdict === 'unknown') {
            this.passed.add(video.videoId);
            unsure += 1;
            if (unsure >= UNSURE_MAX) return this.rest();
            continue;
          }
          unsure = 0;
          let refused = wrong();
          const played = outcome === 'stopped' ? null : outcome;
          const answer = refused || !played ? await this.send(video.videoId, 'refused', NOT_KARAOKE) : await this.send(video.videoId, played.verdict === 'played' ? 'verified' : 'refused', played.ytCode !== null ? `YT_${played.ytCode}` : '');
          if (answer.stored === 0) this.passed.add(video.videoId);
          else {
            this.checked += 1;
            if (refused || played?.verdict === 'refused') this.refused += 1;
          }
          // The day's maximum.
          if (answer.pace.remaining > 0) await this.wait(answer.pace.gapSeconds * 1000);
          // Pressed while the next one was waited for: what was stored a moment ago is put right.
          if (!refused && wrong()) {
            refused = true;
            await this.send(video.videoId, 'refused', NOT_KARAOKE);
          }
          if (answer.pace.remaining <= 0) return this.rest();
        }
      }
      return true;
    } catch {
      // The scans go on: this is tried again later.
      return this.rest();
    }
  }
}
