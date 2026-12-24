import { describe, expect, it } from 'vitest';
import { SECOND_INPUT, SECOND_KEYPOINTS, SECOND_MEAN, SECOND_PAIRS, SECOND_SPLIT, SECOND_STD, SECOND_UNSURE_VISIBILITY, decodeSecond, nearestDancer, refineWithSecond, secondBox, secondInput, type SecondPoint } from './second-reader';
import { LM, landmarksFromRig } from './scoring';
import { STANCE, solvePose } from './rig';

const ASPECT = 16 / 9;
const body = () => landmarksFromRig(solvePose(STANCE), { aspect: ASPECT, scale: 0.5 });

describe('D-124 second reading of the dancer (RTMW) [F-M12-39]', () => {
  it('reads a 3:4 box around the dancer, padded', () => {
    const box = secondBox(body(), 1280, 720)!;
    expect(box.width / box.height).toBeCloseTo(SECOND_INPUT.width / SECOND_INPUT.height);
    const xs = body().filter((p) => p.visibility >= 0.3).map((p) => p.x * 1280);
    expect(box.x).toBeLessThan(Math.min(...xs));
    expect(box.x + box.width).toBeGreaterThan(Math.max(...xs));
    expect(secondBox(body().slice(0, 5), 1280, 720)).toBeNull();
  });

  it('decodes the best bin of each keypoint back into the picture, with the lower peak as the score', () => {
    const binsX = SECOND_INPUT.width * SECOND_SPLIT;
    const binsY = SECOND_INPUT.height * SECOND_SPLIT;
    const x = new Float32Array(SECOND_KEYPOINTS * binsX);
    const y = new Float32Array(SECOND_KEYPOINTS * binsY);
    // Keypoint 3 at the middle of the input, peaks 0.9 across and 0.6 down.
    x[3 * binsX + binsX / 2] = 0.9;
    y[3 * binsY + binsY / 2] = 0.6;
    const box = { x: 100, y: 50, width: 300, height: 400 };
    const points = decodeSecond(x, y, box, 1000, 500);
    expect(points).toHaveLength(SECOND_KEYPOINTS);
    expect(points[3]!.x).toBeCloseTo(250 / 1000);
    expect(points[3]!.y).toBeCloseTo(250 / 500);
    expect(points[3]!.score).toBeCloseTo(0.6);
  });

  it('averages joints both models put in the same place and marks those they disagree on unsure', () => {
    const mine = body();
    const second: SecondPoint[] = Array.from({ length: SECOND_KEYPOINTS }, () => ({ x: 0, y: 0, score: 0 }));
    for (const [m, s] of SECOND_PAIRS) second[s] = { x: mine[m]!.x + 0.002, y: mine[m]!.y, score: 0.9 };
    // The left wrist: the second model sees it far away.
    second[9] = { x: mine[LM.wristL]!.x + 0.2, y: mine[LM.wristL]!.y, score: 0.9 };
    // The right knee: the second model is unsure; not used.
    second[14] = { x: 0.9, y: 0.9, score: 0.2 };
    const { landmarks, checked, agreed } = refineWithSecond(mine, second, ASPECT);
    expect(checked).toBe(SECOND_PAIRS.length - 1);
    expect(agreed).toBe(SECOND_PAIRS.length - 2);
    expect(landmarks[LM.wristL]!.visibility).toBe(SECOND_UNSURE_VISIBILITY);
    expect(landmarks[LM.wristL]!.disputed).toBe(true);
    expect(landmarks[LM.elbowL]!.disputed).toBe(false);
    expect(landmarks[LM.wristL]!.x).toBe(mine[LM.wristL]!.x);
    expect(landmarks[LM.elbowL]!.x).toBeCloseTo(mine[LM.elbowL]!.x + 0.001);
    expect(landmarks[LM.kneeR]).toEqual(mine[LM.kneeR]);
  });

  it('turns pixels into the model input and finds the dancer followed before', () => {
    const rgba = [SECOND_MEAN[0], SECOND_MEAN[1] + SECOND_STD[1], SECOND_MEAN[2] - SECOND_STD[2], 255];
    expect([...secondInput(rgba, 1, 1)].map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 1, -1]);
    const shifted = body().map((p) => ({ ...p, x: p.x + 0.3 }));
    expect(nearestDancer([shifted, body()], body())).toBe(1);
    expect(nearestDancer([shifted], body())).toBe(-1);
    expect(nearestDancer([body()], null)).toBe(-1);
  });
});
