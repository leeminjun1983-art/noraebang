import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEMPO,
  PlaybackClock,
  TAPS_NEEDED,
  addTap,
  beatAt,
  changeBpm,
  choreographyTimeline,
  clampBpm,
  coverageOf,
  coveredShare,
  emptyProgress,
  locate,
  markBeat,
  nudgeTempo,
  parseChoreography,
  practiceTimeline,
  repeatSeek,
  resolveSupport,
  sanitizeTempo,
  secondsAt,
  sectionRange,
  summarizeProgress,
  tempoFromTaps,
  timelinePose,
  STANCE,
  type Choreography,
  type Tap,
} from './index';

const bar = (move: string, count: number) => Array.from({ length: count }, () => move);

/** 120 BPM, 60 s → 120 beats (minus the lead-in). */
function document(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    bpm: 120,
    firstBeatSec: 2,
    durationSec: 62,
    sections: [
      { name: 'Verse', startBeat: 0, moves: { easy: bar('sway-clap', 4), medium: bar('step-touch', 4), hard: ['step-touch', 'step-turn', 'twist', 'body-wave'] } },
      { name: 'Chorus', startBeat: 32, moves: { easy: bar('side-point', 2), medium: ['diagonal-point', 'diagonal-point@m'], hard: ['my-move', 'spin-point@m'] } },
    ],
    customMoves: [{ id: 'my-move', beats: 4, level: 3, keyframes: [{ at: 0, pose: { armRaiseL: 150, legLiftR: 40 } }, { at: 2.5, ease: 'snap', pose: { turn: 90 } }] }],
    ...overrides,
  };
}

