import { describe, expect, it } from 'vitest';
import { STANCE, solvePose } from './rig';
import { landmarksFromRig, type Landmark } from './scoring';
import { LEARNED_FPS, type LearnedDance, type LearnedQuality } from './learned';
import { PROBE_LIMITS, PUBLISH_SCORE, SEEN_STRETCH_SEC, dancerHeight, learnedScore, probeVerdict, scoreOf, seenStretches, severalSeen, weakStretches, type ProbeSample } from './quality';

/** One dancer standing, `scale` of the picture's height tall (landmarksFromRig: scale × body height). */
const dancer = (scale = 0.6): Landmark[] => landmarksFromRig(solvePose(STANCE), { aspect: 16 / 9, scale, floorY: 0.9 });
const samples = (count: number, make: (i: number) => Partial<ProbeSample>): ProbeSample[] =>
  Array.from({ length: count }, (_, i) => ({ people: 1, landmarks: dancer(), cut: false, ...make(i) }));

describe('D-115 probe: one person, the whole body, a good size, no cuts [F-M12-29]', () => {
  it('passes a video of one person dancing in full view', () => {
    const result = probeVerdict(samples(36, () => ({})));
    expect(result).toMatchObject({ ok: true, reason: null, pictures: 36, solo: 1, body: 1, wrists: 1, sized: 1, cuts: 0 });
  });

  it('measures the dancer from the head to the feet', () => {
    const height = dancerHeight(dancer(0.6))!;
    expect(height).toBeGreaterThan(0.5);
    expect(height).toBeLessThan(0.65);
  });

  it('a group, a hidden body, a dancer too small or too large, a camera cut or nobody fails, with the reason', () => {
    expect(probeVerdict(samples(36, (i) => ({ people: i % 2 === 0 ? 3 : 1 }))).reason).toBe('not_solo');
    const noFeet = dancer().map((p, i) => (i === 27 || i === 28 ? { ...p, visibility: 0.1 } : p));
    expect(probeVerdict(samples(36, (i) => (i % 5 === 0 ? { landmarks: noFeet } : {}))).reason).toBe('body_hidden');
    expect(probeVerdict(samples(36, () => ({ landmarks: dancer(0.2) }))).reason).toBe('dancer_size');
    expect(probeVerdict(samples(36, () => ({ landmarks: dancer(0.95) }))).reason).toBe('dancer_size');
    // D-179: the feet below the edge of the picture.
    const cropped = dancer().map((p) => ({ ...p, y: p.y + 0.15 }));
    expect(probeVerdict(samples(36, () => ({ landmarks: cropped }))).reason).toBe('body_hidden');
    expect(probeVerdict(samples(36, (i) => ({ cut: i === 20 }))).reason).toBe('camera_cuts');
    expect(probeVerdict(samples(36, () => ({ people: 0, landmarks: null }))).reason).toBe('no_dancer');
    expect(probeVerdict([]).reason).toBe('no_dancer');
  });

  it('[F-M12-29] D-134: pictures with nobody in them (a title card) do not make a solo video "not one person"', () => {
    // The first stretch of six pictures is the title card: nobody is seen there.
    const intro = probeVerdict(samples(36, (i) => (i < 6 ? { people: 0, landmarks: null } : {})));
    expect(intro.reason).not.toBe('not_solo');
    expect(intro.solo).toBe(1);
    // D-179: nor is the body called hidden because of one such stretch; with most of the video empty it is.
    expect(intro).toMatchObject({ ok: true, reason: null, body: 1 });
    expect(probeVerdict(samples(36, (i) => (i < 18 ? { people: 0, landmarks: null } : {}))).reason).toBe('body_hidden');
    // Two people in the picture still are.
    expect(probeVerdict(samples(36, (i) => (i < 14 ? { people: 2 } : {}))).reason).toBe('not_solo');
  });

  it('[F-M12-76] a second person in one stretch only (a doubled picture, a scene before the dance) does not make it a group; in two it does (D-187)', () => {
    const at = (i: number) => ({ stretch: Math.floor(i / 6) });
    expect(probeVerdict(samples(36, (i) => ({ ...at(i), people: i < 6 ? 2 : 1 }))).reason).toBeNull();
    expect(probeVerdict(samples(36, (i) => ({ ...at(i), people: i < 14 ? 2 : 1 }))).reason).toBe('not_solo');
    // While it still looks: a first stretch of several and a second of one do not stop it.
    expect(severalSeen(samples(10, (i) => ({ ...at(i), people: i < 6 ? 3 : 1 })), 36)).toBe(false);
    expect(severalSeen(samples(14, (i) => ({ ...at(i), people: 3 })), 36)).toBe(true);
  });

  it('allows a few pictures off: the limits are shares', () => {
    expect(PROBE_LIMITS.solo).toBeLessThan(1);
    // 3 of 36 pictures show another person: still solo (D-240: up to a third).
    expect(probeVerdict(samples(36, (i) => ({ people: i < 3 ? 2 : 1 }))).ok).toBe(true);
  });
});

