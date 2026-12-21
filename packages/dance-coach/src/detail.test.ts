import { describe, expect, it } from 'vitest';
import { FACE_VALUES, HAND_MIN_PX, HAND_VALUES, PART_NAMES, detailShare, faceBox, faceShapeOf, handBox, handShapeOf, partsSeen, readDetailTrack, smoothDetail, type Point3 } from './detail';
import { DanceRecorder, LEARNED_FPS, SURE_SEEN, UNSURE_SEEN, decodeLearned, encodeLearned, repairUnsure } from './learned';
import { rescanStretches, seenStretches } from './quality';
import { landmarksFromRig } from './scoring';
import { STANCE, solvePose } from './rig';

/** A hand of 21 points: each finger bent at its middle joint by `bend` degrees (0 straight). */
function handWith(bend: number, spread = 0): Point3[] {
  const points: Point3[] = [{ x: 0, y: 0, z: 0 }];
  const r = (bend * Math.PI) / 180;
  for (let f = 0; f < 5; f += 1) {
    const x = (f - 2) * 0.02;
    const tilt = ((f - 2) * spread * Math.PI) / 180;
    const dx = Math.sin(tilt);
    const dy = -Math.cos(tilt);
    const mcp = { x, y: -0.09, z: 0 };
    const pip = { x: mcp.x + dx * 0.03, y: mcp.y + dy * 0.03, z: 0 };
    // Past the middle joint the finger turns toward the palm (+z) by the bend.
    const dir = { x: dx * Math.cos(r), y: dy * Math.cos(r), z: Math.sin(r) };
    const dip = { x: pip.x + dir.x * 0.02, y: pip.y + dir.y * 0.02, z: pip.z + dir.z * 0.02 };
    const tip = { x: dip.x + dir.x * 0.02, y: dip.y + dir.y * 0.02, z: dip.z + dir.z * 0.02 };
    points.push(mcp, pip, dip, tip);
  }
  return points;
}

