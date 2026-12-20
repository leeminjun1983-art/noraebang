import { LEARNED_FPS, STANCE, type LearnedDance } from '@gk/dance-coach';
import { describe, expect, it } from 'vitest';
import { RESCAN_RATES, rescanHelps } from '../../apps/admin/src/lib/learn/auto';
import { groupBySong } from '../../apps/admin/src/lib/learn/choose';

const scan = (quality: NonNullable<LearnedDance['quality']>, seen = 1): LearnedDance => ({
  version: 1,
  fps: LEARNED_FPS,
  startSec: 0,
  sourceVideoId: 'RESCANvid01',
  frames: Array.from({ length: 600 }, (_, i) => (i / 600 < seen ? { ...STANCE, armRaiseL: 20 + (i % 40) } : null)),
  quality,
});

describe('D-117 scanning again and grouping what waits [F-M12-31]', () => {
  it('a scan under 95 from misreadings is scanned again slower; cuts, nobody or a refusal are not', () => {
    expect(RESCAN_RATES).toEqual([0.75, 0.5]);
    const shaky = scan({ jitter: 9, switchesPerMin: 0, unclear: 0.1, grouped: 0, dropped: 0.05, cutsPerMin: 0 });
    expect(rescanHelps({ kind: 'done', dance: shaky })).toBe(true);
    expect(rescanHelps({ kind: 'done', dance: scan({ jitter: 2, switchesPerMin: 0, unclear: 0, grouped: 0, dropped: 0, cutsPerMin: 0 }, 0.5) })).toBe(true);
    expect(rescanHelps({ kind: 'done', dance: scan({ jitter: 2, switchesPerMin: 0, unclear: 0, grouped: 0, dropped: 0, cutsPerMin: 6 }) })).toBe(false);
    expect(rescanHelps({ kind: 'done', dance: null })).toBe(false);
    expect(rescanHelps({ kind: 'unplayable' })).toBe(false);
    expect(rescanHelps({ kind: 'too_long' })).toBe(false);
  });

  it('the videos of one song waiting for the operator are one row', () => {
    const attempt = (danceVideoId: string, songVideoId: string) => ({ danceVideoId, songVideoId, title: danceVideoId, status: 'review' as const, reason: 'low_score' as const, coverage: 0.9, triedAt: '' });
    const groups = groupBySong([attempt('a1', 'song1'), attempt('b1', 'song2'), attempt('a2', 'song1'), attempt('c1', '')]);
    expect(groups.map((group) => [group.first.danceVideoId, group.others.map((other) => other.danceVideoId)])).toEqual([
      ['a1', ['a2']],
      ['b1', []],
      ['c1', []],
    ]);
  });
});
