import { LM, type Landmark } from './scoring';
import { learnedCoverage, learnedOutdated, onePerson, type LearnedDance, type LearnedQuality } from './learned';
import { feetInPicture, type Bars, type ScanChecks } from './checks';
import { detailShare } from './detail';

/**
 * D-115 — is a dance video worth scanning, and how good was the scan.
 *
 * The probe looks at a few short stretches of a dance video before the whole of it is scanned:
 * one person, the whole body in the picture, not too small or too large, and no camera cuts.
 * The score (0–100) says how sure the learned moves are; only a scan of 95 or more is published
 * after one video (the user's bar, "영상 1개"). All limits are first values, to be tuned on real
 * videos on the operator's laptop (step 5 of the plan).
 */

// ---- The probe --------------------------------------------------------------------------------

/** Where the probe looks: six stretches of two seconds, read three times a second. */
export const PROBE_WINDOWS = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85] as const;
export const PROBE_WINDOW_SEC = 2;
export const PROBE_FPS = 3;

export const PROBE_LIMITS = {
  /** Share of the pictures with no more than one person dancing (D-134). D-240: measured in 50 videos, one person: 0.87 and more, several: 0.33 and less (tests/fixtures/dancer-count.json). */
  solo: 2 / 3,
  /** Share of the pictures in which the trunk and a foot are seen and no foot is cut off (feetInPicture, D-179; as on the check sheet) ... */
  body: 0.8,
  /** ... and a wrist (D-135: one is enough; they are hidden more often, behind the body). */
  wrists: 0.8,
  /** The dancer's height (head to ankles) as a share of the picture's height ... */
  minHeight: 0.35,
  maxHeight: 0.85,
  /** ... in this share of the pictures. */
  sized: 0.9,
  /** Camera cuts allowed in what was looked at. */
  cuts: 0,
  /** Pictures with nobody in them (a title, an end card) that do not count against the body: at most this share (D-179). */
  empty: 1 / 3,
} as const;

/** What the probe saw in one picture. */
export interface ProbeSample {
  /** People who dance in it (D-240: counted by who moves; without that count, people clearly seen). */
  people: number;
  /** The joints of the one person (or the largest one), when someone was seen. */
  landmarks: readonly Landmark[] | null;
  /** The black bars of the picture (D-179; absent: none). */
  bars?: Bars | undefined;
  /** The camera cut to another shot at this picture. */
  cut: boolean;
  /** Which of the stretches it is from (D-187; absent: not told apart). */
  stretch?: number | undefined;
}

export type ProbeReason = 'no_dancer' | 'not_solo' | 'body_hidden' | 'dancer_size' | 'camera_cuts';

export interface ProbeResult {
  ok: boolean;
  /** The first rule broken, in the order above (null when every rule is kept). */
  reason: ProbeReason | null;
  pictures: number;
  solo: number;
  body: number;
  wrists: number;
  sized: number;
  cuts: number;
  /** D-135: the check sheet of what the look saw (set by the one who looked). */
  checks?: ScanChecks;
}

const SEEN = 0.5;
const seen = (points: readonly Landmark[], index: number) => (points[index]?.visibility ?? 0) >= SEEN;

/** The dancer's height in the picture: from the nose (a little above for the head) to the lower ankle. */
export function dancerHeight(points: readonly Landmark[]): number | null {
  const nose = points[LM.nose];
  const ankles = [points[LM.ankleL], points[LM.ankleR]].filter((p): p is Landmark => !!p && p.visibility >= SEEN);
  if (!nose || nose.visibility < SEEN || ankles.length === 0) return null;
  const foot = Math.max(...ankles.map((p) => p.y));
  // The top of the head is about a tenth of the body above the nose.
  return (foot - nose.y) * 1.1;
}

/**
 * D-187: several people are seen, and not in one stretch only while another shows one: a doubled
 * picture or a scene before the dance kept solo covers back after four pictures.
 */
export function severalSeen(samples: readonly ProbeSample[], pictures = samples.length): boolean {
  const several = samples.filter((s) => s.people > 1);
  if (pictures === 0 || several.length <= pictures * (1 - PROBE_LIMITS.solo)) return false;
  return new Set(samples.map((s) => s.stretch)).size < 2 || new Set(several.map((s) => s.stretch)).size >= 2;
}

