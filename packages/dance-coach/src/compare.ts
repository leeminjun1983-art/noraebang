import { DOFS, mirrorPose, type Dof, type Pose } from './rig';
import { QUALITY_FPS, jitterOf, qualityStep, type LearnedDance, type LearnedQuality } from './learned';
import { learnedScore } from './quality';
import { detailShare } from './detail';

/**
 * D-116 — the same song's choreography learned from two dance videos (another dancer, another
 * channel): are they the same dance, and the moves of both together. Two readings that agree make
 * the dance surer ("검증됨"); where one video did not see the dancer, the other fills in.
 *
 * The two videos start at different moments of the song and may be mirrored (a dancer facing the
 * viewer, or a "mirrored" practice video): the offset (up to ±20 s) and the mirroring are found
 * first; then each frame may shift a little (±0.4 s, dancers are not exactly on time).
 * The limits are first values, to be tuned on real videos (step 5).
 */

export const COMPARE_LIMITS = {
  /** How far apart in time the two videos may start, in seconds. */
  maxOffsetSec: 20,
  /** How far one frame may shift against the other after that, in seconds. */
  localSec: 0.4,
  /** Share of the frames of the base in which both saw the dancer. */
  overlap: 0.85,
  /** Middle and 90th percentile, over the frames, of the difference of the limb that differs most, in degrees. */
  median: 15,
  p90: 30,
  /** Two readings this close are averaged when merging; further apart the base is kept. */
  mergeDegrees: 30,
} as const;

/** The angles compared: arms and legs (what a dancer follows). */
const COMPARED: readonly Dof[] = DOFS.filter((dof) => /^(armRaise|armSwing|elbow|legLift|legSpread|knee)/.test(dof));
/** The values averaged when merging (not the place, the jump or the facing: each video has its own). */
const AVERAGED: readonly Dof[] = DOFS.filter((dof) => !/^(root|turn)/.test(dof));

export interface LearnedComparison {
  /** The two are the same dance (every limit kept). */
  agree: boolean;
  /** The other video's time minus the base's at the same moment of the dance, in seconds. */
  offsetSec: number;
  /** The other video shows the dance mirrored. */
  mirrored: boolean;
  overlap: number;
  median: number;
  p90: number;
}

/** The limbs, each judged on its own: a whole arm doing something else must show, not be averaged away by the rest. */
export const LIMB_DOFS: ReadonlyArray<readonly Dof[]> = ['L', 'R'].flatMap((side) => [
  COMPARED.filter((dof) => dof.startsWith('arm') || dof.startsWith('elbow')).filter((dof) => dof.endsWith(side)),
  COMPARED.filter((dof) => dof.startsWith('leg') || dof.startsWith('knee')).filter((dof) => dof.endsWith(side)),
]);

/** How far apart two poses are: the average difference of the angles of the limb that differs most, in degrees. */
const difference = (a: Pose, b: Pose): number => {
  let worst = 0;
  for (const limb of LIMB_DOFS) {
    let sum = 0;
    for (const dof of limb) sum += Math.abs(a[dof] - b[dof]);
    worst = Math.max(worst, sum / limb.length);
  }
  return worst;
};

const quantile = (sorted: readonly number[], q: number): number => {
  if (sorted.length === 0) return Number.POSITIVE_INFINITY;
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (at - low);
};

/** For each frame of the base: the frame of the other at the same moment (null where either saw nobody). */
function matchFrames(base: LearnedDance, other: Array<Pose | null>, otherStart: number, fps: number, offsetFrames: number, local: number): Array<number | null> {
  const shift = Math.round((base.startSec - otherStart) * fps) + offsetFrames;
  return base.frames.map((pose, i) => {
    if (!pose) return null;
    let best: number | null = null;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let d = -local; d <= local; d += 1) {
      const j = i + shift + d;
      const candidate = other[j];
      if (!candidate) continue;
      // Ties go to the frame closest to the offset found.
      const diff = difference(pose, candidate) + Math.abs(d) * 1e-6;
      if (diff < bestDiff) {
        bestDiff = diff;
        best = j;
      }
    }
    return best;
  });
}

/** How well one offset fits: the average difference over the frames both saw, a little more for fewer of them (null with too few in common). */
function meanAt(base: LearnedDance, other: Array<Pose | null>, otherStart: number, fps: number, offsetFrames: number, step: number): number | null {
  const shift = Math.round((base.startSec - otherStart) * fps) + offsetFrames;
  let sum = 0;
  let n = 0;
  let seen = 0;
  for (let i = 0; i < base.frames.length; i += step) {
    const pose = base.frames[i];
    if (!pose) continue;
    seen += 1;
    const candidate = other[i + shift];
    if (!candidate) continue;
    sum += difference(pose, candidate);
    n += 1;
  }
  // At least half of what the base saw must be compared, or a short overlap could look perfect.
  if (n === 0 || n < seen * 0.5) return null;
  // A dance repeats its moves: of offsets that fit about as well, the one comparing the most frames
  // wins (up to 3° for comparing none), then the one nearest no offset.
  return sum / n + 3 * (1 - n / seen) + Math.abs(offsetFrames) * 1e-4;
}

