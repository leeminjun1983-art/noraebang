import { describe, expect, it } from 'vitest';
import { apiLoadError, mapPlayerError } from './errors';
import { judgePlayTest, summarizePlayTest, type PlayTestOutcome } from './playtest';
import { initialPlayerState, type PlayerState } from './state';

const state = (patch: Partial<PlayerState>): PlayerState => ({ ...initialPlayerState(), videoId: 'abcdefghijk', ...patch });

describe('playback test verdicts [F-M03-10]', () => {
  it('waits while the video is loading, then gives up without a verdict', () => {
    expect(judgePlayTest(state({ status: 'loading' }), 0, 5000)).toBe('wait');
    expect(judgePlayTest(state({ status: 'buffering' }), 0, 19_999)).toBe('wait');
    expect(judgePlayTest(state({ status: 'buffering' }), 0, 20_000)).toEqual({ verdict: 'unknown', reason: 'timeout', ytCode: null });
  });

  it('counts a video as played only after it has been playing for a while', () => {
    expect(judgePlayTest(state({ status: 'playing' }), 1000, 2000)).toBe('wait');
    expect(judgePlayTest(state({ status: 'playing' }), 3000, 4000)).toEqual({ verdict: 'played', reason: 'playing', ytCode: null });
    // A very short video that ended after it had started.
    expect(judgePlayTest(state({ status: 'ended' }), 1200, 2000)).toMatchObject({ verdict: 'played' });
  });

  it('reports a refusal with the code the player gave', () => {
    for (const code of [101, 150]) {
      expect(judgePlayTest(state({ status: 'error', error: mapPlayerError(code) }), 0, 800)).toEqual({ verdict: 'refused', reason: 'embed_blocked', ytCode: code });
    }
    expect(judgePlayTest(state({ status: 'error', error: mapPlayerError(100) }), 0, 800)).toEqual({ verdict: 'refused', reason: 'not_found', ytCode: 100 });
    expect(judgePlayTest(state({ status: 'error', error: mapPlayerError(5) }), 0, 800)).toEqual({ verdict: 'refused', reason: 'video_error', ytCode: 5 });
  });

  it('never blames the video when the player itself could not start', () => {
    expect(judgePlayTest(state({ status: 'error', error: apiLoadError() }), 0, 800)).toMatchObject({ verdict: 'unknown', reason: 'player_setup' });
    expect(judgePlayTest(state({ status: 'error', error: mapPlayerError(153) }), 0, 800)).toMatchObject({ verdict: 'unknown', reason: 'player_setup', ytCode: 153 });
  });

  it('asks for a tap when the browser did not start playback by itself', () => {
    expect(judgePlayTest(state({ status: 'blocked' }), 0, 60_000)).toBe('tap');
  });

  it('adds the verdicts up', () => {
    const outcomes: PlayTestOutcome[] = [
      { verdict: 'played', reason: 'playing', ytCode: null },
      { verdict: 'played', reason: 'playing', ytCode: null },
      { verdict: 'refused', reason: 'embed_blocked', ytCode: 150 },
      { verdict: 'unknown', reason: 'timeout', ytCode: null },
    ];
    expect(summarizePlayTest(10, outcomes)).toEqual({ total: 10, tested: 4, played: 2, refused: 1, unknown: 1 });
  });
});
