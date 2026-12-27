import { PUBLISH_SCORE, encodeLearned, learnedOutdated, reviewDance, type FeetSeen, type FollowTrack, type Pose } from '@gk/dance-coach';
import { adminApi, patientApi } from '../api';
import { outcomeCoverage, outcomeScore, reviewReason } from './choose';
import { isMirroredVideo } from './mirrored';
import { MOTION_MIN_COVERAGE, motionDone, type MotionItem } from './motion';
import { findProblems, lookedFor } from './problems';
import { readDance } from './read';
import type { FollowOptions, LearnSession } from './session';
import type { AttemptReason, LearnedSummary, LearnedUpgradeView, LearnProgress } from './types';

/** What came of one scan: `worse` than the one before, which was kept; `merged` into the same dance of another video. */
export type ScanResult = { kind: 'stopped' } | { kind: 'failed'; reason: AttemptReason } | { kind: 'worse'; score: number; before: number } | { kind: 'merged' } | { kind: 'stored'; score: number };

export interface ScanHooks {
  isOn: () => boolean;
  progress: (progress: LearnProgress) => void;
  pose: (pose: Pose | null, feet?: FeetSeen | null) => void;
  /** Read once more, slower. */
  again: (rate: number, pass: number, score: number | null) => void;
  /** D-170: the server cannot be reached; what was read is kept and sent again. */
  away?: (waiting: boolean) => void;
}

/** Reads the moves of one dance video and stores what came out; for 댄스모션검수 and for the work on one song (D-165). */
export async function scanItem(session: LearnSession, target: MotionItem, options: { slow?: Array<{ fromSec: number; toSec: number }>; /** D-160: whom to follow is asked. */ pick?: boolean; track?: FollowTrack | null; ask?: FollowOptions['ask'] }, hooks: ScanHooks): Promise<ScanResult> {
  const { song, find } = target;
  const { slow = [], pick = false, track, ask } = options;
  const mirrored = target.sent ? find.mirrored : await isMirroredVideo(find.danceVideoId);
  // D-181: turned down by the operator: any scan good enough takes its place, and one try is told apart from none.
  const again = target.link?.review === 'scan';
  const noBetter = () => (again ? patientApi(`/dance/learned/${find.danceVideoId}/songs/${song.songVideoId}/review`, { method: 'POST', body: { answer: 'poor' } }, hooks.isOn, hooks.away) : Promise.resolve());
  const outcome = await readDance(session, find.danceVideoId, { mirrored, slow, follow: track && ask ? { track, ask } : undefined }, hooks);
  if (outcome.kind === 'stopped') return { kind: 'stopped' };
  const read = outcome.kind === 'done' ? outcome.dance : null;
  if (!read || outcomeCoverage(outcome) < MOTION_MIN_COVERAGE) {
    const reason: AttemptReason = read ? 'low_coverage' : reviewReason(outcome);
    // Read before: what was stored stays, and so does its state.
    if (!target.learned) await patientApi(`/dance/learn-attempts/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, title: find.title, status: 'review', reason, coverage: outcomeCoverage(outcome), checks: session.lastChecks ?? undefined } }, hooks.isOn, hooks.away);
    await noBetter();
    return { kind: 'failed', reason };
  }
  const score = outcomeScore(outcome) ?? 0;
  // D-151: moves read the earlier way give way to any reading good enough for visitors, also one scoring a little less.
  // D-160: so they do to those of the person the operator pressed.
  const needed = target.score !== null && (pick || again || learnedOutdated(target.learned?.quality)) ? Math.min(target.score, PUBLISH_SCORE) : target.score;
  if (needed !== null && score < needed) {
    await noBetter();
    return { kind: 'worse', score, before: target.score ?? needed };
  }
  const saved = await patientApi<LearnedSummary & { upgrade?: LearnedUpgradeView }>(`/dance/learned/${find.danceVideoId}`, { method: 'PUT', body: { document: encodeLearned(read), title: find.title, songVideoIds: song.songVideoId ? [song.songVideoId] : [] } }, hooks.isOn, hooks.away);
  if (saved.upgrade?.status === 'merged') return { kind: 'merged' };
  // D-157: looked through at once, also when nobody opens it.
  if (!motionDone(target)) {
    const seen = reviewDance(read, []);
    const now = findProblems({ ...target, learned: saved, attempt: null }, seen).map((one) => one.problem);
    await adminApi(`/dance/problems/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, found: now, looked: lookedFor(seen) } }).catch(() => undefined);
  }
  return { kind: 'stored', score };
}
