import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** The decision of `apps/web/public/audio/late.js`, run as it is, without a browser (D-259). */
function judge(): (timestamp: number, now: number) => boolean {
  const context = { postMessage: () => {}, made: null as unknown };
  runInNewContext(`${readFileSync(new URL('../../../apps/web/public/audio/late.js', import.meta.url), 'utf8')}\nmade = createJudge();`, context);
  return context.made as (timestamp: number, now: number) => boolean;
}

/** Pieces of 10 ms; `late` says how much later than usual each of them comes. Returns which are played. */
function send(count: number, late: (at: number) => number, first = 0): boolean[] {
  const worthPlaying = judge();
  return Array.from({ length: count }, (_, at) => worthPlaying((first + at * 480) >>> 0, 5_000 + at * 10 + late(at)));
}

describe('what comes too late is left out [F-M09-15]', () => {
  it('plays everything on an ordinary home network', () => {
    expect(send(6_000, (at) => (at * 37) % 70)).not.toContain(false);
  });

  it('after a hold of 150 ms only the oldest pieces are left out', () => {
    // Pieces 100 to 114 are held and come together with piece 115.
    const played = send(200, (at) => (at >= 100 && at < 115 ? (115 - at) * 10 : 0));
    expect(played.flatMap((one, at) => (one ? [] : [at]))).toEqual([100, 101, 102, 103, 104, 105, 106]);
  });

  it('gives in when the way itself has become longer, instead of staying silent', () => {
    const played = send(400, (at) => (at >= 100 ? 200 : 0));
    expect(played.slice(135)).not.toContain(false);
    expect(played.filter((one) => !one).length).toBeLessThan(35);
  });

  it('follows two clocks that do not run alike, and a counter that starts over', () => {
    expect(send(60_000, (at) => at * 0.001)).not.toContain(false);
    expect(send(400, () => 0, 2 ** 32 - 48_000)).not.toContain(false);
  });
});