interface Alignment {
  offsetFrames: number;
  mirrored: boolean;
  frames: Array<Pose | null>;
}

function align(base: LearnedDance, other: LearnedDance): Alignment | null {
  const fps = base.fps;
  const max = Math.round(COMPARE_LIMITS.maxOffsetSec * fps);
  let best: (Alignment & { mean: number }) | null = null;
  for (const mirrored of [false, true]) {
    const frames = mirrored ? other.frames.map((pose) => (pose ? mirrorPose(pose) : null)) : other.frames;
    // Coarse: every other offset over every other frame; then the offsets around the best one.
    let coarse: { offset: number; mean: number } | null = null;
    for (let offset = -max; offset <= max; offset += 2) {
      const mean = meanAt(base, frames, other.startSec, fps, offset, 2);
      if (mean !== null && (!coarse || mean < coarse.mean)) coarse = { offset, mean };
    }
    if (!coarse) continue;
    for (let offset = coarse.offset - 2; offset <= coarse.offset + 2; offset += 1) {
      const mean = meanAt(base, frames, other.startSec, fps, offset, 1);
      if (mean !== null && (!best || mean < best.mean)) best = { offsetFrames: offset, mirrored, frames, mean };
    }
  }
  return best;
}

/**
 * D-123: the moves 10 times a second (QUALITY_FPS), whatever the frame rate they were learned at:
 * the limits were set at 10, a dance learned at 30 and one learned at 10 compare, and the search
 * over ±20 s stays as quick as before.
 */
function atQualityRate(dance: LearnedDance): LearnedDance | null {
  const step = qualityStep(dance.fps);
  if (dance.fps / step !== QUALITY_FPS) return null;
  if (step === 1) return dance;
  return { version: 1, fps: QUALITY_FPS, startSec: dance.startSec, sourceVideoId: dance.sourceVideoId, frames: dance.frames.filter((_, i) => i % step === 0) };
}

/** Compares the moves learned from another video of the song with those of the base. */
export function compareLearned(fullBase: LearnedDance, fullOther: LearnedDance): LearnedComparison {
  const failed: LearnedComparison = { agree: false, offsetSec: 0, mirrored: false, overlap: 0, median: 180, p90: 180 };
  const base = atQualityRate(fullBase);
  const other = atQualityRate(fullOther);
  if (!base || !other) return failed;
  const alignment = align(base, other);
  if (!alignment) return failed;
  const local = Math.round(COMPARE_LIMITS.localSec * base.fps);
  const matched = matchFrames(base, alignment.frames, other.startSec, base.fps, alignment.offsetFrames, local);
  const seen = base.frames.filter(Boolean).length;
  const diffs: number[] = [];
  matched.forEach((j, i) => {
    if (j !== null) diffs.push(difference(base.frames[i]!, alignment.frames[j]!));
  });
  diffs.sort((a, b) => a - b);
  const overlap = seen ? diffs.length / seen : 0;
  const median = quantile(diffs, 0.5);
  const p90 = quantile(diffs, 0.9);
  const round = (value: number, places: number) => (Number.isFinite(value) ? Math.round(value * 10 ** places) / 10 ** places : 180);
  return {
    agree: overlap >= COMPARE_LIMITS.overlap && median <= COMPARE_LIMITS.median && p90 <= COMPARE_LIMITS.p90,
    offsetSec: round(alignment.offsetFrames / base.fps, 1),
    mirrored: alignment.mirrored,
    overlap: round(overlap, 3),
    median: round(median, 1),
    p90: round(p90, 1),
  };
}

/** The limbs in the order of LIMB_DOFS. */
export const LIMB_NAMES = ['armL', 'legL', 'armR', 'legR'] as const;
export type LimbName = (typeof LIMB_NAMES)[number];
/** D-139: two readings further apart than this are not the same choreography: nothing is told from them. */
export const SAME_DANCE = { overlap: 0.5, median: 35 } as const;

/**
 * D-139 — where another video's reading of the song differs, limb by limb: for each frame of the
 * base at QUALITY_FPS, the difference in degrees in the order of LIMB_NAMES (null where either saw
 * nobody). Null when the two are not the same choreography, or cannot be compared.
 */
