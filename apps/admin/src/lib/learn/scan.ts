import { encodeLearned, neededScore, reviewDance, whoDances, type FeetSeen, type FollowTrack, type Pose } from '@gk/dance-coach';
import { adminApi, patientApi } from '../api';
import { outcomeCoverage, outcomeScore, renewAim, reviewReason } from './choose';
import { isMirroredVideo } from './mirrored';
import { MOTION_MIN_COVERAGE, readAgain, type AttemptReason, type LearnedSummary, type LearnedUpgradeView, type LearnProgress, type MotionItem } from '@gk/dance-board';
import { findProblems, lookedFor } from './problems';
import { readDance } from './read';
import { takeStopped } from './resume';
import { logScan } from './scan-log';
import type { FollowOptions, LearnSession } from './session';

/** What came of one scan: `worse` than the one before, which was kept; `merged` into the same dance of another video. */
export type ScanResult = { kind: 'stopped'; /** D-189: the score the whole readings before the stop reached, when they were stored. */ score?: number } | { kind: 'failed'; reason: AttemptReason } | { kind: 'worse'; score: number; before: number } | { kind: 'merged' } | { kind: 'stored'; score: number };

export interface ScanHooks {
  isOn: () => boolean;
  progress: (progress: LearnProgress) => void;
  pose: (pose: Pose | null, feet?: FeetSeen | null) => void;
  /** Read once more, slower. */
  again: (rate: number, pass: number, score: number | null) => void;
  /** D-190: the operator passed the video over: nothing of it is kept. */
  passed?: () => boolean;
  /** D-170: the server cannot be reached; what was read is kept and sent again. */
  away?: (waiting: boolean) => void;
}

export interface ScanOptions {
  slow?: Array<{ fromSec: number; toSec: number }>;
  /** D-160: whom to follow is asked. */
  pick?: boolean;
  track?: FollowTrack | null;
  ask?: FollowOptions['ask'];
}

/** Reads the moves of one dance video and stores what came out; for 댄스모션검수 and for the work on one song (D-165). */
export async function scanItem(session: LearnSession, target: MotionItem, options: ScanOptions, hooks: ScanHooks): Promise<ScanResult> {
  const { song, find } = target;
  const log = logScan(song.songVideoId, find.danceVideoId, find.title);
  try {
    const result = await scanAndStore(session, target, options, {
      ...hooks,
      progress: (progress) => {
        log.progress(progress);
        hooks.progress(progress);
      },
      again: (rate, pass, score) => {
        log.again(pass, score);
        hooks.again(rate, pass, score);
      },
    });
    // On the list before the next thing is shown.
    await log.end(result.kind, 'score' in result ? (result.score ?? null) : null, result.kind === 'failed' ? result.reason : hooks.passed?.() ? 'passed' : '');
    return result;
  } catch (error) {
    void log.end('stopped', null, 'error');
    throw error;
  }
}

async function scanAndStore(session: LearnSession, target: MotionItem, options: ScanOptions, hooks: ScanHooks): Promise<ScanResult> {
  const { song, find } = target;
  const { slow = [], pick = false, track, ask } = options;
  const mirrored = target.sent ? find.mirrored : await isMirroredVideo(find.danceVideoId);
  // D-181: turned down by the operator: any scan good enough takes its place, and one try is told apart from none.
  const again = target.link?.review === 'scan';
  // D-240: read again the right way, and no better: that was its one more try.
  const noBetter = () => (again || (target.state === 'check' && target.learned !== null && readAgain(target)) ? patientApi(`/dance/learned/${find.danceVideoId}/songs/${song.songVideoId}/review`, { method: 'POST', body: { answer: 'poor' } }, hooks.isOn, hooks.away) : Promise.resolve());
  // D-240: how many dance was told by the look; here it is only used.
  const who = whoDances(find);
  const outcome = await readDance(session, find.danceVideoId, { mirrored, slow, follow: track && ask ? { track, ask } : undefined, crowd: !(track && ask) && (who === 'several' || (who === 'unknown' && find.group)), alone: who === 'one', aim: pick || again ? null : renewAim(target.score, target.learned?.quality) }, hooks);
  if (hooks.passed?.()) {
    takeStopped(find.danceVideoId);
    return { kind: 'stopped' };
  }
  if (outcome.kind === 'stopped') {
    // D-189: the whole readings before the stop are not lost.
    const dance = outcome.best?.kind === 'done' && outcomeCoverage(outcome.best) >= MOTION_MIN_COVERAGE ? outcome.best.dance : null;
    const reached = outcome.best ? outcomeScore(outcome.best) : null;
    if (!dance || reached === null || again || (target.score !== null && reached <= target.score)) return { kind: 'stopped' };
    const kept = await adminApi(`/dance/learned/${find.danceVideoId}`, { method: 'PUT', body: { document: encodeLearned(dance), title: find.title, songVideoIds: song.songVideoId ? [song.songVideoId] : [] } }).then(() => true, () => false);
    return kept ? { kind: 'stopped', score: reached } : { kind: 'stopped' };
  }
  const read = outcome.kind === 'done' ? outcome.dance : null;
  if (!read || outcomeCoverage(outcome) < MOTION_MIN_COVERAGE) {
    const reason: AttemptReason = read ? 'low_coverage' : reviewReason(outcome);
    // Read before: what was stored stays, and so does its state.
    if (!target.learned) await patientApi(`/dance/learn-attempts/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, title: find.title, status: 'review', reason, coverage: outcomeCoverage(outcome), checks: session.lastChecks ?? undefined } }, hooks.isOn, hooks.away);
    await noBetter();
    return { kind: 'failed', reason };
  }
  const score = outcomeScore(outcome) ?? 0;
  // D-151: moves read the earlier way give way to a reading that scores a little less (D-220: only a little).
  // D-160: those of the person the operator pressed need only be good enough for visitors.
  const needed = neededScore(target.score, target.learned?.quality, pick || again);
  if (needed !== null && score < needed) {
    await noBetter();
    return { kind: 'worse', score, before: target.score ?? needed };
  }
  const saved = await patientApi<LearnedSummary & { upgrade?: LearnedUpgradeView; kept?: boolean }>(`/dance/learned/${find.danceVideoId}`, { method: 'PUT', body: { document: encodeLearned(read), title: find.title, songVideoIds: song.songVideoId ? [song.songVideoId] : [] } }, hooks.isOn, hooks.away);
  // D-221: another window stored a better one meanwhile, and the server kept that.
  if (saved.kept) return { kind: 'worse', score, before: target.score ?? score };
  if (saved.upgrade?.status === 'merged') return { kind: 'merged' };
  // D-157: looked through at once, also when nobody opens it (D-214: and one that visitors have: what was said of the earlier scan counts no more).
  const seen = reviewDance(read, []);
  const now = findProblems({ ...target, learned: saved, attempt: null }, seen).map((one) => one.problem);
  await adminApi(`/dance/problems/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, found: now, looked: lookedFor(seen) } }).catch(() => undefined);
  return { kind: 'stored', score };
}
