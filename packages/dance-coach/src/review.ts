import { COMPARE_LIMITS, LIMB_NAMES, limbDifferences, type LimbName } from './compare';
import { PART_NAMES } from './detail';
import { UNSURE_SEEN, jitterOf, qualityStep, type LearnedDance } from './learned';
import { SEEN_STRETCH_SEC, WEAK_SEEN } from './quality';

/**
 * D-139 — where in a scanned dance a person should look before it is used for the score. Every
 * five seconds are judged on their own, with the reason and the limb. This tells where the reading
 * is doubtful, not how right it is: only a person (or several videos of the song) can tell that.
 * The limits are first values, to be tuned on what the operator decides.
 */
export const REVIEW_LIMITS = {
  /** Share of the frames in which a limb was seen unsurely. */
  unsure: 0.3,
  /** Back-and-forth left in the stored moves, in degrees (jitterOf). */
  shaky: 6,
  /** Difference of a limb from another video's reading, in degrees (the middle of the stretch). */
  differs: COMPARE_LIMITS.mergeDegrees,
  /** D-214: this long in a stretch, in seconds, a limb of the stored moves is elsewhere than it was seen. */
  off: 1,
} as const;

export type ReviewReason = 'unseen' | 'unsure' | 'shaky' | 'differs' | 'off';
export interface ReviewStretch {
  fromSec: number;
  toSec: number;
  reasons: ReviewReason[];
  /** The limbs the reasons are about (the dancer's own left and right). */
  limbs: LimbName[];
  /**
   * D-214: the limbs whose moves are wrong by what the program knows: elsewhere than they were seen,
   * or otherwise than in the song's other videos. One that was only seen unsurely is most often right.
   */
  wrong: LimbName[];
}
export interface DanceReview {
  stretches: ReviewStretch[];
  /** Other videos of the song that show the same choreography. */
  compared: number;
  /** D-214: whether the moves are where the limbs were seen is known (not of what was scanned before). */
  measured: boolean;
}

const middle = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
};

/**
 * `others`: what was read from other videos of the same song. With one other, a difference only
 * says that one of the two is wrong; with more, this one is doubted where most of them differ.
 */
export function reviewDance(dance: LearnedDance, others: readonly LearnedDance[] = []): DanceReview {
  const step = qualityStep(dance.fps);
  const perStretch = Math.max(1, Math.round(SEEN_STRETCH_SEC * dance.fps));
  const differences = others.flatMap((other) => {
    const rows = limbDifferences(dance, other);
    return rows ? [rows] : [];
  });
  const stretches: ReviewStretch[] = [];
  for (let first = 0; first < dance.frames.length; first += perStretch) {
    const frames = dance.frames.slice(first, first + perStretch);
    const reasons: ReviewReason[] = [];
    const limbs = new Set<LimbName>();
    const present = frames.filter(Boolean).length;
    if (present / frames.length < WEAK_SEEN) reasons.push('unseen');
    const rows = (dance.seen?.slice(first, first + perStretch) ?? []).filter((row): row is number[] => row !== null);
    const unsure = rows.length === 0 ? [] : LIMB_NAMES.filter((limb) => rows.filter((row) => (row[PART_NAMES.indexOf(limb)] ?? 100) < UNSURE_SEEN).length / rows.length > REVIEW_LIMITS.unsure);
    if (unsure.length > 0) reasons.push('unsure');
    if (jitterOf(frames, step) > REVIEW_LIMITS.shaky) reasons.push('shaky');
    const from = Math.floor(first / step);
    const to = Math.floor((first + frames.length) / step);
    const differing = LIMB_NAMES.filter((_, limb) => {
      const votes = differences.flatMap((all) => {
        const values = all.slice(from, to).flatMap((row) => (row ? [row[limb]!] : []));
        // Too little seen by both to say.
        return values.length * 2 < to - from ? [] : [middle(values) > REVIEW_LIMITS.differs];
      });
      return votes.filter(Boolean).length * 2 > votes.length;
    });
    if (differing.length > 0) reasons.push('differs');
    const off = LIMB_NAMES.filter((_, limb) => (dance.off?.[stretches.length]?.[limb] ?? 0) >= REVIEW_LIMITS.off * 10);
    if (off.length > 0) reasons.push('off');
    for (const limb of [...unsure, ...differing, ...off]) limbs.add(limb);
    stretches.push({ fromSec: dance.startSec + first / dance.fps, toSec: dance.startSec + (first + frames.length) / dance.fps, reasons, limbs: LIMB_NAMES.filter((limb) => limbs.has(limb)), wrong: LIMB_NAMES.filter((limb) => off.includes(limb) || differing.includes(limb)) });
  }
  return { stretches, compared: differences.length, measured: dance.off !== undefined };
}

/** The doubtful stretches joined where they touch: what the next scan plays slower. */
export function doubtfulTimes(stretches: readonly ReviewStretch[]): Array<{ fromSec: number; toSec: number }> {
  const out: Array<{ fromSec: number; toSec: number }> = [];
  for (const { fromSec, toSec, reasons } of stretches) {
    if (reasons.length === 0) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last.toSec - fromSec) < 1e-6) last.toSec = toSec;
    else out.push({ fromSec, toSec });
  }
  return out;
}
