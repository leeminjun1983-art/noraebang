import { describe, expect, it } from 'vitest';
import { ChecksCollector, checkLevels, clearPerson, facing, fromBehind, limbsCovered, mostlyBack, pictureStats, readScanChecks, wholeBodySeen, type CheckSample } from './checks';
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
    // D-179: which way the body faces is shown without a verdict.
    expect(checkLevels(checks)).toMatchObject({ angle: 'info' });
    expect(Object.values(checkLevels(checks)).every((level) => level === 'ok' || level === 'info')).toBe(true);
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

  it('a dancer seen from behind is not counted as facing the camera, and is bad when it is most of the video (D-190) [F-M12-79]', () => {
    expect(fromBehind(dancer(), 16 / 9)).toBe(false);
    expect(fromBehind(dancer(0.6, 180), 16 / 9)).toBe(true);
    expect(fromBehind(dancer(0.6, 90), 16 / 9)).toBe(false);
    const seen = (behind: number) => {
      const sheet = new ChecksCollector();
      for (let i = 0; i < 10; i += 1) sheet.add(sample({ dancer: dancer(0.6, i < behind ? 180 : 0) }));
      return sheet.result();
    };
    expect(seen(7)).toMatchObject({ back: 0.7, front: 0.3 });
    expect(checkLevels(seen(7)).angle).toBe('bad');
    expect(checkLevels(seen(3)).angle).toBe('info');
    expect(readScanChecks(JSON.parse(JSON.stringify(seen(7))))).toEqual(seen(7));
    // Looked at before: not told, and no verdict.
    const { back: _back, ...old } = seen(7);
    expect(readScanChecks(old)).toEqual(old);
    expect(mostlyBack(old)).toBe(false);
  });

  it('the black bars of an upright video count for nothing: light, contrast and sharpness are those of the video (D-179)', () => {
    const full = picture(64, 36, 128, 4);
    const upright = full.map((value, i) => (i % 4 !== 3 && (((i >> 2) % 64) < 20 || ((i >> 2) % 64) >= 44) ? 0 : value));
    const alone = pictureStats(full, 64)!;
    const barred = pictureStats(upright, 64)!;
    expect(barred.bars).toEqual({ x: 20 / 64, y: 0 });
    expect(alone.bars).toEqual({ x: 0, y: 0 });
    expect(Math.abs(barred.light - alone.light)).toBeLessThan(3);
    expect(Math.abs(barred.contrast - alone.contrast)).toBeLessThan(3);
    expect(Math.abs(barred.sharp - alone.sharp)).toBeLessThan(alone.sharp * 0.2);
  });

  it('a hand and a foot hidden in a move are dancing; feet outside the picture, or in the bars, are a body cut off (D-179)', () => {
    const moving = dancer().map((p, i) => ([15, 25, 27, 29, 31].includes(i) ? { ...p, visibility: 0.2 } : p));
    expect(wholeBodySeen(moving)).toBe(true);
    const cropped = dancer().map((p) => ({ ...p, y: p.y + 0.15 }));
    expect(wholeBodySeen(cropped)).toBe(false);
    expect(wholeBodySeen(dancer(), { x: 0, y: 0.2 })).toBe(false);
    expect(wholeBodySeen(dancer(), { x: 0.3, y: 0 })).toBe(true);
  });

  it('one person with a title or an end card is one person; somebody else seen now and then is not (D-179)', () => {
    const sheetOf = (people: (i: number) => number) => {
      const sheet = new ChecksCollector();
      for (let i = 0; i < 36; i += 1) sheet.add(sample({ people: people(i), dancer: people(i) ? dancer() : null }));
      return checkLevels(sheet.result()).people;
    };
    expect(sheetOf((i) => (i < 6 ? 0 : 1))).toBe('ok');
    expect(sheetOf((i) => (i < 18 ? 0 : 1))).toBe('warn');
    expect(sheetOf((i) => (i < 6 ? 0 : i < 8 ? 2 : 1))).toBe('warn');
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