describe('D-123 fingers, face and parts seen [F-M12-38]', () => {
  it('reads how bent the fingers are and how wide they are spread', () => {
    const open = handShapeOf(handWith(0))!;
    const half = handShapeOf(handWith(90))!;
    expect(open).toHaveLength(HAND_VALUES.length);
    // Index, middle and ring (the knuckles of the thumb and little finger sit off the wrist's line).
    expect(open.slice(1, 4).every((value) => value < 10)).toBe(true);
    expect(half.slice(1, 4).every((value) => value > 30 && value < 50)).toBe(true);
    expect(handShapeOf(handWith(0, 20))![5]).toBeGreaterThan(open[5]! + 40);
    expect(handShapeOf(handWith(0).slice(0, 20))).toBeNull();
  });

  it('reads the face from the expression scores, both sides averaged', () => {
    const face = faceShapeOf([
      { categoryName: 'jawOpen', score: 0.5 },
      { categoryName: 'mouthSmileLeft', score: 0.8 },
      { categoryName: 'mouthSmileRight', score: 0.6 },
    ])!;
    expect(face).toHaveLength(FACE_VALUES.length);
    expect(face.slice(0, 3)).toEqual([50, 70, 0]);
    expect(faceShapeOf([])).toBeNull();
  });

  it('places the hand and face boxes from the body, and reads nothing too small', () => {
    const body = landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale: 0.8 });
    const box = handBox(body, 'L', 1920, 1080)!;
    expect(box.size).toBeGreaterThanOrEqual(HAND_MIN_PX);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.size).toBeLessThanOrEqual(1920);
    expect(faceBox(body, 1920, 1080)).not.toBeNull();
    // The same dancer in a small picture: too few pixels for the fingers.
    expect(handBox(body, 'L', 160, 90)).toBeNull();
    // An unseen wrist: no box.
    expect(handBox(body.map((p, k) => (k === 15 ? { ...p, visibility: 0.1 } : p)), 'L', 1920, 1080)).toBeNull();
    expect(partsSeen(body)).toHaveLength(PART_NAMES.length);
  });

  it('steadies a detail track and fills short gaps only', () => {
    const track = [[10], null, [30], [90], [30], null, null, null, null, null, null, null, [40]];
    const out = smoothDetail(track, 3, 2);
    expect(out[1]).toEqual([20]);
    // The one-frame jump is outvoted by its neighbours.
    expect(out[3]).toEqual([30]);
    // Too long a gap stays empty.
    expect(out[8]).toBeNull();
    expect(detailShare([{}, {}, null, {}], [[1], null, [1], null])).toBeCloseTo(1 / 3);
    expect(readDetailTrack([[1, 2], null], 2, 2)).toEqual([[1, 2], null]);
    expect(readDetailTrack([[1, 2]], 2, 2)).toBeNull();
  });

  it('a scan stores 30 frames a second with the parts seen, the hands and the face; they survive storing', () => {
    const recorder = new DanceRecorder();
    const body = landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale: 0.4 });
    for (let i = 0; i < 3 * LEARNED_FPS; i += 1) {
      const t = i / LEARNED_FPS;
      recorder.add(t, [body], 16 / 9);
      expect(recorder.followed).not.toBeNull();
      // Hands on even frames, the face on odd ones, as the scan reads them; the right hand never read.
      if (i % 2 === 0) recorder.addHand(t, 'L', handShapeOf(handWith(90)));
      else recorder.addFace(t, faceShapeOf([{ categoryName: 'jawOpen', score: 0.4 }]));
    }
    const dance = recorder.finish('abcdefghijk')!;
    expect(dance.fps).toBe(30);
    expect(dance.seen!.every(Boolean)).toBe(true);
    expect(dance.handR).toBeUndefined();
    // Every other frame read, the gaps between filled.
    expect(dance.handL!.slice(1, -1).every(Boolean)).toBe(true);
    expect(dance.face!.slice(1).every((v) => v?.[0] === 40)).toBe(true);
    expect(dance.quality!.hands).toBeGreaterThan(0.9);
    expect(dance.quality!.face).toBeGreaterThan(0.9);
    const back = decodeLearned(JSON.parse(JSON.stringify(encodeLearned(dance))))!;
    expect(back.handL).toEqual(dance.handL);
    expect(back.face).toEqual(dance.face);
    expect(back.seen).toEqual(dance.seen);
    expect(back.quality).toEqual(dance.quality);
    // A broken detail track is left out; the moves still read.
    expect(decodeLearned({ ...encodeLearned(dance), handL: [[1]] })!.handL).toBeUndefined();
    // Learned at 10 frames a second before D-123: still read.
    expect(decodeLearned({ ...encodeLearned(dance), fps: 10 })!.fps).toBe(10);
    expect(decodeLearned({ ...encodeLearned(dance), fps: 25 })).toBeNull();
  });

  it('in a video whose hands can be read, stretches with weak hands are looked at again', () => {
    const frames = Array.from({ length: 20 * LEARNED_FPS }, () => STANCE);
    const hand = [50, 50, 50, 50, 50, 50];
    // Hands read except in seconds 5-10.
    const handL = frames.map((_, i) => (i >= 5 * LEARNED_FPS && i < 10 * LEARNED_FPS ? null : hand));
    const dance = { fps: LEARNED_FPS, startSec: 0, frames, handL };
    expect(seenStretches(dance).map((s) => s.hands)).toEqual([1, 0, 1, 1]);
    expect(rescanStretches(dance)).toEqual([{ fromSec: 5, toSec: 10 }]);
    // Hands hardly ever read: too small in the whole video, not looked for again.
    const rare = frames.map((_, i) => (i < LEARNED_FPS ? hand : null));
    expect(rescanStretches({ ...dance, handL: rare })).toEqual([]);
  });
});

describe('D-124 a limb seen unsurely is taken from the frames around it [F-M12-39]', () => {
  it('blends only the unsure part from surely seen frames on both sides, within half a second', () => {
    const fps = 30;
    const frames = Array.from({ length: 31 }, (_, i) => ({ ...STANCE, armRaiseL: i * 3, kneeR: 10 }));
    // Frame 15: the left arm was guessed (shown at 170) and the estimator was unsure of it.
    frames[15] = { ...frames[15]!, armRaiseL: 170, kneeR: 40 };
    const seen = frames.map((_, i) => (i >= 14 && i <= 16 ? [i === 15 ? 20 : 60, 90, 90, 90, 90] : [90, 90, 90, 90, 90]));
    const { frames: out, repaired } = repairUnsure(frames, seen, fps);
    expect(repaired).toBe(1);
    // Blended from frames 13 and 17 (the surely seen ones): 39 + (51 - 39) / 2.
    expect(out[15]!.armRaiseL).toBeCloseTo(45);
    // The other parts keep the frame's own reading; frames seen in between (60) are left as read.
    expect(out[15]!.kneeR).toBe(40);
    expect(out[14]).toBe(frames[14]);
    // No sure frame on one side within half a second: the reading stays.
    const lonely = frames.map((_, i) => (i <= 15 ? [20, 90, 90, 90, 90] : [90, 90, 90, 90, 90]));
    expect(repairUnsure(frames, lonely, fps).frames[15]!.armRaiseL).toBe(170);
    expect(UNSURE_SEEN).toBeLessThan(SURE_SEEN);
  });
});
