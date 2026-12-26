import { describe, expect, it } from 'vitest';
import { CameraTilt, findJumps, jumpHeight } from './jumps';
import { DanceRecorder, LEARNED_FPS, decodeLearned, encodeLearned, type LearnedDance } from './learned';
import { performLearned } from './perform-learned';
import { completePose, solvePose, type PartialPose } from './rig';
import { landmarksFromRig, type Landmark } from './scoring';

const ASPECT = 16 / 9;
const noise = (i: number, k: number) => ((((i * 7919 + k * 104729) % 1000) / 1000) - 0.5) * 0.006;

/** A video of the coach's own body: the pose at each time, and what the camera or the place on the stage does to the picture. */
function scan(poseAt: (sec: number) => PartialPose, options: { picture?: (p: Landmark, sec: number, index: number) => Landmark; camera?: (sec: number) => number; seconds?: number; cutAt?: number } = {}): LearnedDance {
  const recorder = new DanceRecorder();
  const seconds = options.seconds ?? 4;
  for (let i = 0; i < seconds * LEARNED_FPS; i += 1) {
    const sec = i / LEARNED_FPS;
    const camera = options.camera?.(sec) ?? 0;
    const points = landmarksFromRig(solvePose(completePose(poseAt(sec))), { aspect: ASPECT, scale: 0.6, floorY: 0.9 }).map((p, k) => {
      const seen = options.picture?.(p, sec, k) ?? p;
      return { ...seen, x: seen.x + noise(i, k), y: seen.y + noise(i, k + 40) + camera };
    });
    recorder.noteCamera(camera);
    recorder.add(sec, [points], ASPECT, options.cutAt === i);
  }
  return recorder.finish('abcdefghijk')!;
}

/** Leaves the floor at `at` for as long as a jump that high takes. */
const airtime = (height: number) => Math.sqrt((8 * height * 1.65) / 9.81);
const hop = (sec: number, at: number, height: number) => {
  const t = (sec - at) / airtime(height);
  return t > 0 && t < 1 ? 4 * height * t * (1 - t) : 0;
};
const heights = (dance: LearnedDance) => dance.frames.map((pose) => pose!.rootY);
const highest = (dance: LearnedDance) => Math.max(...heights(dance));

