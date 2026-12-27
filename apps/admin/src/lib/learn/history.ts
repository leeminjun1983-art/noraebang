import { PUBLISH_SCORE } from '@gk/dance-coach';
import type { FindSong } from './finds';
import { motionDone, motionItems, motionNext } from './motion';
import type { ScanRun } from './scan-log';
import type { AttemptReason, LearnAttempt, LearnedSummary, SongLinkView } from './types';

/**
 * D-189 — what became of a scanned video:
 *  done     visitors have its moves
 *  low      its score is too low
 *  spare    one verse or a short: not used
 *  waits    scored well; the song has another dance, or its start or song is not known yet
 *  failed   nothing usable came out (`reason`)
 *  running  is being scanned now
 *  stopped  stopped before anything was stored
 *  passed   passed over by the operator (D-190)
 */
export type ScanEnd = 'done' | 'low' | 'spare' | 'waits' | 'failed' | 'running' | 'stopped' | 'passed';
export interface ScanRow {
  key: string;
  songVideoId: string;
  danceVideoId: string;
  song: string;
  dance: string;
  end: ScanEnd;
  score: number | null;
  reason: AttemptReason | null;
  /** When it was scanned last. */
  at: string;
  /** Its last scan, when that did not end by itself: how far it came. */
  cut: { pass: number; seconds: number } | null;
}
interface Read {
  learned: readonly LearnedSummary[];
  links: Readonly<Record<string, readonly SongLinkView[]>>;
  attempts: readonly LearnAttempt[];
  scans: readonly ScanRun[];
}
/** A scan that has not told how far it is for this long has no page any more. */
const SILENT_MS = 3 * 60_000;

/** Every video scanned so far, the last one first; `scans`: newest first. */
export function scanRows(songs: readonly FindSong[], read: Read, now = Date.now()): ScanRow[] {
  const lastRun = (danceVideoId: string) => read.scans.find((run) => run.danceVideoId === danceVideoId);
  const cutOf = (run: ScanRun | undefined) => (run && (run.result === 'stopped' || run.result === 'running') ? { pass: run.pass, seconds: run.seconds } : null);
  const runs = (run: ScanRun | undefined) => run?.result === 'running' && now - Date.parse(run.updatedAt) < SILENT_MS;
  const rows = motionItems(songs, read.learned, read.links, read.attempts).flatMap((item): ScanRow[] => {
    if (!item.learned && !item.attempt) return [];
    const run = lastRun(item.find.danceVideoId);
    const end: ScanEnd = runs(run) ? 'running' : motionDone(item) ? 'done' : item.state === 'failed' ? 'failed' : item.score === null || item.score < PUBLISH_SCORE ? 'low' : motionNext(item) === 'spare' ? 'spare' : 'waits';
    const at = [run?.updatedAt, item.learned?.learnedAt, item.attempt?.triedAt].filter((time): time is string => !!time).sort().at(-1) ?? '';
    return [{ key: item.key, songVideoId: item.song.songVideoId, danceVideoId: item.find.danceVideoId, song: item.song.title || run?.songTitle || '', dance: item.find.title || item.learned?.title || item.find.danceVideoId, end, score: item.score ?? run?.score ?? null, reason: item.attempt?.reason ?? null, at, cut: cutOf(run) }];
  });
  const known = new Set(rows.map((row) => row.danceVideoId));
  for (const run of read.scans) {
    // Only what left nothing else behind: stopped, or its page closed.
    if (known.has(run.danceVideoId) || (run.result !== 'stopped' && run.result !== 'running')) continue;
    known.add(run.danceVideoId);
    const passed = run.reason === 'passed' || songs.some((song) => song.songVideoId === run.songVideoId && song.finds.some((find) => find.danceVideoId === run.danceVideoId && find.verdict === 'drop'));
    rows.push({ key: `run ${run.id}`, songVideoId: run.songVideoId, danceVideoId: run.danceVideoId, song: songs.find((song) => song.songVideoId === run.songVideoId)?.title || run.songTitle, dance: run.title || run.danceVideoId, end: runs(run) ? 'running' : passed ? 'passed' : 'stopped', score: null, reason: null, at: run.updatedAt, cut: passed ? null : cutOf(run) });
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}
