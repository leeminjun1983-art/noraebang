import { describe, expect, it } from 'vitest';
import { ChecksCollector, checkLevels, clearPerson, facing, limbsCovered, pictureStats, readScanChecks, wholeBodySeen, type CheckSample } from './checks';
import { STANCE, solvePose } from './rig';
import { landmarksFromRig, type Landmark } from './scoring';

const dancer = (scale = 0.6, turn = 0): Landmark[] => landmarksFromRig(solvePose({ ...STANCE, turn }), { aspect: 16 / 9, scale, floorY: 0.9 }).map((p, i) => (i >= 29 && i <= 32 ? { ...p, visibility: Math.max(p.visibility, 0.9) } : p));

/** A picture of `width` × `height` with stripes `period` pixels wide (sharp edges), or flat grey. */
const picture = (width: number, height: number, level: number, period: number): Uint8ClampedArray => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = period > 0 && Math.floor(x / period) % 2 ? Math.min(255, level + 60) : Math.max(0, level - 60);
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
  }
  return data;
};

const sample = (extra: Partial<CheckSample> = {}): CheckSample => ({
  people: 1,
  dancer: dancer(),
  aspect: 16 / 9,
  picture: pictureStats(picture(64, 36, 128, 4), 64),
  pixelsW: 960,
  pixelsH: 540,
  ...extra,
});

describe('D-135 check sheet [F-M12-45]', () => {
  it('a dancer facing the camera, whole body seen, is good on every item', () => {
    const points = dancer();
    expect(clearPerson(points)).toBe(true);
    expect(wholeBodySeen(points)).toBe(true);
    expect(facing(points, 16 / 9)).toBe('front');
    expect(limbsCovered(points)).toBe(false);
    const sheet = new ChecksCollector();
    for (let i = 0; i < 120; i += 1) {
      sheet.time(i / 2, false);
      sheet.add(sample());
    }
    const checks = sheet.result();
    expect(checks).toMatchObject({ pictures: 120, one: 1, many: 0, none: 0, body: 1, front: 1, covered: 0, cutsPerMin: 0, pixelsW: 960, pixelsH: 540, seconds: 60 });
    expect(checks.height).toBeGreaterThan(0.5);
    expect(Object.values(checkLevels(checks)).every((level) => level === 'ok')).toBe(true);
  });

  it('tells people, a turned dancer, hidden limbs, a dark or blurred picture and cuts apart', () => {
    expect(facing(dancer(0.6, 90), 16 / 9)).toBe('side');
    const hidden = dancer().map((p, i) => ([13, 14, 15, 16, 25, 26, 27, 28].includes(i) ? { ...p, visibility: 0.1 } : p));
    expect(limbsCovered(hidden)).toBe(true);
    const sharp = pictureStats(picture(64, 36, 128, 4), 64)!;
    const flat = pictureStats(picture(64, 36, 128, 0), 64)!;
    expect(sharp.sharp).toBeGreaterThan(flat.sharp);
    const dark = pictureStats(picture(64, 36, 5, 4), 64)!;
    expect(dark.light).toBeLessThan(35);

    const sheet = new ChecksCollector();
    for (let i = 0; i < 60; i += 1) {
      // Every other picture shows two people; a cut every 30 s.
      sheet.time(i, i % 30 === 5);
      sheet.add(sample({ people: i % 2 ? 2 : 1, dancer: hidden, picture: dark }));
    }
    const levels = checkLevels(sheet.result());
    expect(levels).toMatchObject({ people: 'bad', clothes: 'bad', light: 'bad', cuts: 'warn' });
  });

  it('nobody seen: the dancer items are unknown', () => {
    const sheet = new ChecksCollector();
    for (let i = 0; i < 10; i += 1) sheet.add(sample({ people: 0, dancer: null }));
    expect(checkLevels(sheet.result())).toMatchObject({ people: 'warn', body: 'unknown', size: 'unknown', angle: 'unknown', clothes: 'unknown' });
  });

  it('counts cuts per minute of what was watched, jumps between stretches left out', () => {
    const sheet = new ChecksCollector();
    // Two stretches of 2 s, 100 s apart, one cut.
    for (const start of [10, 110]) for (let t = 0; t <= 2; t += 0.5) sheet.time(start + t, start === 110 && t === 1);
    const checks = sheet.result();
    expect(checks.seconds).toBe(4);
    expect(checks.cutsPerMin).toBe(15);
  });

  it('is stored and read back; what is not well formed is dropped', () => {
    const sheet = new ChecksCollector();
    sheet.add(sample());
    const checks = sheet.result();
    expect(readScanChecks(JSON.parse(JSON.stringify(checks)))).toEqual(checks);
    expect(readScanChecks({ ...checks, one: 'x' })).toBeUndefined();
    expect(readScanChecks(null)).toBeUndefined();
  });
});
