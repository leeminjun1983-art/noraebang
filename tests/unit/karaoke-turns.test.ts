import { describe, expect, it } from 'vitest';
import { KaraokeTurns, type KaraokeVideo } from '../../apps/admin/src/lib/learn/karaoke';

type Outcome = Awaited<ReturnType<ConstructorParameters<typeof KaraokeTurns>[0]['tryPlay']>>;
const played: Outcome = { verdict: 'played', reason: 'playing', ytCode: null };
const refused: Outcome = { verdict: 'refused', reason: 'embed_blocked', ytCode: 150 };
const unknown: Outcome = { verdict: 'unknown', reason: 'timeout', ytCode: null };

/** A server that keeps the queue, and a clock that moves 5 seconds with every video played. */
function setUp(options: { queue?: KaraokeVideo[]; outcomes?: Record<string, Outcome>; country?: string; registered?: string[]; remaining?: number; chunk?: KaraokeVideo[]; fails?: boolean; say?: (videoId: string) => void } = {}) {
  let queue = options.queue ?? [];
  let chunk = options.chunk ?? [];
  let remaining = options.remaining ?? 100;
  let clock = 0;
  const seen: string[] = [];
  const stored: Array<{ country: string; videoId: string; verdict: string; code: string }> = [];
  const state = { on: true, seen, stored, pass: (ms: number) => void (clock += ms) };
  const pace = () => ({ remaining, gapSeconds: 2 });
  const turns = new KaraokeTurns({
    isOn: () => state.on,
    country: options.country ?? 'KR',
    now: () => clock,
    wait: async (ms) => void (clock += ms),
    say: (one) => options.say?.(one.videoId),
    tryPlay: async (id) => {
      seen.push(id);
      clock += 5000;
      return options.outcomes?.[id] ?? played;
    },
    call: async <T,>(path: string, asked?: { body?: unknown }): Promise<T> => {
      if (options.fails) throw new Error('away');
      if (path === '/review') return { pace: pace(), countries: (options.registered ?? ['KR']).map((country) => ({ country })) } as T;
      if (path.startsWith('/review/queue')) return { videos: queue } as T;
      if (path === '/review/next-chunk') {
        const added = chunk;
        chunk = [];
        queue = [...queue, ...added];
        return { state: added.length > 0 ? 'added' : 'end' } as T;
      }
      const { country, results } = asked!.body as { country: string; results: Array<{ videoId: string; verdict: string; code: string }> };
      stored.push({ country, ...results[0]! });
      queue = queue.filter((video) => video.videoId !== results[0]!.videoId);
      remaining -= 1;
      return { stored: 1, pace: pace() } as T;
    },
  });
  return { turns, state };
}
const video = (videoId: string, chartRank: number | null = null): KaraokeVideo => ({ videoId, title: videoId, chartRank });

describe('the play test of karaoke videos within the run of the dance songs (D-191) [F-M12-82]', () => {
  it('stores what plays and what is refused, goes on with the next part of the channels, and says when nothing is left', async () => {
    const { turns, state } = setUp({ queue: [video('a'), video('b')], outcomes: { b: refused }, chunk: [video('c')] });
    expect(await turns.play(600_000)).toBe(false);
    expect(state.stored).toEqual([
      { country: 'KR', videoId: 'a', verdict: 'verified', code: '' },
      { country: 'KR', videoId: 'b', verdict: 'refused', code: 'YT_150' },
      { country: 'KR', videoId: 'c', verdict: 'verified', code: '' },
    ]);
    expect([turns.checked, turns.refused]).toEqual([3, 1]);
  });

  it('gives way to the dance songs after its time, and goes on where it was', async () => {
    const { turns, state } = setUp({ queue: ['a', 'b', 'c', 'd'].map((id) => video(id)) });
    expect(await turns.play(10_000)).toBe(true);
    expect(state.seen).toEqual(['a', 'b']);
    expect(await turns.play(10_000)).toBe(true);
    expect(state.seen).toEqual(['a', 'b', 'c', 'd']);
  });

  it('plays nothing where no channel is registered, at the day’s maximum, or when the server cannot be read', async () => {
    for (const options of [{ registered: ['JP'] }, { country: '' }, { remaining: 0 }, { fails: true }]) {
      const { turns, state } = setUp({ queue: [video('a')], ...options });
      expect(await turns.play(60_000)).toBe(false);
      expect(state.seen).toEqual([]);
    }
    const { turns, state } = setUp({ queue: [video('a'), video('b')], remaining: 1 });
    expect(await turns.play(60_000)).toBe(false);
    expect(state.seen).toEqual(['a']);
  });

  it('passes over a video without a verdict, and rests after many in a row', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const { turns, state } = setUp({ queue: ids.map((id) => video(id)), outcomes: Object.fromEntries(ids.map((id) => [id, unknown])) });
    expect(await turns.play(600_000)).toBe(false);
    expect(state.seen).toHaveLength(5);
    expect(state.stored).toEqual([]);
    // Resting: not at once again, and later with the one it had not reached.
    expect(await turns.play(600_000)).toBe(false);
    expect(state.seen).toHaveLength(5);
    state.pass(11 * 60_000);
    await turns.play(5000);
    expect(state.seen.at(-1)).toBe('f');
  });

  it('[F-M12-108] what the operator calls no karaoke video is refused for good, also a moment after it played (D-225)', async () => {
    const outcomes: Record<string, Outcome> = { a: 'stopped' };
    const { turns, state } = setUp({ queue: [video('a'), video('b')], outcomes, say: (id) => id === 'a' && turns.notKaraoke() });
    expect(await turns.play(6_000)).toBe(true);
    expect(state.stored).toEqual([{ country: 'KR', videoId: 'a', verdict: 'refused', code: 'NOT_KARAOKE' }]);
    expect([turns.checked, turns.refused]).toEqual([1, 1]);
    // Stopped by a press without that word: the run ends, nothing is stored.
    const other = setUp({ queue: [video('a')], outcomes });
    expect(await other.turns.play(60_000)).toBe(true);
    expect(other.state.stored).toEqual([]);
  });

  it('stops at once when the run is stopped', async () => {
    const { turns, state } = setUp({ queue: [video('a')] });
    state.on = false;
    await turns.play(60_000);
    expect(state.seen).toEqual([]);
  });
});
