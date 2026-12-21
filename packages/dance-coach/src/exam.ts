import { PoseScorer, practiceScore, type Landmark, type PoseSample, type PoseScorerOptions } from './scoring';

/**
 * D-135 — the same test for every phone.
 *
 * A slow phone reads fewer camera pictures per second than a fast one. If each phone were scored
 * on whatever it managed to read, the score would depend on the phone. So the song is cut into
 * fixed moments — two per second of the song, the same for everybody — and the score of a song
 * counts the pictures taken at those moments only. Each picture carries the place of the song at
 * the instant it was taken, so reading it a little later changes nothing.
 *
 * A faster phone also takes pictures in between (up to eight per second). Those feed the live
 * hints on screen and are no part of the score.
 */

/** The finest grid of moments, per second of the song at normal speed. */
export const CAPTURE_SLOTS_PER_SECOND = 8;
/** Every fourth moment is a test moment: two per second of the song. */
export const EXAM_EVERY_SLOTS = 4;
export const EXAM_PER_SECOND = CAPTURE_SLOTS_PER_SECOND / EXAM_EVERY_SLOTS;

export type PhoneTier = 'fast' | 'medium' | 'slow';
/** Pictures per second of real time a tier is asked to read. */
export const TIER_RATE: Readonly<Record<PhoneTier, number>> = { fast: 8, medium: 4, slow: 2 };
/** Time to read one picture, in ms: up to 60 is fast, up to 150 medium, above that slow. */
export const TIER_LIMIT_MS = { fast: 60, medium: 150 } as const;

/** Sort a phone by how long it takes to read one picture (the middle of a few trial readings). */
export function phoneTier(msPerPicture: number): PhoneTier {
  if (!(msPerPicture > TIER_LIMIT_MS.fast)) return 'fast';
  return msPerPicture <= TIER_LIMIT_MS.medium ? 'medium' : 'slow';
}

export function lowerTier(tier: PhoneTier): PhoneTier {
  return tier === 'fast' ? 'medium' : 'slow';
}

/** The middle value of the trial readings; the first one is left out when there are more (it includes starting up). */
export function trialTime(durationsMs: readonly number[]): number {
  const usable = (durationsMs.length > 1 ? durationsMs.slice(1) : durationsMs).filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  if (usable.length === 0) return Number.POSITIVE_INFINITY;
  return usable[Math.floor((usable.length - 1) / 2)]!;
}

/** The moment of the song a cue falls in. `cuesPerSongSecond`: cues in one second of the song at normal speed. */
export function captureSlot(cue: number, cuesPerSongSecond: number): number {
  return Math.floor((cue / cuesPerSongSecond) * CAPTURE_SLOTS_PER_SECOND + 1e-9);
}

export const examIndexOf = (slot: number): number => Math.floor(slot / EXAM_EVERY_SLOTS);

/**
 * Of the eight moments per song second, every how-manieth this phone reads: 1, 2 or 4. The
 * song may play slower or faster than normal (`speed`), and the phone's rate is per real second.
 */
export function captureStride(tier: PhoneTier, speed: number): 1 | 2 | 4 {
  const perSecond = CAPTURE_SLOTS_PER_SECOND * (speed > 0 ? speed : 1);
  for (const stride of [1, 2] as const) if (perSecond / stride <= TIER_RATE[tier] + 1e-6) return stride;
  return 4;
}

/**
 * What to do when the song arrives in `slot` and the last picture decision was made in
 * `previous` (null: the first one, or the song jumped). A test moment is never left out — also
 * when the phone was busy while it passed: the picture is taken now and carries its true place.
 */
export function captureDecision(previous: number | null, slot: number, stride: number): { take: boolean; exam: boolean } {
  if (previous === slot) return { take: false, exam: false };
  const jumped = previous === null || slot < previous || slot - previous > CAPTURE_SLOTS_PER_SECOND;
  const exam = slot % EXAM_EVERY_SLOTS === 0 || (!jumped && examIndexOf(slot) > examIndexOf(previous!));
  return { take: exam || slot % stride === 0, exam };
}

export interface ExamResult {
  /** 0 – 100 from the test pictures so far; null before a dancer was seen. */
  score: number | null;
  armSimilarity: number | null;
  direction: number | null;
  /** Test pictures read. */
  pictures: number;
  /** Test pictures in which the dancer was seen. */
  seen: number;
}

/** Test pictures are judged in stretches of four seconds of the song, each at the dancer's own timing there. */
export const EXAM_BLOCK = 4 * EXAM_PER_SECOND;

interface Block {
  samples: Map<number, PoseSample>;
  done: { arms: number; armCount: number; direction: number; directionCount: number; seen: number } | null;
}

/**
 * The score of a song: the test pictures of the whole song, each counted once (dancing a part
 * again replaces its pictures).
 */
export class SongExam {
  private readonly scorer: PoseScorer;
  private blocks = new Map<number, Block>();

  constructor(options: PoseScorerOptions) {
    this.scorer = new PoseScorer(options);
  }

  setAspect(aspect: number): void {
    this.scorer.setAspect(aspect);
  }

  reset(): void {
    this.blocks = new Map();
  }

  /** The picture of test moment `index` (see `examIndexOf`). */
  add(index: number, sample: { beat: number; beatsPerSecond: number; landmarks: readonly Landmark[] | null }): void {
    const key = Math.floor(index / EXAM_BLOCK);
    let block = this.blocks.get(key);
    if (!block) {
      block = { samples: new Map(), done: null };
      this.blocks.set(key, block);
    }
    block.samples.set(index, { atMs: 0, ...sample });
    block.done = null;
  }

  result(): ExamResult {
    let arms = 0;
    let armCount = 0;
    let direction = 0;
    let directionCount = 0;
    let pictures = 0;
    let seenCount = 0;
    for (const block of this.blocks.values()) {
      pictures += block.samples.size;
      if (!block.done) {
        const seen = [...block.samples.values()].filter((sample) => sample.landmarks !== null);
        const moves = this.scorer.movesOf(seen, this.scorer.timingOf(seen).alignMs);
        const done = { arms: 0, armCount: 0, direction: 0, directionCount: 0, seen: seen.length };
        for (const value of moves.arms) {
          if (value === null) continue;
          done.arms += value;
          done.armCount += 1;
        }
        for (const value of moves.directions) {
          if (value === null) continue;
          done.direction += value;
          done.directionCount += 1;
        }
        block.done = done;
      }
      arms += block.done.arms;
      armCount += block.done.armCount;
      direction += block.done.direction;
      directionCount += block.done.directionCount;
      seenCount += block.done.seen;
    }
    const armSimilarity = armCount > 0 ? arms / armCount : null;
    const directionValue = directionCount > 0 ? direction / directionCount : null;
    return { score: practiceScore({ armSimilarity, direction: directionValue }), armSimilarity, direction: directionValue, pictures, seen: seenCount };
  }
}