describe('jumps in a dance video (D-173) [F-M12-67]', () => {
  it('a jump is read at its time and height, stored, and danced by the coach', () => {
    const dance = scan((sec) => ({ rootY: hop(sec, 1.5, 0.14), armRaiseL: 120, armRaiseR: 120 }));
    expect(dance.quality!.jumps).toBe(1);
    expect(highest(dance)).toBeGreaterThan(0.12);
    expect(highest(dance)).toBeLessThan(0.16);
    const top = heights(dance).indexOf(highest(dance)) / LEARNED_FPS;
    expect(Math.abs(top - (1.5 + airtime(0.14) / 2))).toBeLessThan(0.05);
    // On the floor before and after.
    expect(Math.max(...heights(dance).slice(0, 43), ...heights(dance).slice(63))).toBe(0);
    const stored = decodeLearned(JSON.parse(JSON.stringify(encodeLearned(dance))))!;
    expect(stored.quality!.jumps).toBe(1);
    // As the coach shows it (smoothed): still off the floor, both feet, about as high.
    const shown = performLearned(stored);
    expect(highest(shown)).toBeGreaterThan(0.11);
    const joints = solvePose(shown.frames[Math.round(top * LEARNED_FPS)]!).joints;
    expect(Math.min(joints.ankleL[1], joints.ankleR[1])).toBeGreaterThan(0.13);
  });

  it('small hops one after the other are each read', () => {
    const dance = scan((sec) => ({ rootY: [1, 1.5, 2, 2.5].reduce((sum, at) => sum + hop(sec, at, 0.06), 0) }));
    expect(dance.quality!.jumps).toBe(4);
    expect(highest(performLearned(dance))).toBeGreaterThan(0.045);
  });

  it('a jump with the knees drawn up is read', () => {
    const dance = scan((sec) => {
      const up = hop(sec, 1.5, 0.12) / 0.12;
      return { rootY: 0.12 * up + 0.05 * up, legLiftL: 35 * up, kneeL: 60 * up, legLiftR: 35 * up, kneeR: 60 * up };
    });
    expect(dance.quality!.jumps).toBe(1);
  });

  it('bending the knees, lifting one leg and standing on tiptoe are no jumps', () => {
    const wave = (sec: number) => Math.max(0, Math.sin(2 * Math.PI * sec));
    expect(scan((sec) => ({ kneeL: 60 * wave(sec), legLiftL: 30 * wave(sec), kneeR: 60 * wave(sec), legLiftR: 30 * wave(sec) })).quality!.jumps).toBe(0);
    expect(scan((sec) => ({ kneeL: 80 * wave(sec), legLiftL: 60 * wave(sec) })).quality!.jumps).toBe(0);
    expect(scan((sec) => ({ footPointL: 45 * wave(sec), footPointR: 45 * wave(sec) })).quality!.jumps).toBe(0);
  });

  it('a quick step back and forward (the feet go up in the picture, the hips hardly) is no jump', () => {
    const back = scan(() => ({}), { picture: (p, sec) => ({ ...p, y: 0.52 + (p.y - 0.52) * (1 - 1.2 * hop(sec, 1.5, 0.12)) }) });
    expect(back.quality!.jumps).toBe(0);
  });

  it('feet misread for a moment are no jump', () => {
    const misread = scan(() => ({}), { picture: (p, sec, k) => (k >= 27 && k <= 32 && sec > 1.5 && sec < 1.8 ? { ...p, y: p.y - 0.12 } : p) });
    expect(misread.quality!.jumps).toBe(0);
  });

  it('the camera moving up and down is no jump; a jump while the camera stands still is', () => {
    expect(scan(() => ({}), { camera: (sec) => -0.6 * hop(sec, 1.5, 0.12) }).quality!.jumps).toBe(0);
    expect(scan((sec) => ({ rootY: hop(sec, 2.5, 0.12) }), { camera: (sec) => 0.05 * Math.min(1, sec) }).quality!.jumps).toBe(1);
  });

  it('a camera cut in the middle of what looks like a jump is not joined into one', () => {
    expect(scan((sec) => ({ rootY: hop(sec, 1.5, 0.12) }), { cutAt: Math.round(1.7 * LEARNED_FPS) }).quality!.jumps).toBe(0);
  });

  it('nobody seen: nothing found, and off the jumps the height is 0', () => {
    expect(findJumps([null, null, null], 30, 0.3)).toEqual([]);
    expect(jumpHeight([{ from: 10, to: 20, height: 0.1 }], 15)).toBeCloseTo(0.1);
    expect(jumpHeight([{ from: 10, to: 20, height: 0.1 }], 20)).toBe(0);
  });
});

describe('the camera moving up or down (D-173) [F-M12-67]', () => {
  const W = 48;
  const H = 180;
  /** A room (a window, a skirting board) moved down by `down` rows, with something in front of columns 18 – 29. */
  const room = (down: number, front: number, flat = false) => {
    const out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1)
      for (let x = 0; x < W; x += 1) {
        const at = y - down;
        let grey = flat ? 90 : 90 + 60 / (1 + Math.exp(-(at - 40))) - 60 / (1 + Math.exp(-(at - 80))) - 50 / (1 + Math.exp(-(at - 140)));
        if (x >= 18 && x < 30) grey = Math.abs(y - 90 - front) < 40 ? 230 : 20;
        out.set([grey, grey, grey, 255], (y * W + x) * 4);
      }
    return out;
  };
  const person: Landmark[] = [{ x: 0.4, y: 0.2, z: 0, visibility: 1 }, { x: 0.6, y: 0.9, z: 0, visibility: 1 }];

  it('is read from the background, whatever the dancer does', () => {
    const tilt = new CameraTilt(W, H);
    let moved = 0;
    for (let i = 0; i <= 20; i += 1) moved = tilt.feed(room(i * 0.7, -i), [person]);
    expect(moved * H).toBeGreaterThan(12.5);
    expect(moved * H).toBeLessThan(15.5);
  });

  it('a dancer jumping before a still camera, seen or not noticed, moves nothing; nor does a bare wall', () => {
    for (const people of [[person], []]) {
      const tilt = new CameraTilt(W, H);
      for (let i = 0; i <= 10; i += 1) expect(Math.abs(tilt.feed(room(0, -3 * i), people) * H)).toBeLessThan(0.3);
    }
    const bare = new CameraTilt(W, H);
    for (let i = 0; i <= 10; i += 1) expect(bare.feed(room(i, 0, true), [person])).toBe(0);
  });
});
