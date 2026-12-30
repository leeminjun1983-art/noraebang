import { describe, expect, it } from 'vitest';
import { CrowdFollower, cropFor, cutByTile, dancingIn, MOVES_PICTURE, fromCrop, lookDistance, lookOf, mergeBoxes, ofBox, tilesFor, type Look, type PersonBox, type SeenPerson } from './crowd';
import type { ScanChecks } from './checks';
import { LEARNED_READER, learnedOutdated, readLearnedQuality } from './learned';
import { PUBLISH_SCORE, scoreOf } from './quality';
import { LM, type Landmark } from './scoring';

const RED = [200, 30, 30] as const;
const BLUE = [30, 30, 200] as const;
const WHITE = [240, 240, 240] as const;
const BLACK = [15, 15, 15] as const;
type Colour = readonly [number, number, number];
const dressed = (top: Colour, legs: Colour): Look => {
  const pixels: number[] = [];
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 20; x += 1) pixels.push(...(y < 20 ? top : legs), 255);
  return lookOf(pixels, 20, 40);
};
const box = (x: number, height = 200): PersonBox => ({ x: x - 40, y: 400 - height, width: 80, height, score: 0.8 });
const at = (x: number, look: Look | null, height?: number): SeenPerson => ({ box: box(x, height), look });
const LOOKS = [dressed(RED, BLACK), dressed(WHITE, BLUE), dressed(BLUE, WHITE)];

