import { describe, expect, it } from 'vitest';
import { STANCE, mirrorPose, type Pose } from './rig';
import { LEARNED_FPS, type LearnedDance } from './learned';
import { COMPARE_LIMITS, compareLearned, mergeLearned } from './compare';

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
    const gappy = dance('GAPPdance01', 0, 40, (t, i) => (i >= 100 && i < 140 ? null : poseAt(t)));
    const other = dance('FULLdance01', 0, 40, (t) => ({ ...poseAt(t), armRaiseR: poseAt(t).armRaiseR + 8 }));
    const comparison = compareLearned(gappy, other);
    expect(comparison.agree).toBe(true);
    const merged = mergeLearned(gappy, other, comparison)!;
    expect(merged.filled).toBe(40);
    expect(merged.averaged).toBeGreaterThan(300);
    expect(merged.dance.sourceVideoId).toBe('GAPPdance01');
    expect(merged.dance.frames.every(Boolean)).toBe(true);
    // Averaged: half way.
    expect(merged.dance.frames[50]!.armRaiseR).toBeCloseTo(poseAt(5).armRaiseR + 4, 0);
    // Filled from the other video.
    expect(merged.dance.frames[120]!.armRaiseR).toBeCloseTo(poseAt(12).armRaiseR + 8, 0);
    // A difference larger than the merge limit keeps the base.
    const far = dance('FARRdance01', 0, 40, (t) => ({ ...poseAt(t), headTurn: 60 }));
    const kept = mergeLearned(gappy, far)!;
    expect(kept.dance.frames[50]!.headTurn).toBe(0);
    // Different dances are not merged.
    expect(mergeLearned(base, dance('DIFFdance02', 2, 60, (t) => poseAt(t * 1.7 + 11)))).toBeNull();
  });
});
