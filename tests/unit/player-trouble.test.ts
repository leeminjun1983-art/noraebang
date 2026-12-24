import { mapPlayerError, apiLoadError } from '@gk/youtube-player';
import { describe, expect, it } from 'vitest';
import { SLOW_MS, troubleWatch } from '../../apps/admin/src/lib/learn/trouble';

describe('D-155 why a video does not play', () => {
  it('[F-M12-53] refused, not loaded, failed and not started are told apart; a playing or waiting one is no trouble', () => {
    const say = (state: Parameters<ReturnType<typeof troubleWatch>>[0]) => troubleWatch()(state, 0);
    for (const code of [2, 100, 101, 150]) expect(say({ status: 'error', error: mapPlayerError(code) })).toBe('refused');
    expect(say({ status: 'error', error: apiLoadError() })).toBe('offline');
    for (const code of [5, 153, null]) expect(say({ status: 'error', error: mapPlayerError(code) })).toBe('failed');
    expect(say({ status: 'blocked', error: null })).toBe('blocked');
    for (const status of ['idle', 'loading', 'cued', 'playing', 'paused', 'ended', 'buffering'] as const) expect(say({ status, error: null })).toBeNull();
  });

  it('[F-M12-53] only loading without a break counts as slow', () => {
    const watch = troubleWatch();
    const at = (status: 'buffering' | 'playing', now: number) => watch({ status, error: null }, now);
    expect(at('buffering', 0)).toBeNull();
    expect(at('buffering', SLOW_MS - 1)).toBeNull();
    expect(at('buffering', SLOW_MS)).toBe('slow');
    expect(at('playing', SLOW_MS + 1)).toBeNull();
    expect(at('buffering', SLOW_MS + 2)).toBeNull();
  });
});