export function probeVerdict(samples: readonly ProbeSample[]): ProbeResult {
  const n = samples.length;
  const share = (count: number) => (n ? count / n : 0);
  // D-134: "not one person" means two or more were seen; a picture with nobody in it (a title card,
  // the dancer out of the picture) does not count against dancing alone. D-179: nor against the body
  // being seen, while there are few of them: one stretch of six may be a title.
  const present = samples.filter((s) => s.people > 0);
  const looked = n > 0 && 1 - present.length / n <= PROBE_LIMITS.empty ? present.length : n;
  const shown = (count: number) => (looked ? count / looked : 0);
  const solo = share(samples.filter((s) => s.people <= 1).length);
  // D-135: a foot or a hand hidden for a moment (a turn, a step behind the other) is dancing, not
  // a hidden body: one ankle and one wrist seen are enough in a picture.
  const body = shown(samples.filter((s) => s.landmarks && feetInPicture(s.landmarks, s.bars)).length);
  const wrists = shown(samples.filter((s) => s.landmarks && (seen(s.landmarks, LM.wristL) || seen(s.landmarks, LM.wristR))).length);
  // Of the pictures in which it can be measured (a hidden ankle is not a small dancer).
  const heights = samples.flatMap((s) => (s.landmarks ? (dancerHeight(s.landmarks) ?? []) : []));
  const sized = heights.length > 0 ? heights.filter((height) => height >= PROBE_LIMITS.minHeight && height <= PROBE_LIMITS.maxHeight).length / heights.length : 0;
  const cuts = samples.filter((s) => s.cut).length;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  let reason: ProbeReason | null = null;
  if (n === 0 || samples.every((s) => s.people === 0)) reason = 'no_dancer';
  else if (severalSeen(samples)) reason = 'not_solo';
  else if (body < PROBE_LIMITS.body || wrists < PROBE_LIMITS.wrists) reason = 'body_hidden';
  else if (sized < PROBE_LIMITS.sized) reason = 'dancer_size';
  else if (cuts > PROBE_LIMITS.cuts) reason = 'camera_cuts';
  return { ok: reason === null, reason, pictures: n, solo: round(solo), body: round(body), wrists: round(wrists), sized: round(sized), cuts };
}

// ---- The score ----------------------------------------------------------------------------------

/** A scan with at least this score is published after one video ("영상 1개"); D-189: 85 (D-118: 90, before 95). */
export const PUBLISH_SCORE = 85;

/** 0 at `bad`, 1 at `good` (either way round), straight in between. */
const ramp = (value: number, bad: number, good: number): number => Math.min(1, Math.max(0, (value - bad) / (good - bad)));

export interface ScoreParts {
  /** The dancer seen (40): share of the frames. */
  coverage: number;
  /** The joints read surely (25): joints hard to see and readings dropped as misreadings. */
  fit: number;
  /** Steady over time (20): back-and-forth of the arms and legs between frames. */
  steady: number;
  /** One person, one camera (15): the followed dancer changing and camera cuts. */
  stable: number;
}

/**
 * How sure the learned moves are, 0–100 (null when the scan was made before its quality was
 * measured). Each part is full at the "good" value and empty at the limit automatic learning
 * already used (D-105), so 95 needs every part near good.
 */
export function learnedScore(dance: Pick<LearnedDance, 'frames' | 'quality'>): { score: number; parts: ScoreParts } | null {
  return scoreOf(learnedCoverage(dance as LearnedDance), dance.quality);
}

/** The same score from the stored figures (the admin list has coverage and quality, not the frames). */
export function scoreOf(coverage: number, quality: LearnedQuality | null | undefined): { score: number; parts: ScoreParts } | null {
  // Scans from before every figure was measured (D-106, D-109) are not scored: a missing figure would count as perfect.
  if (!quality || quality.dropped === undefined || quality.cutsPerMin === undefined) return null;
  if (![coverage, quality.jitter, quality.switchesPerMin, quality.unclear, quality.dropped, quality.cutsPerMin].every(Number.isFinite)) return null;
  const parts: ScoreParts = {
    coverage: 40 * ramp(coverage, 0.8, 0.98),
    fit: 25 * (0.5 * ramp(quality.unclear, 0.4, 0.05) + 0.5 * ramp(quality.dropped ?? 0, 0.2, 0.02)),
    steady: 20 * ramp(quality.jitter, 12, 3),
    stable: 15 * (0.5 * ramp(quality.switchesPerMin, 6, 0) + 0.5 * ramp(quality.cutsPerMin ?? 0, 3, 0)),
  };
  // D-237: read clearly, but perhaps two people in one dance: never enough for visitors, however clear.
  const most = onePerson(quality) === true ? 100 : PUBLISH_SCORE - 1;
  const score = Math.min(most, Math.round(parts.coverage + parts.fit + parts.steady + parts.stable));
  return { score, parts };
}

