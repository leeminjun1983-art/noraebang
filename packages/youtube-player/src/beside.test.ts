import { describe, expect, it } from 'vitest';
import { BESIDE, createBesideKeeper, type BesideAction } from './beside';

/** A phone whose player needs `costSec` to sound again after every jump, and a screen that plays on. */
function room({ costSec = 0.4, noiseSec = 0.05, startSec = 30 } = {}) {
  const keeper = createBesideKeeper();
  let now = 0;
  const song = { state: 'playing' as 'playing' | 'waiting' | 'stopped', timeSec: startSec };
  const player = { state: 'stopped' as 'playing' | 'waiting' | 'stopped' | 'ended', timeSec: 0, durationSec: 200 };
  let silentUntil = 0;
  let shiftSec = 0;
  const log: { at: number; action: BesideAction }[] = [];
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i += 1) {
      now += 50;
      if (song.state === 'playing') song.timeSec += 0.05;
      if (player.state === 'playing' && now > silentUntil) player.timeSec += 0.05;
      const noise = noiseSec * (i % 60 === 0 ? 1 : -1);
      for (const action of keeper.step({ now, song: { ...song, timeSec: song.timeSec + noise }, player: { ...player }, shiftSec, fresh: i % 20 === 0 })) {
        log.push({ at: now, action });
        if (action.type === 'pause') player.state = 'stopped';
        if (action.type === 'play') player.state = 'playing';
        if (action.type === 'seek') {
          player.timeSec = action.toSec;
          silentUntil = now + costSec * 1000;
        }
      }
    }
  };
  return { run, song, player, log, apart: () => player.timeSec - song.timeSec - shiftSec, shift: (sec: number) => { shiftSec = sec; keeper.moved(); } };
}

describe('D-262 the song on a phone beside the picture on the screen [F-M03-01]', () => {
  it('starts where the screen is, and learns what a jump costs this phone', () => {
    const test = room({ costSec: 0.75 });
    test.run(25);
    expect(Math.abs(test.apart())).toBeLessThan(0.25);
    const before = test.log.length;
    test.run(120);
    expect(test.log.length, 'then it plays on without a cut').toBe(before);
  });

  it('pauses, goes on and jumps with the screen', () => {
    const test = room();
    test.run(15);
    test.song.state = 'stopped';
    test.run(2);
    expect(test.player.state).toBe('stopped');
    test.song.state = 'playing';
    test.run(12);
    expect(test.player.state).toBe('playing');
    test.song.timeSec = 90;
    test.run(15);
    expect(Math.abs(test.apart())).toBeLessThan(0.25);
  });

  it('plays on while the screen only loads', () => {
    const test = room();
    test.run(15);
    const before = test.log.length;
    test.song.state = 'waiting';
    test.run(3);
    expect(test.log.length).toBe(before);
    expect(test.player.state).toBe('playing');
  });

  it('follows a small shift the singer chose', () => {
    const test = room({ noiseSec: 0.01 });
    test.run(25);
    test.shift(0.1);
    test.run(25);
    expect(Math.abs(test.apart())).toBeLessThan(0.1);
  });

  it('does not cut the song again and again when corrections do not hold', () => {
    const test = room();
    test.run(10);
    // A phone that is always somewhere else after a jump.
    let seeks = 0;
    for (let i = 0; i < 20; i += 1) {
      const before = test.log.length;
      test.run(6);
      if (test.log.length > before) {
        seeks += 1;
        test.player.timeSec += i % 2 ? 0.45 : -0.45;
      } else if (i < 3) test.player.timeSec += 0.45;
    }
    expect(seeks).toBeLessThanOrEqual(2 * BESIDE.maxJumps + 2);
  });

  it('does not start a song again that is over here a moment earlier', () => {
    const test = room({ startSec: 198.5 });
    test.player.state = 'ended';
    test.run(3);
    expect(test.log).toEqual([]);
  });
});