describe('M12 one of a group followed by the program [F-M12-101]', () => {
  it('clothes: the same are alike, others are not', () => {
    expect(lookDistance(dressed(RED, BLACK), dressed(RED, BLACK))).toBeCloseTo(0);
    expect(lookDistance(dressed(RED, BLACK), dressed(WHITE, BLACK))).toBeCloseTo(0.5);
    expect(lookDistance(dressed(RED, BLACK), dressed(BLUE, WHITE))).toBeCloseTo(1);
  });

  it('follows one person through crossings, by their clothes, without asking', () => {
    const follower = new CrowdFollower(1000);
    let followed: number | null = null;
    let wrong = 0;
    let missed = 0;
    for (let i = 0; i < 200; i += 1) {
      const sec = i * 0.2;
      // Three change places again and again; when two are at the same place only the one in front is seen.
      const xs = [500 + 220 * Math.sin(sec), 500 + 220 * Math.sin(sec + 2.1), 500 + 220 * Math.sin(sec + 4.2)];
      const order = [0, 1, 2].filter((one) => ![0, 1, 2].some((other) => other < one && Math.abs(xs[other]! - xs[one]!) < 45));
      if (i % 2) order.reverse();
      const index = follower.look(sec, order.map((one) => at(xs[one]!, LOOKS[one]!)));
      if (!follower.who) continue;
      if (index < 0) {
        missed += 1;
        continue;
      }
      followed ??= order[index]!;
      if (order[index] !== followed) wrong += 1;
    }
    expect(followed).not.toBeNull();
    expect(wrong).toBe(0);
    expect(missed).toBeLessThan(60);
    expect(follower.changes).toBe(0);
  });

  it('a second box around somebody, or a part of them, is nobody new', () => {
    const follower = new CrowdFollower(1000);
    const people = [at(500, LOOKS[0]!), at(800, LOOKS[1]!)];
    for (let i = 0; i <= 6; i += 1) follower.look(i * 0.2, people);
    expect(follower.mine).toEqual(people[0]!.box);
    for (let i = 7; i < 12; i += 1) follower.look(i * 0.2, [...people, { box: { ...box(505), width: 60, height: 90 }, look: LOOKS[0]! }]);
    expect(follower.look(2.4, people)).toBe(0);
  });

  it('is not taken for another while out of sight; gone for long, another one is followed and that is counted', () => {
    const follower = new CrowdFollower(1000);
    for (let i = 0; i <= 6; i += 1) follower.look(i * 0.2, [at(500, LOOKS[0]!), at(700, LOOKS[1]!)]);
    expect(follower.look(1.4, [at(520, LOOKS[1]!)])).toBe(-1);
    expect(follower.look(2, [at(700, LOOKS[1]!), at(560, LOOKS[0]!)])).toBe(1);
    let index = 0;
    for (let sec = 2.2; sec < 9; sec += 0.2) index = follower.look(sec, [at(700, LOOKS[1]!)]);
    expect(index).toBe(0);
    expect(follower.changes).toBe(1);
  });

  it('after a camera cut is known by the clothes, wherever they stand', () => {
    const follower = new CrowdFollower(1000);
    for (let i = 0; i <= 6; i += 1) follower.look(i * 0.2, [at(500, LOOKS[0]!), at(700, LOOKS[1]!)]);
    follower.cut();
    expect(follower.look(1.4, [at(480, LOOKS[1]!, 350), at(900, LOOKS[0]!, 350)])).toBe(1);
    follower.cut();
    let index = -1;
    for (let sec = 1.6; sec < 8; sec += 0.2) index = follower.look(sec, [at(480, LOOKS[1]!)]);
    expect(index).toBe(0);
  });

  it('a light of another colour changes everybody at once: they are still known by their places, and by the new colours from then on', () => {
    const follower = new CrowdFollower(1000);
    for (let i = 0; i <= 6; i += 1) follower.look(i * 0.2, [at(500, LOOKS[0]!), at(700, LOOKS[1]!)]);
    const lit = [dressed(BLUE, BLUE), dressed(RED, RED)];
    expect(follower.look(1.4, [at(705, lit[1]!), at(505, lit[0]!)])).toBe(1);
    follower.look(1.6, [at(600, lit[1]!), at(605, lit[0]!)]);
    expect(follower.look(1.8, [at(500, lit[1]!), at(700, lit[0]!)])).toBe(1);
    // One alone who looks otherwise at that place is somebody else.
    expect(follower.look(2, [at(500, lit[1]!), at(700, dressed(WHITE, BLACK))])).toBe(-1);
    expect(follower.changes).toBe(0);
  });

  it('another reading of the video takes the same one', () => {
    const first = new CrowdFollower(1000);
    for (let i = 0; i <= 6; i += 1) first.look(i * 0.2, [at(500, LOOKS[0]!), at(700, LOOKS[1]!)]);
    const second = new CrowdFollower(1000, first.who);
    let index = -1;
    for (let i = 0; i <= 6; i += 1) index = second.look(i * 0.2, [at(500, LOOKS[1]!), at(700, LOOKS[0]!)]);
    expect(index).toBe(1);
  });

  it('the tiles cover the picture; one cut by the edge of a tile gives way to the whole one', () => {
    const tiles = tilesFor(1280, 720);
    for (let x = 100; x < 1280; x += 100) expect(tiles.some((tile) => tile.x <= x - 40 && tile.x + tile.side >= Math.min(1280, x + 40))).toBe(true);
    for (const tile of tiles) expect(tile.x >= 0 && tile.y >= 0 && tile.x + tile.side <= 1280.01 && tile.y + tile.side <= 720.01).toBe(true);
    const tile = { x: 200, y: 100, side: 400 };
    expect(cutByTile({ ...box(240) }, tile, 1280, 720)).toBe(true);
    expect(cutByTile({ ...box(400) }, tile, 1280, 720)).toBe(false);
    const whole = box(400);
    expect(mergeBoxes([{ box: { ...whole, width: 30, score: 0.95 }, cut: true }, { box: whole, cut: false }, { box: { ...whole, x: whole.x + 5, score: 0.5 }, cut: false }, { box: box(700), cut: false }])).toEqual([whole, box(700)]);
  });

  it('points read in a crop come back to the whole picture; somebody else in the crop is not taken', () => {
    const mine = box(400);
    const crop = cropFor(mine);
    const point = (x: number, y: number): Landmark => ({ x: (x - crop.x) / crop.side, y: (y - crop.y) / crop.side, z: 0.5, visibility: 1 });
    const person = (x: number, tall = 200) => {
      const points = Array.from({ length: 33 }, () => point(x, 400 - tall * 0.6));
      points[LM.nose] = point(x, 400 - tall * 0.95);
      points[LM.ankleL] = point(x, 398);
      for (const i of [LM.shoulderL, LM.shoulderR]) points[i] = point(x, 400 - tall * 0.78);
      for (const i of [LM.hipL, LM.hipR]) points[i] = point(x, 400 - tall * 0.48);
      return fromCrop(points, crop, 1280, 720);
    };
    expect(person(400)[LM.nose]!.x * 1280).toBeCloseTo(400);
    expect(person(400)[LM.nose]!.z).toBeCloseTo((0.5 * crop.side) / 1280);
    expect(ofBox([person(480), person(405)], mine, 1280, 720)).toBe(1);
    expect(ofBox([person(480), person(400, 90)], mine, 1280, 720)).toBe(-1);
  });

  it('[F-M12-118] two dressed alike who meet: it is told that the one followed may be the other now; dressed otherwise, or apart, it is not (D-237)', () => {
    const run = (other: Look, far: boolean) => {
      const follower = new CrowdFollower(1000);
      for (let i = 0; i < 100; i += 1) {
        const sec = i * 0.2;
        const x = far ? 380 : 500 + Math.max(-200, Math.min(200, (sec - 10) * 60));
        follower.look(sec, [at(x, LOOKS[0]!), at(1000 - x, other)]);
      }
      return follower.doubts;
    };
    expect(run(LOOKS[0]!, false)).toBeGreaterThan(0);
    expect(run(LOOKS[0]!, true)).toBe(0);
    expect(run(LOOKS[1]!, false)).toBe(0);
    const cut = new CrowdFollower(1000);
    for (let i = 0; i <= 8; i += 1) cut.look(i * 0.2, [at(400, LOOKS[0]!), at(700, LOOKS[0]!)]);
    cut.cut();
    expect(cut.doubts).toBe(1);
  });

  it('[F-M12-118] a dance in which it may be two people never has the score for visitors; one nobody watched is scanned again', () => {
    const quality = { jitter: 1, switchesPerMin: 0, unclear: 0, dropped: 0, cutsPerMin: 0, reader: LEARNED_READER };
    expect(scoreOf(1, quality)?.score).toBe(100);
    expect(scoreOf(1, { ...quality, crowd: 2, mixed: 0 })?.score).toBe(100);
    expect(scoreOf(1, { ...quality, crowd: 2, mixed: 1 })?.score).toBe(PUBLISH_SCORE - 1);
    expect(scoreOf(1, { ...quality, crowd: 2 })?.score).toBe(PUBLISH_SCORE - 1);
    expect([learnedOutdated(quality), learnedOutdated({ ...quality, crowd: 2 }), learnedOutdated({ ...quality, crowd: 2, mixed: 1 })]).toEqual([false, true, false]);
    // D-239: one person all through (izna, 30 December): what else was found was nobody.
    const checks = (one: number) => ({ one }) as unknown as ScanChecks;
    expect([scoreOf(1, { ...quality, crowd: 1, mixed: 2, checks: checks(1) })?.score, scoreOf(1, { ...quality, crowd: 1, mixed: 2, checks: checks(0.5) })?.score]).toEqual([100, PUBLISH_SCORE - 1]);
    expect(readLearnedQuality({ ...quality, crowd: 2, mixed: 0 })).toMatchObject({ crowd: 2, mixed: 0 });
  });
});

