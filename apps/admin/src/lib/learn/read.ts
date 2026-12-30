import { combineReadings, learnedCoverage, onePerson, rescanStretches, type FeetSeen, type LearnedDance, type Pose } from '@gk/dance-coach';
import { autoKeeps, outcomeScore, reviewReason } from './choose';
import { keepStopped, takeStopped } from './resume';
import type { FollowOptions, LearnSession } from './session';
import type { LearnOutcome, LearnProgress } from '@gk/dance-board';

/** D-117: a scan under the publishing score (D-118: 90) is scanned again at these speeds (the official player's), and the readings combined. */
export const RESCAN_RATES = [0.75, 0.5] as const;

/** D-117: scanning again can help only when the dancer was misread or missed, not a cut, a refusal or nobody. */
export const rescanHelps = (outcome: LearnOutcome): boolean => outcome.kind === 'done' && !!outcome.dance && ['low_score', 'low_coverage'].includes(reviewReason(outcome));

/** D-218: one of a group seen for less than this share of the time was hidden by the others: slower is no better. D-237: nor is it for people who cannot be told apart. */
const CROWD_AGAIN = 0.6;

export interface ReadHooks {
  /** False once the operator stopped (or stopped sharing). */
  isOn: () => boolean;
  progress: (progress: LearnProgress) => void;
  pose: (pose: Pose | null, feet?: FeetSeen | null) => void;
  /** The video is read once more, slower (`pass`: 2, 3). */
  again: (maxRate: number, pass: number, /** D-188: the best so far. */ score: number | null) => void;
}

/**
 * Reads the moves of one dance video. D-117: under the publishing score because the dancer was
 * misread or missed, it is read again, slower, and the readings made into one, until it reaches
 * the score or the speeds are used up. `slow`: stretches played slower from the first pass on.
 */
export async function readDance(session: LearnSession, danceVideoId: string, options: { mirrored: boolean; slow?: ReadonlyArray<{ fromSec: number; toSec: number }>; /** D-160: one person of several, pressed by the operator; asked once, all passes know. */ follow?: FollowOptions | undefined; /** D-218: several people dance; the program follows one of them. */ crowd?: boolean; /** D-240: one person dances in it. */ alone?: boolean; /** D-220: read on until this score too. */ aim?: number | null }, hooks: ReadHooks): Promise<LearnOutcome> {
  const { mirrored } = options;
  const follow = options.follow ? { follow: options.follow } : {};
  const enough = (one: LearnOutcome): boolean => autoKeeps(one) && (outcomeScore(one) ?? 0) >= (options.aim ?? 0);
  const report = { progress: hooks.progress, pose: hooks.pose };
  // D-189: stopped before: the readings made then count, and the one that ran goes on where it was.
  const before = options.follow ? null : takeStopped(danceVideoId);
  const readings: LearnedDance[] = before?.readings ?? [];
  let outcome: LearnOutcome | null = before?.outcome ?? null;
  const speeds = [null, ...RESCAN_RATES];
  for (let pass = before?.pass ?? 0; pass < speeds.length; pass += 1) {
    if (outcome && (enough(outcome) || !rescanHelps(outcome))) break;
    if (options.crowd && outcome?.kind === 'done' && outcome.dance && (learnedCoverage(outcome.dance) < CROWD_AGAIN || onePerson(outcome.dance.quality) === false)) break;
    const maxRate = speeds[pass];
    if (maxRate) hooks.again(maxRate, pass + 1, outcome && outcomeScore(outcome));
    // D-122: the stretches where the dancer was seen too little are played slower still.
    const slow = before?.pass === pass ? before.slow : !outcome ? (options.slow ?? []) : outcome.kind === 'done' && outcome.dance ? rescanStretches(outcome.dance) : [];
    const again: LearnOutcome = await session.learnVideo(danceVideoId, report, { ...(maxRate ? { maxRate } : {}), slow, mirrored, ...follow, crowd: options.crowd === true, alone: options.alone === true, from: before?.pass === pass && before.seconds > 0 });
    if (again.kind === 'stopped') {
      if (!options.follow && (pass > 0 || (again.seconds ?? 0) > 0)) keepStopped({ danceVideoId, pass, readings, outcome, slow, seconds: again.seconds ?? 0 });
      return { kind: 'stopped', best: outcome };
    }
    if (!outcome) {
      outcome = again;
      if (again.kind === 'done' && again.dance) readings.push(again.dance);
    } else {
      // A pass that does not play, sees nobody or cuts too often ends the scanning again (nothing to add).
      if (!rescanHelps(again) && !autoKeeps(again)) break;
      if (again.kind !== 'done' || !again.dance) break;
      readings.push(again.dance);
      // The best of what is known is kept: the scan so far, this pass alone, or all passes combined.
      const combined = combineReadings(readings);
      for (const option of [again, ...(combined ? [{ kind: 'done' as const, dance: combined.dance }] : [])]) {
        if ((outcomeScore(option) ?? -1) > (outcomeScore(outcome) ?? -1)) outcome = option;
      }
    }
    if (!hooks.isOn()) {
      if (!options.follow && !enough(outcome) && rescanHelps(outcome) && pass + 1 < speeds.length) keepStopped({ danceVideoId, pass: pass + 1, readings, outcome, slow: outcome.kind === 'done' && outcome.dance ? rescanStretches(outcome.dance) : [], seconds: 0 });
      return { kind: 'stopped', best: outcome };
    }
  }
  return outcome ?? { kind: 'unplayable' };
}