/**
 * D-220 — moves read an earlier way give way to new ones that score at most this much less. Made of
 * several readings they shake less than one new reading does: "good enough for visitors" alone put
 * 86 points in the place of 95 (29 Dec 2026).
 */
export const RENEW_LOSS = 3;

/** The least score that takes the place of what is stored (null: nothing scored is stored). `asked`: a person wants it read again, so good enough for visitors is enough. */
export function neededScore(score: number | null, quality: LearnedQuality | null | undefined, asked: boolean): number | null {
  if (score === null) return null;
  if (asked) return Math.min(score, PUBLISH_SCORE);
  return learnedOutdated(quality) ? Math.max(Math.min(score, PUBLISH_SCORE), score - RENEW_LOSS) : score;
}

// ---- Where the dancer was seen (D-122) -----------------------------------------------------------

/** One stretch of the video and the share of its frames in which the dancer was seen. */
export interface SeenStretch {
  /** Video time of the stretch's start and end (seconds). */
  fromSec: number;
  toSec: number;
  seen: number;
  /** D-123: share of the frames with the body in which a hand's fingers were read (absent when no hand was read in the dance). */
  hands?: number;
  /** D-123: the same for the facial expression. */
  face?: number;
}

/** A stretch seen less than this is weak: the next scan of the video looks at it again, slower. */
export const WEAK_SEEN = 0.8;
/** Length of one stretch in the graph (seconds). */
export const SEEN_STRETCH_SEC = 5;

/**
 * D-122 — the share of frames with the dancer seen, stretch by stretch along the video (the graph
 * "구간별 보임"). The last stretch may be shorter.
 */
export function seenStretches(dance: Pick<LearnedDance, 'fps' | 'startSec' | 'frames' | 'handL' | 'handR' | 'face'>, stretchSec = SEEN_STRETCH_SEC): SeenStretch[] {
  const perStretch = Math.max(1, Math.round(stretchSec * dance.fps));
  const stretches: SeenStretch[] = [];
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const anyHands = Boolean(dance.handL?.some(Boolean) || dance.handR?.some(Boolean));
  const anyFace = Boolean(dance.face?.some(Boolean));
  for (let first = 0; first < dance.frames.length; first += perStretch) {
    const frames = dance.frames.slice(first, first + perStretch);
    const seen = frames.filter(Boolean).length / frames.length;
    const part = (track: ReadonlyArray<unknown> | undefined) => track?.slice(first, first + perStretch);
    stretches.push({
      fromSec: dance.startSec + first / dance.fps,
      toSec: dance.startSec + (first + frames.length) / dance.fps,
      seen: round(seen),
      ...(anyHands ? { hands: round(detailShare(frames, part(dance.handL), part(dance.handR))) } : {}),
      ...(anyFace ? { face: round(detailShare(frames, part(dance.face))) } : {}),
    });
  }
  return stretches;
}

/** D-123: a stretch whose hands were read less than this (where the body was seen) is weak for the hands. */
export const WEAK_DETAIL = 0.5;
/** D-123: ... but only in a dance whose hands were read at least this much overall (hands too small in the whole video are not looked for again). */
export const DETAIL_READABLE = 0.3;

/**
 * D-123 — where the next scan looks again, slower: the stretches where the dancer was seen too
 * little (WEAK_SEEN), and, in a video whose hands can be read, those where the hands were read too
 * little (WEAK_DETAIL). Joined where they touch.
 */
export function rescanStretches(dance: Pick<LearnedDance, 'fps' | 'startSec' | 'frames' | 'handL' | 'handR' | 'face'>): Array<{ fromSec: number; toSec: number }> {
  const stretches = seenStretches(dance);
  const handsReadable = detailShare(dance.frames, dance.handL, dance.handR) >= DETAIL_READABLE;
  // A stretch is marked weak by giving it a "seen" under the limit; the joining is weakStretches'.
  return weakStretches(stretches.map((stretch) => (handsReadable && stretch.seen >= WEAK_SEEN && (stretch.hands ?? 1) < WEAK_DETAIL ? { ...stretch, seen: 0 } : stretch)));
}

/** The weak stretches joined where they touch: where to look again (empty when none is weak). */
export function weakStretches(stretches: readonly SeenStretch[], below = WEAK_SEEN): Array<{ fromSec: number; toSec: number }> {
  const weak: Array<{ fromSec: number; toSec: number }> = [];
  for (const stretch of stretches) {
    if (stretch.seen >= below) continue;
    const last = weak[weak.length - 1];
    if (last && Math.abs(last.toSec - stretch.fromSec) < 1e-6) last.toSec = stretch.toSec;
    else weak.push({ fromSec: stretch.fromSec, toSec: stretch.toSec });
  }
  return weak;
}
