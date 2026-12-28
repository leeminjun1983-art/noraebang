import { mirrorPose, type Dof, type Pose } from './rig';
import { COMPARE_LIMITS, LIMB_DOFS, SAME_DANCE, compareLearned } from './compare';
import type { LearnedDance } from './learned';

/**
 * D-157 — the same song scanned from several dance videos: what most of them show is taken as the
 * dance. Dancers differ a little, so a limb is changed only where the base stands alone: most of
 * the readings that saw the moment do something clearly different, and the same thing as each
 * other. With two videos nothing can be outvoted: at least three are needed.
 */
export const VOTE_LIMITS = {
  /** Readings needed, the base included. */
  videos: 3,
  /** A limb of another reading further than this from the base's is another move, in degrees. */
  differs: COMPARE_LIMITS.mergeDegrees,
  /** Two others this close to each other do the same move. */
  same: 20,
  /** How early or late a dancer is goes by this long before and after, in seconds. */
  aroundSec: 3,
  /** Shorter stretches are left alone (a dancer a moment late, one misread frame), in seconds. */
  shortestSec: 0.3,
  /** Going over to the other move and back, in seconds. */
  blendSec: 0.1,
} as const;

export interface VoteResult {
  dance: LearnedDance;
  /** Readings that show the same choreography, the base included. */
  videos: number;
  /** The other videos counted. */
  withIds: string[];
  /** Share of the base's frames in which a limb was put right by the others. */
  corrected: number;
  /** Share in which most of the others differ from the base, but not in the same way: a person has to look. */
  split: number;
}

const turn = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;
const limbGap = (a: Pose, b: Pose, limb: readonly Dof[]): number => limb.reduce((sum, dof) => sum + Math.abs(turn(a[dof] - b[dof])), 0) / limb.length;
const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** The other reading's pose at each moment of the base, or null when the two are not the same choreography. */
function alongside(base: LearnedDance, other: LearnedDance): Array<Pose | null> | null {
  if (base.fps !== other.fps || (base.quality?.reader ?? 1) !== (other.quality?.reader ?? 1)) return null;
  const found = compareLearned(base, other);
  if (found.overlap < SAME_DANCE.overlap || found.median > SAME_DANCE.median) return null;
  const frames = found.mirrored ? other.frames.map((pose) => (pose ? mirrorPose(pose) : null)) : other.frames;
  const offset = Math.round(found.offsetSec * base.fps);
  const start = Math.round((base.startSec - other.startSec) * base.fps) + offset;
  const local = Math.round(COMPARE_LIMITS.localSec * base.fps);
  // How early or late the dancer is, told only by the moments when the whole body does the same: a
  // limb read wrongly would be answered with whatever moment happens to look most like it.
  const shifts = base.frames.map((pose, i) => {
    let best: { shift: number; gap: number; worst: number } | null = null;
    for (let shift = -local; pose && shift <= local; shift += 1) {
      const candidate = frames[i + start + shift];
      if (!candidate) continue;
      const gaps = LIMB_DOFS.map((limb) => limbGap(pose, candidate, limb));
      const gap = gaps.reduce((sum, one) => sum + one, 0) + Math.abs(shift) * 1e-3;
      if (!best || gap < best.gap) best = { shift, gap, worst: Math.max(...gaps) };
    }
    return best && best.worst <= VOTE_LIMITS.same ? best.shift : null;
  });
  const around = Math.round(VOTE_LIMITS.aroundSec * base.fps);
  return base.frames.map((pose, i) => {
    if (!pose) return null;
    const near = shifts.slice(Math.max(0, i - around), i + around + 1).filter((shift): shift is number => shift !== null);
    return frames[i + start + middle(near)] ?? null;
  });
}

/** `others`: what was read from the song's other videos, each on its own. */
export function voteLearned(base: LearnedDance, others: readonly LearnedDance[]): VoteResult {
  const rows = others.flatMap((other) => {
    const frames = other.sourceVideoId === base.sourceVideoId ? null : alongside(base, other);
    return frames ? [{ id: other.sourceVideoId, frames }] : [];
  });
  const result: VoteResult = { dance: base, videos: rows.length + 1, withIds: rows.map((row) => row.id), corrected: 0, split: 0 };
  if (result.videos < VOTE_LIMITS.videos) return result;

  const frames = base.frames.map((pose) => (pose ? { ...pose } : null)) as Array<Record<Dof, number> | null>;
  const changed = new Set<number>();
  const unclear = new Set<number>();
  const shortest = Math.max(1, Math.round(VOTE_LIMITS.shortestSec * base.fps));
  const blend = Math.max(1, Math.round(VOTE_LIMITS.blendSec * base.fps));
  for (const limb of LIMB_DOFS) {
    // For each frame: the poses that outvote the base's limb, 'split' when most differ without agreeing, or null.
    const said = base.frames.map((pose, i): Pose[] | 'split' | null => {
      if (!pose) return null;
      const seen = rows.flatMap((row) => row.frames[i] ?? []);
      const away = seen.filter((other) => limbGap(pose, other, limb) > VOTE_LIMITS.differs);
      const behind = 1 + seen.length - away.length;
      if (away.length < 2 || away.length <= behind) return null;
      const group = away.map((one) => away.filter((other) => limbGap(one, other, limb) <= VOTE_LIMITS.same)).sort((a, b) => b.length - a.length)[0]!;
      return group.length >= 2 && group.length > behind ? group : 'split';
    });
    for (let from = 0; from < said.length; ) {
      const kind = said[from] === null ? null : said[from] === 'split' ? 'split' : 'vote';
      let to = from + 1;
      while (to < said.length && (said[to] === null ? null : said[to] === 'split' ? 'split' : 'vote') === kind) to += 1;
      if (kind !== null && to - from >= shortest) {
        for (let i = from; i < to; i += 1) {
          if (kind === 'split') {
            unclear.add(i);
            continue;
          }
          const group = said[i] as Pose[];
          const weight = Math.min(1, (i - from + 1) / (blend + 1), (to - i) / (blend + 1));
          for (const dof of limb) {
            const mine = base.frames[i]![dof];
            const theirs = group[0]![dof] + group.reduce((sum, one) => sum + turn(one[dof] - group[0]![dof]), 0) / group.length;
            frames[i]![dof] = Math.round(turn(mine + turn(theirs - mine) * weight));
          }
          changed.add(i);
        }
      }
      from = to;
    }
  }
  const seen = Math.max(1, base.frames.filter(Boolean).length);
  const share = (count: number) => Math.round((count / seen) * 1000) / 1000;
  return { ...result, dance: changed.size > 0 ? { ...base, frames: frames as Array<Pose | null>, /* D-214: said of the moves before they were put right. */ off: undefined } : base, corrected: share(changed.size), split: share(unclear.size) };
}
