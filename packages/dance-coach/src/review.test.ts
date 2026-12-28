import { describe, expect, it } from 'vitest';
import type { LearnedDance } from './learned';
import { STANCE, type Pose } from './rig';
import { doubtfulTimes, reviewDance } from './review';

const FPS = 30;
/** Thirty seconds of a dance whose arms and legs keep changing, never twice the same way. */
const pose = (t: number): Pose => ({
  ...STANCE,
  armRaiseL: 70 + 60 * Math.sin(t * 1.3) * Math.cos(t * 0.31),
  armRaiseR: 70 + 60 * Math.cos(t * 0.9 + Math.sin(t * 0.4)),
  elbowL: 60 + 40 * Math.sin(t * 0.7 + 1),
  legLiftL: 20 + 20 * Math.sin(t * 1.1),
  legLiftR: 20 + 20 * Math.cos(t * 0.8),
});
const dance = (change: (pose: Pose, t: number) => Pose | null = (p) => p, extra: Partial<LearnedDance> = {}): LearnedDance => ({
  version: 1,
  fps: FPS,
  startSec: 0,
  sourceVideoId: 'review00001',
  frames: Array.from({ length: 30 * FPS }, (_, i) => change(pose(i / FPS), i / FPS)),
  ...extra,
});
const between = (t: number, from: number, to: number) => t >= from && t < to;
/** The left arm held still high up from the 10th to the 15th second. */
const wrongArm = (p: Pose, t: number): Pose => (between(t, 10, 15) ? { ...p, armRaiseL: 170, armSwingL: 90, elbowL: 140 } : p);
const marked = (review: ReturnType<typeof reviewDance>) => review.stretches.filter((s) => s.reasons.length > 0).map((s) => [s.fromSec, s.reasons, s.limbs]);

describe('where a person should look at a scanned dance (D-139)', () => {
  it('[F-M12-48] a clean dance has nothing to look at; unseen, shaking and unsurely seen stretches are told with their reason', () => {
    expect(marked(reviewDance(dance()))).toEqual([]);
    expect(marked(reviewDance(dance((p, t) => (between(t, 5, 8) ? null : p))))).toEqual([[5, ['unseen'], []]]);
    const shaking = dance((p, t) => (between(t, 20, 25) && Math.round(t * 10) % 2 ? { ...p, armRaiseL: p.armRaiseL + 40, armRaiseR: p.armRaiseR + 40, elbowL: p.elbowL + 40, legLiftL: p.legLiftL + 40, legLiftR: p.legLiftR + 40 } : p));
    expect(marked(reviewDance(shaking)).map(([from, reasons]) => [from, reasons])).toEqual([[20, ['shaky']]]);
    const seen = Array.from({ length: 30 * FPS }, (_, i) => [90, 90, 90, between(i / FPS, 0, 5) ? 20 : 90, 90]);
    expect(marked(reviewDance(dance(undefined, { seen })))).toEqual([[0, ['unsure'], ['legR']]]);
  });

  it('[F-M12-48] another video of the song that differs in one place marks it there; most of several decide which one is wrong', () => {
    const wrong = dance(wrongArm);
    const one = reviewDance(wrong, [dance()]);
    expect(one.compared).toBe(1);
    expect(marked(one)).toEqual([[10, ['differs'], ['armL']]]);
    // Two others agree with each other against this one, or this one and another against the third.
    expect(marked(reviewDance(wrong, [dance(), dance()]))).toEqual([[10, ['differs'], ['armL']]]);
    expect(marked(reviewDance(dance(), [dance(), wrong]))).toEqual([]);
    // Another choreography tells nothing.
    const other = dance((_, t) => ({ ...pose(t * 1.7 + 50), armRaiseL: 170 - pose(t).armRaiseL, elbowR: 130, kneeL: 90, kneeR: 90 }));
    expect(reviewDance(dance(), [other])).toMatchObject({ compared: 0 });
  });

  it('[F-M12-48] a limb seen unsurely is not said to be wrong; one that is elsewhere than it was seen for a second is (D-214)', () => {
    const wrong = (one: LearnedDance) => reviewDance(one).stretches.flatMap((s) => s.wrong.map((limb) => [s.fromSec, limb]));
    const seen = Array.from({ length: 30 * FPS }, () => [20, 90, 90, 90, 90]);
    expect(wrong(dance(undefined, { seen }))).toEqual([]);
    expect(reviewDance(dance(undefined, { seen })).measured).toBe(false);
    const off = [[0, 0, 0, 0], [9, 0, 0, 0], [0, 0, 10, 0], [0, 0, 0, 0], [0, 32, 0, 0], [0, 0, 0, 0]];
    const told = dance(undefined, { off });
    expect(wrong(told)).toEqual([[10, 'armR'], [20, 'legL']]);
    expect(marked(reviewDance(told))).toEqual([[10, ['off'], ['armR']], [20, ['off'], ['legL']]]);
    expect(reviewDance(told).measured).toBe(true);
  });

  it('[F-M12-48] doubtful stretches that touch are one', () => {
    const s = (fromSec: number, doubtful: boolean) => ({ fromSec, toSec: fromSec + 5, reasons: doubtful ? (['shaky'] as const).slice() : [], limbs: [], wrong: [] });
    expect(doubtfulTimes([s(0, true), s(5, true), s(10, false), s(15, true)])).toEqual([{ fromSec: 0, toSec: 10 }, { fromSec: 15, toSec: 20 }]);
  });
});
