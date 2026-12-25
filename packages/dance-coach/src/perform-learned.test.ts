import { describe, expect, it } from 'vitest';
import type { LearnedDance } from './learned';
import { fitCurve, performLearned } from './perform-learned';
import { completePose, solvePose, type PartialPose, type Pose } from './rig';

const FPS = 30;
const dance = (poseAt: (sec: number) => PartialPose | null, seconds = 6): LearnedDance => ({
  version: 1,
  fps: FPS,
  startSec: 0,
  sourceVideoId: 'v',
  frames: Array.from({ length: seconds * FPS }, (_, i) => {
    const pose = poseAt(i / FPS);
    return pose ? completePose(pose) : null;
  }),
});
const swing = (values: number[]) => Math.max(...values) - Math.min(...values);
const middle = <T,>(frames: readonly T[]) => frames.slice(FPS, -FPS);

describe('learned choreography as the coach shows it (D-163) [F-M12-02]', () => {
  it('a fitted curve keeps straight lines and arcs as they are', () => {
    const arc = Array.from({ length: 21 }, (_, i) => 3 + 2 * i - 0.5 * i * i);
    fitCurve(arc, 4).forEach((value, i) => expect(value).toBeCloseTo(arc[i]!, 6));
  });

  it('takes the trembling away and keeps quick moves', () => {
    const noise = (i: number) => ((i * 7919) % 5) - 2;
    const still = performLearned(dance((sec) => ({ armRaiseL: 60 + noise(Math.round(sec * FPS)) })));
    expect(swing(middle(still.frames).map((pose) => pose!.armRaiseL))).toBeLessThan(2.5);
    // an arm that goes there and back twice a second
    const quick = performLearned(dance((sec) => ({ armRaiseL: 70 + 40 * Math.sin(4 * Math.PI * sec) })));
    expect(swing(middle(quick.frames).map((pose) => pose!.armRaiseL))).toBeGreaterThan(74);
  });

  it('the foot that carries the body stays in place while the hips move over it', () => {
    // Both legs lean the same way and back: read as it is, the feet slide from side to side.
    const source = dance((sec) => ({ legSpreadL: 5 + 12 * Math.sin(Math.PI * sec), legSpreadR: 5 - 12 * Math.sin(Math.PI * sec) }));
    const slide = (frames: ReadonlyArray<Pose | null>) => {
      let sum = 0;
      for (let i = FPS; i < frames.length - FPS; i += 1) {
        const a = solvePose(frames[i - 1]!).joints;
        const b = solvePose(frames[i]!).joints;
        const foot = b.ankleL[1] < b.ankleR[1] ? 'ankleL' : 'ankleR';
        sum += Math.hypot(b[foot][0] - a[foot][0], b[foot][2] - a[foot][2]);
      }
      return sum;
    };
    expect(slide(performLearned(source).frames)).toBeLessThan(slide(source.frames) * 0.5);
  });

  it('turns past the back without spinning round, keeps the times and the places where nobody was seen', () => {
    const turned = performLearned(dance((sec) => (sec > 3 && sec < 3.5 ? null : { turn: 170 + ((sec * 10) % 20) > 180 ? -170 : 170 })));
    expect(turned.frames).toHaveLength(6 * FPS);
    expect(turned.frames[Math.round(3.2 * FPS)]).toBeNull();
    for (const pose of turned.frames) if (pose) expect(Math.abs(pose.turn)).toBeGreaterThan(165);
  });
});
