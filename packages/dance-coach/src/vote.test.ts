import { describe, expect, it } from 'vitest';
import { STANCE, mirrorPose, type Pose } from './rig';
import { LEARNED_FPS, LEARNED_READER, type LearnedDance } from './learned';
import { voteLearned } from './vote';

const poseAt = (t: number, noise = 0): Pose => ({
  ...STANCE,
  armRaiseL: 60 + 50 * Math.sin(t * 1.3) + 20 * Math.sin(t * 0.37) + noise,
  armRaiseR: 60 + 50 * Math.cos(t * 0.9) + 15 * Math.sin(t * 0.21) - noise,
  elbowL: 40 + 30 * Math.sin(t * 2.1) + noise,
  kneeR: 20 + 15 * Math.sin(t * 0.7) - noise,
  armSwingL: 20 + 25 * Math.sin(t * 0.53),
});
const dance = (id: string, make: (t: number, i: number) => Pose | null, seconds = 40): LearnedDance => ({
  version: 1, fps: LEARNED_FPS, startSec: 0, sourceVideoId: id, frames: Array.from({ length: seconds * LEARNED_FPS }, (_, i) => make(i / LEARNED_FPS, i)),
});
/** The left arm held out from 10 s to 14 s: another move than the song's. */
const armWrong = (t: number, pose: Pose): Pose => (t >= 10 && t < 14 ? { ...pose, armRaiseL: -20, elbowL: 150, armSwingL: 120, armTwistL: 80 } : pose);
const at = (result: LearnedDance, second: number) => result.frames[Math.round(second * LEARNED_FPS)]!;

describe('D-157 what most videos of a song show [F-M12-55]', () => {
  const right = dance('RIGHTdance1', (t) => poseAt(t));

  it('two of three that move alike put the third right, only in the limb and the seconds it stands alone', () => {
    const wrong = dance('WRONGdance1', (t) => armWrong(t, poseAt(t)));
    const second = dance('SECNDdance1', (t, i) => poseAt(t - 3, (i % 5) - 2), 43); // starts 3 s later
    const mirrored = dance('MIRRdance01', (t) => mirrorPose(poseAt(t)));
    const result = voteLearned(wrong, [second, mirrored]);
    expect(result).toMatchObject({ videos: 3, withIds: ['SECNDdance1', 'MIRRdance01'], split: 0 });
    expect(result.corrected).toBeGreaterThan(0.05);
    expect(result.corrected).toBeLessThan(0.15);
    for (const second of [10.5, 12, 13.5]) expect(Math.abs(at(result.dance, second).armRaiseL - at(right, second).armRaiseL), `${second}`).toBeLessThan(12);
    // The rest of the body and the other seconds are the base's own.
    expect(at(result.dance, 12).kneeR).toBe(at(wrong, 12).kneeR);
    expect(at(result.dance, 5)).toEqual(at(wrong, 5));
    // Put right once, nothing is left to change.
    expect(voteLearned(result.dance, [second, mirrored]).corrected).toBeLessThan(0.01);
  });

  it('the base keeps its move when one other agrees with it, and with only two videos', () => {
    const odd = dance('ODDdance001', (t) => armWrong(t, poseAt(t)));
    expect(voteLearned(right, [odd, dance('SAMEdance01', (t) => poseAt(t, 2))])).toMatchObject({ videos: 3, corrected: 0, split: 0 });
    const two = voteLearned(odd, [right]);
    expect(two).toMatchObject({ videos: 2, corrected: 0 });
    expect(two.dance).toBe(odd);
  });

  it('three that all differ are left for a person, and another dance has no say', () => {
    const one = dance('ONEdance001', (t) => armWrong(t, poseAt(t)));
    const other = dance('OTHRdance01', (t) => (t >= 10 && t < 14 ? { ...poseAt(t), armRaiseL: 170, elbowL: 0, armSwingL: -60, armTwistL: -60 } : poseAt(t)));
    const result = voteLearned(right, [one, other]);
    expect(result.corrected).toBe(0);
    expect(result.split).toBeGreaterThan(0.05);
    const different = dance('DIFFdance01', (t) => poseAt(t * 1.7 + 11));
    expect(voteLearned(right, [one, different]).videos).toBeLessThanOrEqual(3);
    // Read an earlier way: not counted either.
    expect(voteLearned(right, [one, { ...other, quality: { jitter: 0, switchesPerMin: 0, unclear: 0, reader: LEARNED_READER } }]).videos).toBe(2);
  });
});
