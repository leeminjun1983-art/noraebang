import { describe, expect, it } from 'vitest';
import { STANCE, mirrorPose, type Pose } from './rig';
import { LEARNED_FPS, type LearnedDance } from './learned';
import { COMPARE_LIMITS, combineReadings, compareLearned, mergeLearned, mirrorLearned } from './compare';
import { jitterOf } from './learned';
import { learnedScore } from './quality';

/** A dance of `seconds`: arms and a knee moving in a pattern that does not repeat (so only one offset fits). */
const poseAt = (t: number, noise = 0, leftOnly = false): Pose => ({
  ...STANCE,
  armRaiseL: 60 + 50 * Math.sin(t * 1.3) + 20 * Math.sin(t * 0.37) + noise,
  armRaiseR: leftOnly ? 14 : 60 + 50 * Math.cos(t * 0.9) + 15 * Math.sin(t * 0.21) - noise,
  elbowL: 40 + 30 * Math.sin(t * 2.1) + noise,
  kneeR: 20 + 15 * Math.sin(t * 0.7) - noise,
  armSwingL: 20 + 25 * Math.sin(t * 0.53),
});
const dance = (id: string, startSec: number, seconds: number, make: (t: number, i: number) => Pose | null, songStart = 0): LearnedDance => ({
  version: 1,
  fps: LEARNED_FPS,
  startSec,
  sourceVideoId: id,
  frames: Array.from({ length: seconds * LEARNED_FPS }, (_, i) => make(songStart + i / LEARNED_FPS, i)),
});

describe('D-116 the same dance learned from two videos [F-M12-30]', () => {
  const base = dance('BASEdance01', 2, 60, (t) => poseAt(t));

  it('finds that another video starting later, a little noisy and off by a few frames, is the same dance', () => {
    // The base shows the song from 2 s before its own start (video time b = song time + 2); the other
    // from 7.3 s (τ = song time + 7.3), and its dancer is up to 0.2 s early or late.
    const other = dance('OTHRdance02', 0, 70, (t, i) => poseAt(t - 7.3 + 0.2 * Math.sin(i / 17), (i % 7) - 3));
    const result = compareLearned(base, other);
    expect(result.agree).toBe(true);
    expect(result.mirrored).toBe(false);
    expect(result.offsetSec).toBeCloseTo(5.3, 1);
    expect(result.overlap).toBeGreaterThanOrEqual(COMPARE_LIMITS.overlap);
    expect(result.median).toBeLessThan(5);
  });

  it('a mirrored video of the same dance agrees once mirrored back', () => {
    const mirrored = dance('MIRRdance01', 2, 60, (t) => mirrorPose(poseAt(t)));
    const result = compareLearned(base, mirrored);
    expect(result).toMatchObject({ agree: true, mirrored: true, offsetSec: 0 });
  });

  it('another dance to the same song does not agree, nor one that hardly overlaps', () => {
    const different = dance('DIFFdance01', 2, 60, (t) => poseAt(t * 1.7 + 11));
    const result = compareLearned(base, different);
    expect(result.agree).toBe(false);
    expect(result.median).toBeGreaterThan(COMPARE_LIMITS.median);
    const short = dance('SHRTdance01', 2, 10, (t) => poseAt(t));
    expect(compareLearned(base, short).agree).toBe(false);
  });

  it('merging averages what agrees, keeps the base where they differ and fills what the base did not see', () => {
    // The base missed seconds 10-14; the other saw everything, with the right arm 8° higher.
    const gappy = dance('GAPPdance01', 0, 40, (t, i) => (i >= 10 * LEARNED_FPS && i < 14 * LEARNED_FPS ? null : poseAt(t)));
    const other = dance('FULLdance01', 0, 40, (t) => ({ ...poseAt(t), armRaiseR: poseAt(t).armRaiseR + 8 }));
    const comparison = compareLearned(gappy, other);
    expect(comparison.agree).toBe(true);
    const merged = mergeLearned(gappy, other, comparison)!;
    expect(merged.filled).toBe(4 * LEARNED_FPS);
    expect(merged.averaged).toBeGreaterThan(30 * LEARNED_FPS);
    expect(merged.dance.sourceVideoId).toBe('GAPPdance01');
    expect(merged.dance.frames.every(Boolean)).toBe(true);
    // Averaged: half way.
    expect(merged.dance.frames[5 * LEARNED_FPS]!.armRaiseR).toBeCloseTo(poseAt(5).armRaiseR + 4, 0);
    // Filled from the other video.
    expect(merged.dance.frames[12 * LEARNED_FPS]!.armRaiseR).toBeCloseTo(poseAt(12).armRaiseR + 8, 0);
    // A difference larger than the merge limit keeps the base.
    const far = dance('FARRdance01', 0, 40, (t) => ({ ...poseAt(t), headTurn: 60 }));
    const kept = mergeLearned(gappy, far)!;
    expect(kept.dance.frames[5 * LEARNED_FPS]!.headTurn).toBe(0);
    // Different dances are not merged.
    expect(mergeLearned(base, dance('DIFFdance02', 2, 60, (t) => poseAt(t * 1.7 + 11)))).toBeNull();
  });
});