describe('[F-M12-107] who dances in the picture (D-240)', () => {
  const { width, height } = MOVES_PICTURE;
  const box = (x: number, y: number, w: number, h: number): PersonBox => ({ x, y, width: w, height: h, score: 0.9 });
  /** Two pictures of a room; within `moving` every third point changed. */
  const pair = (...moving: PersonBox[]) => {
    const before = new Uint8Array(width * height).fill(90);
    const now = before.map((value, i) => (i % 3 === 0 && moving.some((one) => i % width >= one.x && i % width < one.x + one.width && Math.floor(i / width) >= one.y && Math.floor(i / width) < one.y + one.height) ? value + 60 : value + (i % 5)));
    return [now, before] as const;
  };
  const count = (boxes: PersonBox[], moving: PersonBox[]) => dancingIn(boxes, ...pair(...moving), width, height);
  const dancer = box(140, 40, 40, 120);
  it('a doll as large as the dancer stands still, somebody beside moves', () => {
    const other = box(30, 50, 40, 110);
    expect([count([dancer, other], [dancer]), count([dancer, other], [dancer, other]), count([dancer], []), count([], [dancer])]).toEqual([1, 2, 0, 0]);
  });
  it('a small reflection far behind and an arm of the dancer are nobody', () => {
    const reflection = box(60, 60, 20, 50);
    const arm = box(145, 60, 20, 40);
    expect(count([dancer, reflection, arm], [dancer, reflection])).toBe(1);
  });
});