describe('choreography document', () => {
  it('accepts a valid document', () => {
    const result = parseChoreography(document());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sections.map((s) => s.name)).toEqual(['Verse', 'Chorus']);
    expect(result.value.customMoves[0]).toMatchObject({ id: 'my-move', beats: 4, level: 3, family: 'custom', netTurn: 0 });
    // 24 of 120 beats
    expect(coveredShare(result.value)).toBeCloseTo(24 / 120, 6);
    expect(coverageOf(result.value)).toBe('partial');
  });

  it('lists every problem with its place', () => {
    const result = parseChoreography(document({
      bpm: 500,
      durationSec: 3,
      sections: [
        { name: '', startBeat: 0, moves: { easy: ['sway-clap'], medium: ['nope'], hard: ['twist'] } },
        { name: 'B', startBeat: 2.5, moves: { easy: ['sway-clap'], medium: ['twist', 'twist'], hard: ['twist'] } },
        { name: 'C', startBeat: 1, moves: { easy: ['sway-clap'], medium: ['twist'], hard: [] } },
      ],
      customMoves: [
        { id: 'twist', beats: 4, keyframes: [{ at: 0, pose: {} }] },
        { id: 'Bad Id', beats: 99, keyframes: [{ at: 0, pose: { elbowL: 999, wing: 3 } }, { at: 0, pose: {} }] },
      ],
    }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const paths = result.issues.map((issue) => issue.path);
    expect(paths).toEqual(expect.arrayContaining([
      'bpm', 'durationSec', 'customMoves.0.id', 'customMoves.1.id', 'customMoves.1.beats', 'customMoves.1.keyframes.0.pose.elbowL', 'customMoves.1.keyframes.0.pose.wing', 'customMoves.1.keyframes.1.at',
      'sections.0.name', 'sections.0.moves.medium.0', 'sections.1.startBeat', 'sections.1.moves', 'sections.2.moves.hard',
    ]));
    for (const issue of result.issues) expect(issue.message.length).toBeGreaterThan(3);
  });

  it('rejects overlapping parts and things that are not documents', () => {
    const overlapping = parseChoreography(document({ sections: [
      { name: 'A', startBeat: 0, moves: { easy: bar('sway-clap', 2), medium: bar('twist', 2), hard: bar('twist', 2) } },
      { name: 'B', startBeat: 4, moves: { easy: bar('sway-clap', 1), medium: bar('twist', 1), hard: bar('twist', 1) } },
    ] }));
    expect(overlapping.ok).toBe(false);
    if (!overlapping.ok) expect(overlapping.issues[0]!.path).toBe('sections.1.startBeat');
    for (const raw of [null, 'x', 5, [], { bpm: 100 }]) expect(parseChoreography(raw).ok).toBe(false);
  });

  it('counts as full from 90 % of the song on', () => {
    const result = parseChoreography(document({ firstBeatSec: 0, durationSec: 34, sections: [{ name: 'All', startBeat: 0, moves: { easy: bar('sway-clap', 16), medium: bar('twist', 16), hard: bar('twist', 16) } }] }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(coveredShare(result.value)).toBeCloseTo(64 / 68, 6);
      expect(coverageOf(result.value)).toBe('full');
    }
  });

  it('becomes a timeline with waiting in the gaps', () => {
    const result = parseChoreography(document());
    if (!result.ok) throw new Error('invalid');
    const choreography: Choreography = result.value;
    const hard = choreographyTimeline(choreography, 'hard');
    expect(hard.loop).toBe(false);
    expect(hard.beats).toBe(120);
    expect(hard.sections.map((s) => [s.kind, s.startBeat, s.beats])).toEqual([['choreography', 0, 16], ['gap', 16, 16], ['choreography', 32, 8], ['gap', 40, 80]]);
    expect(locate(hard, 20).move.id).toBe('idle');
    const custom = locate(hard, 33).move;
    expect(custom).toMatchObject({ id: 'my-move', custom: true, level: 3 });
    expect(timelinePose(hard, 32).armRaiseL).toBeCloseTo(150, 0);
    // held after the last beat, not looping
    expect(locate(hard, 500).section.kind).toBe('gap');
    expect(timelinePose(hard, 100).armRaiseL).toBeCloseTo(STANCE.armRaiseL, 0);
    // difficulty changes the moves, not the parts
    const easy = choreographyTimeline(choreography, 'easy');
    expect(easy.sections.map((s) => s.startBeat)).toEqual(hard.sections.map((s) => s.startBeat));
    expect(easy.complexity.score).toBeLessThan(hard.complexity.score);
  });
});

describe('tempo', () => {
  it('converts between seconds and beats', () => {
    const tempo = { bpm: 120, firstBeatSec: 2 };
    expect(beatAt(2, tempo)).toBe(0);
    expect(beatAt(4, tempo)).toBe(4);
    expect(beatAt(1, tempo)).toBe(-2);
    expect(secondsAt(8, tempo)).toBe(6);
    expect(clampBpm(10)).toBe(40);
    expect(clampBpm(999)).toBe(240);
    expect(sanitizeTempo({ bpm: 'x', firstBeatSec: -1 })).toEqual(DEFAULT_TEMPO);
    expect(sanitizeTempo({ bpm: 96, firstBeatSec: 1.5 })).toEqual({ bpm: 96, firstBeatSec: 1.5 });
    expect(sanitizeTempo(null)).toEqual(DEFAULT_TEMPO);
  });

  it('changes the tempo without making the dance jump, and nudges the beat', () => {
    const tempo = { bpm: 100, firstBeatSec: 0 };
    const faster = changeBpm(tempo, 104, 30);
    expect(faster.bpm).toBe(104);
    expect(beatAt(30, faster)).toBeCloseTo(beatAt(30, tempo), 9);
    expect(changeBpm(tempo, 100, 30)).toBe(tempo);
    expect(changeBpm(tempo, 9999, 0).bpm).toBe(240);
    const later = nudgeTempo(tempo, 0.25);
    expect(beatAt(10, later)).toBeCloseTo(beatAt(10, tempo) - 0.25, 9);
  });

  const taps = (count: number, stepMs: number, positionStep: number, start = 1): Tap[] => {
    let list: Tap[] = [];
    for (let i = 0; i < count; i += 1) list = addTap(list, { atMs: 1000 + i * stepMs, positionSec: start + i * positionStep });
    return list;
  };

  it('[F-M12-09] finds the tempo from taps', () => {
    expect(tempoFromTaps(taps(TAPS_NEEDED - 1, 500, 0.5))).toBeNull();
    expect(tempoFromTaps(taps(6, 500, 0.5))).toEqual({ bpm: 120, firstBeatSec: 1 });
    // at half speed the taps are a second apart but the song is still 120
    expect(tempoFromTaps(taps(6, 1000, 0.5))).toEqual({ bpm: 120, firstBeatSec: 1 });
    // paused video: the clock alone
    expect(tempoFromTaps(taps(5, 600, 0, 7.3))!.bpm).toBe(100);
    // one sloppy tap does not spoil it
    const sloppy = taps(8, 500, 0.5);
    sloppy[4] = { atMs: sloppy[4]!.atMs + 90, positionSec: sloppy[4]!.positionSec + 0.09 };
    expect(tempoFromTaps(sloppy)!.bpm).toBe(120);
    // the first beat lies inside the first bar
    const late = tempoFromTaps(taps(6, 500, 0.5, 61.25))!;
    expect(late.firstBeatSec).toBeCloseTo(1.25, 3);
    expect(late.firstBeatSec).toBeLessThan(2);
  });

  it('starts a new count after a pause', () => {
    let list = taps(5, 500, 0.5);
    list = addTap(list, { atMs: 99_000, positionSec: 50 });
    expect(list).toHaveLength(1);
    expect(addTap(list, { atMs: 98_000, positionSec: 50 })).toHaveLength(1);
    expect(taps(30, 400, 0.4).length).toBeLessThanOrEqual(12);
  });

  it('carries the position of the video on between two readings', () => {
    const clock = new PlaybackClock();
    expect(clock.now(5)).toBe(0);
    clock.sync({ positionSec: 10, rate: 1, playing: true }, 1000);
    expect(clock.now(1500)).toBeCloseTo(10.5, 6);
    // a small difference is corrected gently
    clock.sync({ positionSec: 10.6, rate: 1, playing: true }, 1500);
    // (D-163: by running a little faster, never by a jump)
    expect(clock.now(1500)).toBeCloseTo(10.5, 6);
    expect(clock.now(1580)).toBeGreaterThan(10.58);
    expect(clock.now(1580)).toBeLessThan(10.59);
    // a seek at once
    clock.sync({ positionSec: 40, rate: 1, playing: true }, 1600);
    expect(clock.now(1600)).toBe(40);
    // slower playback
    clock.sync({ positionSec: 40, rate: 0.5, playing: true }, 2000);
    expect(clock.now(3000)).toBeCloseTo(40.5, 6);
    expect(clock.speed).toBe(0.5);
    // paused: stands still
    clock.sync({ positionSec: 41, rate: 0.5, playing: false }, 3000);
    expect(clock.now(9000)).toBe(41);
    expect(clock.isPlaying).toBe(false);
  });

  it('runs evenly when the player reports its position only four times a second (D-163)', () => {
    const clock = new PlaybackClock();
    let next = 0;
    let previous = 0;
    for (let ms = 0; ms < 20_000; ms += 1000 / 60) {
      if (ms >= next) {
        clock.sync({ positionSec: Math.floor(ms / 250) / 4, rate: 1, playing: true }, ms);
        next += 200;
      }
      const now = clock.now(ms);
      if (ms > 4000) {
        expect((now - previous) * 60).toBeGreaterThan(0.85);
        expect((now - previous) * 60).toBeLessThan(1.15);
        expect(Math.abs(now - ms / 1000)).toBeLessThan(0.2);
      }
      previous = now;
    }
  });
});

describe('practice', () => {
  it('[F-M12-08] names what a song supports', () => {
    expect(resolveSupport({ coverage: 'full', basicPractice: true })).toBe('full');
    expect(resolveSupport({ coverage: 'partial', basicPractice: false })).toBe('partial');
    expect(resolveSupport({ coverage: null, basicPractice: true })).toBe('basic');
    expect(resolveSupport({ coverage: null, basicPractice: false })).toBe('none');
    expect(resolveSupport({ coverage: 'full', basicPractice: true, blocked: true })).toBe('none');
  });

  it('[F-M12-03] finds the stretch of the video a part occupies', () => {
    const timeline = practiceTimeline('easy');
    const tempo = { bpm: 120, firstBeatSec: 1 };
    // part b = beats 16–32 = 9 s – 17 s
    expect(sectionRange(timeline, tempo, 1, 0)).toEqual({ sectionIndex: 1, startSec: 9, endSec: 17 });
    expect(sectionRange(timeline, tempo, 1, 12)).toEqual({ sectionIndex: 1, startSec: 9, endSec: 17 });
    // past it: the next round (64 beats = 32 s later)
    expect(sectionRange(timeline, tempo, 1, 20)).toEqual({ sectionIndex: 1, startSec: 41, endSec: 49 });
    expect(sectionRange(timeline, tempo, 7, 0)).toBeNull();
  });

  it('[F-M12-03] sends the video back to the start of a repeated part', () => {
    const range = { sectionIndex: 1, startSec: 9, endSec: 17 };
    expect(repeatSeek(range, 12, 200)).toBeNull();
    expect(repeatSeek(range, 8.5, 200)).toBeNull();
    expect(repeatSeek(range, 17.01, 200)).toBe(9);
    expect(repeatSeek(range, 3, 200)).toBe(9);
    expect(repeatSeek(range, 100, null)).toBe(9);
    // the video ends inside the part
    expect(repeatSeek(range, 14.8, 15)).toBe(9);
    expect(repeatSeek(range, 9.2, 9.5)).toBeNull();
  });

  it('[F-M12-07] keeps track of what was practised', () => {
    const timeline = practiceTimeline('hard');
    let progress = emptyProgress(timeline);
    expect(summarizeProgress(progress, timeline)).toMatchObject({ total: 4, completed: 0, overall: 0 });
    for (let beat = 0; beat < 16; beat += 0.25) progress = markBeat(progress, timeline, beat);
    for (let beat = 16; beat < 24; beat += 0.25) progress = markBeat(progress, timeline, beat);
    const same = markBeat(progress, timeline, 3.2);
    expect(same).toBe(progress);
    expect(markBeat(progress, timeline, -4)).toBe(progress);
    let summary = summarizeProgress(progress, timeline);
    expect(summary.sections).toEqual([1, 0.5, 0, 0]);
    expect(summary.completed).toBe(1);
    expect(summary.overall).toBeCloseTo(24 / 64, 9);
    // the second round counts for the same parts
    for (let beat = 64 + 24; beat < 64 + 31; beat += 0.5) progress = markBeat(progress, timeline, beat);
    summary = summarizeProgress(progress, timeline);
    expect(summary.sections[1]).toBeCloseTo(15 / 16, 9);
    expect(summary.completed).toBe(2);
  });

  it('does not count waiting in a gap as practice', () => {
    const result = parseChoreography(document());
    if (!result.ok) throw new Error('invalid');
    const timeline = choreographyTimeline(result.value, 'easy');
    let progress = emptyProgress(timeline);
    for (let beat = 0; beat < 120; beat += 0.5) progress = markBeat(progress, timeline, beat);
    const summary = summarizeProgress(progress, timeline);
    expect(summary.total).toBe(2);
    expect(summary.completed).toBe(2);
    expect(summary.sections).toEqual([1, 0, 1, 0]);
    expect(summary.overall).toBe(1);
  });
});