describe('D-115 scan score 0–100, published from 95 [F-M12-29]', () => {
  const clean: LearnedQuality = { jitter: 3, switchesPerMin: 0, unclear: 0.05, dropped: 0.02, cutsPerMin: 0 };
  const dance = (seen: number, quality?: LearnedQuality): LearnedDance => ({
    version: 1,
    fps: LEARNED_FPS,
    startSec: 0,
    sourceVideoId: 'SCOREdance1',
    frames: Array.from({ length: 100 }, (_, i) => (i < seen ? STANCE : null)),
    ...(quality ? { quality } : {}),
  });

  it('a clean scan of a dancer seen all the time scores 100; the parts add up to it', () => {
    const result = learnedScore(dance(100, clean))!;
    expect(result.score).toBe(100);
    expect(result.parts).toEqual({ coverage: 40, fit: 25, steady: 20, stable: 15 });
  });

  it('each part costs points: a little is still published, more is not', () => {
    expect(scoreOf(0.98, { ...clean, jitter: 4 })!.score).toBeGreaterThanOrEqual(PUBLISH_SCORE);
    expect(scoreOf(0.9, clean)!.score).toBeLessThan(PUBLISH_SCORE);
    expect(scoreOf(1, { ...clean, jitter: 10 })!.score).toBeLessThan(PUBLISH_SCORE);
    expect(scoreOf(1, { ...clean, jitter: 4, cutsPerMin: 3, switchesPerMin: 6 })!.score).toBeLessThan(PUBLISH_SCORE);
    expect(scoreOf(1, { ...clean, unclear: 0.4, dropped: 0.2 })!.score).toBe(75);
  });

  it('at the limits automatic learning used before (D-105) every part is empty', () => {
    expect(scoreOf(0.8, { jitter: 12, switchesPerMin: 6, unclear: 0.4, dropped: 0.2, cutsPerMin: 3 })!.score).toBe(0);
  });

  it('a scan made before quality was measured has no score', () => {
    expect(learnedScore(dance(100))).toBeNull();
    // Nor one from before every figure was measured (a missing figure would count as perfect).
    expect(scoreOf(1, { jitter: 3, switchesPerMin: 0, unclear: 0.05 })).toBeNull();
    expect(scoreOf(1, { ...clean, jitter: Number.NaN })).toBeNull();
  });
});

describe('D-122 where the dancer was seen, stretch by stretch [F-M12-37]', () => {
  // 30 s at 10 frames a second from 4 s: nobody seen from 14 s to 19 s and half of 19–24 s.
  const frames = Array.from({ length: 300 }, (_, index) => (index >= 100 && index < 150) || (index >= 150 && index < 200 && index % 2 === 0) ? null : STANCE);
  const dance = { fps: 10, startSec: 4, frames } as unknown as LearnedDance;

  it('splits the video in stretches of five seconds with the share seen', () => {
    const stretches = seenStretches(dance);
    expect(SEEN_STRETCH_SEC).toBe(5);
    expect(stretches).toHaveLength(6);
    expect(stretches[0]).toEqual({ fromSec: 4, toSec: 9, seen: 1 });
    expect(stretches[2]).toEqual({ fromSec: 14, toSec: 19, seen: 0 });
    expect(stretches[3]).toEqual({ fromSec: 19, toSec: 24, seen: 0.5 });
    expect(stretches[5]).toEqual({ fromSec: 29, toSec: 34, seen: 1 });
  });

  it('joins the weak stretches that touch; a shorter last stretch is kept', () => {
    expect(weakStretches(seenStretches(dance))).toEqual([{ fromSec: 14, toSec: 24 }]);
    const short = seenStretches({ ...dance, frames: frames.slice(0, 120) });
    expect(short.at(-1)).toEqual({ fromSec: 14, toSec: 16, seen: 0 });
    expect(weakStretches(seenStretches({ ...dance, frames: frames.slice(0, 100) }))).toEqual([]);
  });
});