export function limbDifferences(fullBase: LearnedDance, fullOther: LearnedDance): Array<number[] | null> | null {
  const base = atQualityRate(fullBase);
  const other = atQualityRate(fullOther);
  const alignment = base && other ? align(base, other) : null;
  if (!base || !other || !alignment) return null;
  const matched = matchFrames(base, alignment.frames, other.startSec, base.fps, alignment.offsetFrames, Math.round(COMPARE_LIMITS.localSec * base.fps));
  const out = matched.map((j, i) => {
    if (j === null) return null;
    const [a, b] = [base.frames[i]!, alignment.frames[j]!];
    return LIMB_DOFS.map((limb) => limb.reduce((sum, dof) => sum + Math.abs(a[dof] - b[dof]), 0) / limb.length);
  });
  const worst = out.flatMap((row) => (row ? [Math.max(...row)] : [])).sort((a, b) => a - b);
  const seen = base.frames.filter(Boolean).length;
  if (seen === 0 || worst.length / seen < SAME_DANCE.overlap || quantile(worst, 0.5) > SAME_DANCE.median) return null;
  return out;
}

/**
 * The base's moves made surer with another video's: on the base's own time (its start against the
 * song stays checked). Where both saw the dancer and agree, the two are averaged; where they do not,
 * the base is kept; where only the other saw the dancer, its frame is used. Null when they do not agree.
 */
export function mergeLearned(
  base: LearnedDance,
  other: LearnedDance,
  comparison: LearnedComparison = compareLearned(base, other),
  /** D-117: how far a frame may shift, in seconds (0 for two scans of the same video). */
  localSec: number = COMPARE_LIMITS.localSec,
): { dance: LearnedDance; averaged: number; filled: number } | null {
  if (!comparison.agree) return null;
  // D-123: two readings are merged frame by frame only at the same rate (an old one learned at 10 is not merged into one at 30).
  if (base.fps !== other.fps) return null;
  // D-151: nor is one read the earlier way, its quick moves smoothed away, averaged into one read the way of now.
  if ((base.quality?.reader ?? 1) !== (other.quality?.reader ?? 1)) return null;
  const fps = base.fps;
  const frames = comparison.mirrored ? other.frames.map((pose) => (pose ? mirrorPose(pose) : null)) : other.frames;
  const offsetFrames = Math.round(comparison.offsetSec * fps);
  const local = Math.round(localSec * fps);
  const matched = matchFrames(base, frames, other.startSec, fps, offsetFrames, local);
  const shift = Math.round((base.startSec - other.startSec) * fps) + offsetFrames;
  let averaged = 0;
  let filled = 0;
  // The place and the facing go on from the base's last frame (each video has its own).
  let last: Pose | null = null;
  const merged = base.frames.map((pose, i) => {
    if (!pose) {
      // Not seen in the base: the other's frame at the same moment, if it saw the dancer.
      const fill = frames[i + shift];
      if (!fill) return null;
      filled += 1;
      return { ...fill, rootX: last?.rootX ?? 0, rootZ: last?.rootZ ?? 0, turn: last?.turn ?? 0 };
    }
    last = pose;
    const j = matched[i];
    if (j === null || j === undefined) return pose;
    const second = frames[j]!;
    const out = { ...pose } as Record<Dof, number>;
    let changed = false;
    for (const dof of AVERAGED) {
      if (Math.abs(pose[dof] - second[dof]) <= COMPARE_LIMITS.mergeDegrees) {
        out[dof] = Math.round((pose[dof] + second[dof]) / 2);
        changed = true;
      }
    }
    if (changed) averaged += 1;
    return out as Pose;
  });
  // D-123: a hand or the face the base did not read, read by the other at the same moment, is taken from it.
  const detail = (pick: (dance: LearnedDance) => Array<number[] | null> | undefined) => {
    const mine = pick(base);
    const theirs = pick(other);
    if (!theirs) return mine;
    let changed = false;
    const out = merged.map((pose, i) => {
      const own = mine?.[i] ?? null;
      if (own || !pose) return own;
      const j = matched[i] ?? (frames[i + shift] ? i + shift : null);
      const value = j === null || j === undefined ? null : (theirs[j] ?? null);
      if (value) changed = true;
      return value;
    });
    return changed || mine ? out : undefined;
  };
  const handL = comparison.mirrored ? detail((d) => d.handR) : detail((d) => d.handL);
  const handR = comparison.mirrored ? detail((d) => d.handL) : detail((d) => d.handR);
  const face = detail((d) => d.face);
  return {
    dance: { ...base, frames: merged, ...(handL ? { handL } : {}), ...(handR ? { handR } : {}), ...(face ? { face } : {}) },
    averaged,
    filled,
  };
}

