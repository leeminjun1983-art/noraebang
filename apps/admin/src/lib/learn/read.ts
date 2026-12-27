import { combineReadings, rescanStretches, type FeetSeen, type LearnedDance, type Pose } from '@gk/dance-coach';
import { autoKeeps, outcomeScore, reviewReason } from './choose';
import type { FollowOptions, LearnSession } from './session';
import type { LearnOutcome, LearnProgress } from './types';

/** D-117: a scan under the publishing score (D-118: 90) is scanned again at these speeds (the official player's), and the readings combined. */
export const RESCAN_RATES = [0.75, 0.5] as const;

/** D-117: scanning again can help only when the dancer was misread or missed, not a cut, a refusal or nobody. */
export const rescanHelps = (outcome: LearnOutcome): boolean => outcome.kind === 'done' && !!outcome.dance && ['low_score', 'low_coverage'].includes(reviewReason(outcome));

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
export async function readDance(session: LearnSession, danceVideoId: string, options: { mirrored: boolean; slow?: ReadonlyArray<{ fromSec: number; toSec: number }>; /** D-160: one person of several, pressed by the operator; asked once, all passes know. */ follow?: FollowOptions | undefined }, hooks: ReadHooks): Promise<LearnOutcome> {
  const { mirrored } = options;
  const follow = options.follow ? { follow: options.follow } : {};
  const report = { progress: hooks.progress, pose: hooks.pose };
  let outcome = await session.learnVideo(danceVideoId, report, { mirrored, slow: options.slow ?? [], ...follow });
  if (outcome.kind === 'stopped' || !hooks.isOn()) return { kind: 'stopped' };
  const readings: LearnedDance[] = outcome.kind === 'done' && outcome.dance ? [outcome.dance] : [];
  for (const [index, maxRate] of RESCAN_RATES.entries()) {
    if (autoKeeps(outcome) || !rescanHelps(outcome)) break;
    hooks.again(maxRate, index + 2, outcomeScore(outcome));
    // D-122: the stretches where the dancer was seen too little are played slower still.
    const slow = outcome.kind === 'done' && outcome.dance ? rescanStretches(outcome.dance) : [];
    const again = await session.learnVideo(danceVideoId, report, { maxRate, slow, mirrored, ...follow });
    if (again.kind === 'stopped' || !hooks.isOn()) return { kind: 'stopped' };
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
  return outcome;
}