describe('D-117 the same video scanned again, slower, made into one reading [F-M12-31]', () => {
  /** Readings of one video with their own misreadings: a deterministic wobble and a different stretch missed. */
  const reading = (seed: number) => {
    const frames = Array.from({ length: 60 * LEARNED_FPS }, (_, i) => {
      if (i % 10 === seed) return null;
      const wobble = 20 * Math.sin(i * (1.7 + seed * 0.37) + seed);
      return { ...poseAt(i / LEARNED_FPS), armRaiseL: poseAt(i / LEARNED_FPS).armRaiseL + wobble, kneeR: poseAt(i / LEARNED_FPS).kneeR - wobble };
    });
    return { version: 1 as const, fps: LEARNED_FPS, startSec: 0, sourceVideoId: 'SAMEvideo01', frames, quality: { jitter: Math.round(jitterOf(frames) * 10) / 10, switchesPerMin: 0, unclear: 0.1, grouped: 0, dropped: 0.05, cutsPerMin: seed === 2 ? 1 : 0 } };
  };

  it('scores higher than every reading on its own: less jitter, frames filled; cuts the fewest counted', () => {
    const readings = [reading(0), reading(1), reading(2)];
    const scores = readings.map((r) => learnedScore(r)!.score);
    const combined = combineReadings(readings)!;
    expect(combined.used).toBe(3);
    expect(combined.dance.sourceVideoId).toBe('SAMEvideo01');
    expect(combined.dance.quality!.jitter).toBeLessThan(Math.min(...readings.map((r) => r.quality.jitter)));
    expect(combined.dance.quality!.cutsPerMin).toBe(0);
    expect(combined.dance.quality!.unclear).toBe(0.1);
    expect(combined.dance.frames.filter(Boolean).length).toBeGreaterThan(readings[0]!.frames.filter(Boolean).length);
    expect(learnedScore(combined.dance)!.score).toBeGreaterThan(Math.max(...scores));
  });

  it('a reading of another dance is not merged in; nothing usable gives null', () => {
    const other = { ...reading(1), frames: reading(1).frames.map((pose, i) => (pose ? poseAt(i / LEARNED_FPS * 1.7 + 11) : null)) };
    expect(combineReadings([reading(0), other])!.used).toBe(1);
    expect(combineReadings([{ ...reading(0), frames: [null, null] }])).toBeNull();
  });
});

describe('D-129 a dance learned from a mirrored video is turned back [F-M12-41]', () => {
  it('swaps left and right in the poses, in what was seen and in the hands; twice gives the original', () => {
    const base: LearnedDance = {
      ...dance('mirrored001', 0, 2, (t) => poseAt(t)),
      seen: [[90, 40, 80, 30, 70], null],
      handL: [[1, 2, 3, 4, 5, 6], null],
      handR: [[6, 5, 4, 3, 2, 1], null],
    };
    const turned = mirrorLearned(base);
    expect(turned.frames[5]).toEqual(mirrorPose(base.frames[5]!));
    expect(turned.frames[5]!.armRaiseL).toBe(base.frames[5]!.armRaiseR);
    expect(turned.seen?.[0]).toEqual([40, 90, 30, 80, 70]);
    expect(turned.seen?.[1]).toBeNull();
    expect(turned.handL).toEqual(base.handR);
    expect(turned.handR).toEqual(base.handL);
    const back = mirrorLearned(turned);
    expect(back.frames).toEqual(base.frames);
    expect(back.seen).toEqual(base.seen);
    // Compared with the original, the turned-back dance is the same dance, not a mirrored one.
    const original = dance('original001', 0, 30, (t) => poseAt(t));
    const fromMirror = mirrorLearned(dance('mirrored002', 0, 30, (t) => mirrorPose(poseAt(t))));
    expect(compareLearned(original, fromMirror)).toMatchObject({ agree: true, mirrored: false });
  });
});