/** D-117: readings of the same video this far apart in time are not the same playing (seconds). */
const SAME_VIDEO_OFFSET_SEC = 0.5;

/**
 * D-117 — several scans of the same dance video (scanned again, slower, when the first scored under
 * the publishing score) made into one: the best-scoring reading is the base and every other one that agrees with it
 * (same time, not mirrored) is merged in (mergeLearned: averaged where close, filling what the base
 * missed). The quality figures of the result: the jitter is measured again on the merged moves;
 * misreadings (unclear, dropped, other dancer, read from several) are the average of the readings
 * used; camera cuts, a property of the video, the fewest any reading counted.
 * `used`: how many readings went into it.
 */
export function combineReadings(readings: readonly LearnedDance[]): { dance: LearnedDance; used: number } | null {
  const scored = readings
    .filter((reading) => reading.frames.some((pose) => pose !== null))
    .map((reading) => ({ reading, score: learnedScore(reading)?.score ?? -1 }))
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return null;
  let base = scored[0]!.reading;
  const used: LearnedDance[] = [base];
  for (const { reading } of scored.slice(1)) {
    const comparison = compareLearned(base, reading);
    if (!comparison.agree || comparison.mirrored || Math.abs(comparison.offsetSec) > SAME_VIDEO_OFFSET_SEC) continue;
    // The same video played again: a frame is the same moment in both, nothing to shift.
    const merged = mergeLearned(base, reading, comparison, 0);
    if (!merged) continue;
    base = merged.dance;
    used.push(reading);
  }
  if (used.length === 1) return { dance: base, used: 1 };
  const qualities = used.map((reading) => reading.quality).filter((quality): quality is LearnedQuality => quality !== undefined);
  if (qualities.length === 0) return { dance: base, used: used.length };
  const mean = (pick: (quality: LearnedQuality) => number | undefined): number | undefined => {
    const values = qualities.map(pick).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
  };
  const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
  const cuts = qualities.map((quality) => quality.cutsPerMin).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  const quality: LearnedQuality = {
    jitter: Math.round(jitterOf(base.frames, qualityStep(base.fps)) * 10) / 10,
    switchesPerMin: round(mean((q) => q.switchesPerMin) ?? 0, 1),
    unclear: round(mean((q) => q.unclear) ?? 0, 3),
    grouped: mean((q) => q.grouped) === undefined ? undefined : round(mean((q) => q.grouped)!, 3),
    dropped: mean((q) => q.dropped) === undefined ? undefined : round(mean((q) => q.dropped)!, 3),
    cutsPerMin: cuts.length > 0 ? Math.min(...cuts) : undefined,
    // D-123: what was read of the hands and the face, measured again on the merged result.
    ...(base.handL || base.handR ? { hands: round(detailShare(base.frames, base.handL, base.handR), 3) } : {}),
    ...(base.face ? { face: round(detailShare(base.frames, base.face), 3) } : {}),
    ...(qualities[0]!.reader === undefined ? {} : { reader: qualities[0]!.reader }),
    ...(qualities[0]!.picked ? { picked: 1 } : {}),
    ...(qualities[0]!.alone ? { alone: 1 } : {}),
    ...(qualities[0]!.crowd ? { crowd: qualities[0]!.crowd } : {}),
    // D-237: one reading in which it may have been somebody else makes them all doubtful.
    ...(qualities[0]!.crowd && qualities.every((q) => q.mixed !== undefined) ? { mixed: Math.max(...qualities.map((q) => q.mixed!)) } : {}),
    // D-135: the check sheet of the first pass at normal speed (the video is the same).
    ...(qualities.find((q) => q.checks)?.checks ? { checks: qualities.find((q) => q.checks)!.checks } : {}),
  };
  return { dance: { ...base, quality }, used: used.length };
}

/**
 * D-129 — a dance learned from a mirrored video ("거울모드"), turned back: left and right swapped
 * in every pose, in how well each side was seen, and in the hands. The face is the same both ways.
 */
export function mirrorLearned(dance: LearnedDance): LearnedDance {
  const seen = (row: number[] | null): number[] | null => (row ? [row[1] ?? 0, row[0] ?? 0, row[3] ?? 0, row[2] ?? 0, row[4] ?? 0] : null);
  return {
    ...dance,
    frames: dance.frames.map((pose) => (pose ? mirrorPose(pose) : null)),
    seen: dance.seen?.map(seen),
    ...(dance.off ? { off: dance.off.map((row) => [row[2] ?? 0, row[3] ?? 0, row[0] ?? 0, row[1] ?? 0]) } : {}),
    handL: dance.handR,
    handR: dance.handL,
  };
}
