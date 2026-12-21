import { describe, expect, it } from 'vitest';
import {
  CAPTURE_SLOTS_PER_SECOND,
  EXAM_PER_SECOND,
  SongExam,
  TIER_RATE,
  captureDecision,
  captureSlot,
  captureStride,
  examIndexOf,
  landmarksFromRig,
  lowerTier,
  phoneTier,
  practiceTimeline,
  solvePose,
  timelinePose,
  trialTime,
  type PhoneTier,
  type Pose,
} from './index';

const timeline = practiceTimeline('hard');
const coach = (beat: number): Pose => timelinePose(timeline, beat);
const BPS = 2; // cues (beats) per second of the song

/**
 * A phone dancing along for `seconds` of the song: its clock ticks 30 times a second, pictures
 * are taken as `captureDecision` says and read one after the other, each taking `readMs`.
 */
function phone(options: { tier: PhoneTier; readMs: number; seconds: number; dancer: (beat: number) => Pose; speed?: number; busyEvery?: number }) {
  const exam = new SongExam({ poseAt: coach });
  const speed = options.speed ?? 1;
  let previous: number | null = null;
  let freeAt = 0;
  let waiting = 0;
  let longestWait = 0;
  let taken = 0;
  const examMoments: number[] = [];
  for (let tick = 0; tick < options.seconds * 30 * (1 / speed); tick += 1) {
    const now = (tick * 1000) / 30;
    // A phone that hangs for a moment now and then misses ticks.
    if (options.busyEvery && tick % options.busyEvery > options.busyEvery - 6) continue;
    const cue = 16 + (now / 1000) * BPS * speed;
    const slot = captureSlot(cue, BPS);
    const decision = captureDecision(previous, slot, captureStride(options.tier, speed));
    previous = slot;
    if (!decision.take) continue;
    taken += 1;
    // Read in turn: this picture is read once the ones before it are done.
    freeAt = Math.max(freeAt, now) + options.readMs;
    waiting = freeAt - now;
    longestWait = Math.max(longestWait, waiting);
    if (decision.exam) {
      examMoments.push(examIndexOf(slot));
      exam.add(examIndexOf(slot), { beat: cue, beatsPerSecond: BPS * speed, landmarks: landmarksFromRig(solvePose(options.dancer(cue))) });
    }
  }
  return { result: exam.result(), examMoments, taken, longestWait, behindAtEnd: waiting };
}

describe('the same test for every phone [F-M12-45]', () => {
  it('sorts phones into three by the time one picture takes', () => {
    expect(phoneTier(20)).toBe('fast');
    expect(phoneTier(60)).toBe('fast');
    expect(phoneTier(61)).toBe('medium');
    expect(phoneTier(150)).toBe('medium');
    expect(phoneTier(151)).toBe('slow');
    expect(phoneTier(Number.POSITIVE_INFINITY)).toBe('slow');
    expect(TIER_RATE).toEqual({ fast: 8, medium: 4, slow: 2 });
    // The first trial reading includes starting up and is left out; the middle one counts.
    expect(trialTime([900, 40, 55, 45])).toBe(45);
    expect(trialTime([70])).toBe(70);
    expect(trialTime([])).toBe(Number.POSITIVE_INFINITY);
    expect(lowerTier('fast')).toBe('medium');
    expect(lowerTier('medium')).toBe('slow');
    expect(lowerTier('slow')).toBe('slow');
  });

  it('gives every tier work it can keep up with: under one second of reading per second', () => {
    expect(TIER_RATE.fast * 60).toBeLessThan(1000);
    expect(TIER_RATE.medium * 150).toBeLessThan(1000);
    expect(TIER_RATE.slow * 300).toBeLessThan(1000);
    for (const [tier, readMs] of [['fast', 60], ['medium', 150], ['slow', 300]] as const) {
      const run = phone({ tier, readMs, seconds: 180, dancer: coach });
      // Three minutes of song: the last picture is read within half a second of the end.
      expect(run.behindAtEnd).toBeLessThanOrEqual(readMs);
      expect(run.longestWait).toBeLessThan(500);
    }
  });

  it('tests every phone on the same moments of the song: two per second, none left out', () => {
    const fast = phone({ tier: 'fast', readMs: 40, seconds: 30, dancer: coach });
    const medium = phone({ tier: 'medium', readMs: 120, seconds: 30, dancer: coach });
    const slow = phone({ tier: 'slow', readMs: 300, seconds: 30, dancer: coach });
    expect(EXAM_PER_SECOND).toBe(2);
    expect(fast.examMoments).toHaveLength(60);
    expect(medium.examMoments).toEqual(fast.examMoments);
    expect(slow.examMoments).toEqual(fast.examMoments);
    expect(new Set(fast.examMoments).size).toBe(60);
    // The faster phone took more pictures — for the live hints only.
    expect(fast.taken).toBe(30 * CAPTURE_SLOTS_PER_SECOND);
    expect(medium.taken).toBe(30 * 4);
    expect(slow.taken).toBe(60);
    expect(slow.result.pictures).toBe(60);
    expect(fast.result.pictures).toBe(60);
  });

  it('gives the same dance the same score on a fast and on a slow phone', () => {
    // A dancer whose arms are off, more at some moments than at others.
    const dancer = (beat: number): Pose => ({ ...coach(beat), armRaiseL: coach(beat).armRaiseL + 25 * Math.sin(beat * 0.7), elbowR: coach(beat).elbowR + 20 * Math.cos(beat * 0.4) });
    const fast = phone({ tier: 'fast', readMs: 40, seconds: 60, dancer });
    const slow = phone({ tier: 'slow', readMs: 300, seconds: 60, dancer });
    expect(fast.result.score).not.toBeNull();
    expect(fast.result.score!).toBeLessThan(97);
    expect(slow.result.score).toBe(fast.result.score);
    expect(slow.result.armSimilarity).toBeCloseTo(fast.result.armSimilarity!, 9);
    // Copying the coach scores high on both.
    expect(phone({ tier: 'slow', readMs: 300, seconds: 20, dancer: coach }).result.score!).toBeGreaterThanOrEqual(97);
  });

  it('does not lose a test moment when the phone hangs while it passes', () => {
    const smooth = phone({ tier: 'slow', readMs: 100, seconds: 30, dancer: coach });
    const hanging = phone({ tier: 'slow', readMs: 100, seconds: 30, dancer: coach, busyEvery: 20 });
    expect(hanging.examMoments).toEqual(smooth.examMoments);
    // The late picture carries its true place in the song, so the score does not suffer.
    expect(hanging.result.score!).toBeGreaterThanOrEqual(97);
    // Decisions one by one: the same moment twice, a missed test moment, a jump of the song.
    expect(captureDecision(8, 8, 4)).toEqual({ take: false, exam: false });
    expect(captureDecision(7, 9, 4)).toEqual({ take: true, exam: true });
    expect(captureDecision(9, 10, 4)).toEqual({ take: false, exam: false });
    expect(captureDecision(9, 10, 2)).toEqual({ take: true, exam: false });
    expect(captureDecision(null, 9, 1)).toEqual({ take: true, exam: false });
    expect(captureDecision(400, 9, 4)).toEqual({ take: false, exam: false });
    expect(captureDecision(400, 12, 4)).toEqual({ take: true, exam: true });
  });

  it('reads fewer in-between pictures when the song plays faster, more when slower — the test moments stay', () => {
    expect(captureStride('fast', 1)).toBe(1);
    expect(captureStride('fast', 1.5)).toBe(2);
    expect(captureStride('medium', 1)).toBe(2);
    expect(captureStride('medium', 0.5)).toBe(1);
    expect(captureStride('slow', 1)).toBe(4);
    expect(captureStride('slow', 0.5)).toBe(2);
    expect(captureStride('slow', 2)).toBe(4);
    const half = phone({ tier: 'slow', readMs: 300, seconds: 20, dancer: coach, speed: 0.5 });
    expect(half.examMoments).toHaveLength(40);
    expect(half.result.score!).toBeGreaterThanOrEqual(97);
    // Cues that are seconds (learned dances) and cues that are beats land on the same grid of the song.
    expect(captureSlot(10, 1)).toBe(80);
    expect(captureSlot(20, 2)).toBe(80);
    expect(examIndexOf(80)).toBe(20);
  });

  it('counts each moment once when a part is danced again, and starts over on reset', () => {
    const exam = new SongExam({ poseAt: coach });
    const still = landmarksFromRig(solvePose(coach(0)));
    for (let i = 0; i < 16; i += 1) exam.add(i, { beat: 16 + i, beatsPerSecond: BPS, landmarks: still });
    const poor = exam.result();
    for (let i = 0; i < 16; i += 1) exam.add(i, { beat: 16 + i, beatsPerSecond: BPS, landmarks: landmarksFromRig(solvePose(coach(16 + i))) });
    const good = exam.result();
    expect(good.pictures).toBe(16);
    expect(good.score!).toBeGreaterThan(poor.score!);
    exam.add(16, { beat: 32, beatsPerSecond: BPS, landmarks: null });
    expect(exam.result()).toMatchObject({ pictures: 17, seen: 16, score: good.score });
    exam.reset();
    expect(exam.result()).toEqual({ score: null, armSimilarity: null, direction: null, pictures: 0, seen: 0 });
  });
});
