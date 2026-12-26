/**
 * D-182 — which scans look wrong, read from the live site without signing in (read only).
 *
 *   REPORT_KEY=... npx tsx scripts/scan-report.ts [address]
 *
 * Lists every scanned dance with what is doubtful about it, the most doubtful first. The pictures
 * of the videos are not kept, so whether a verdict fits what is seen must still be looked at.
 */
import { CHECK_KEYS, checkLevels, PUBLISH_SCORE, scoreOf, type DanceReview } from '@gk/dance-coach';
import type { LearnAttempt } from '../apps/server/src/services/dance-learn-queue';
import type { LearnedSummary } from '../apps/server/src/services/dance-learned';
import type { ProblemBoard } from '../apps/server/src/services/dance-problems';

interface Report {
  build: { gitSha?: string };
  learned: LearnedSummary[];
  attempts: LearnAttempt[];
  problems: ProblemBoard;
}
/** Scans from before the check sheet was put right (D-179) are judged on figures measured the old way. */
const SHEET_FIXED_AT = '2026-12-26T22:16:00Z';

const base = (process.argv[2] ?? 'https://noraebang.onrender.com').replace(/\/$/, '');
const read = async <T>(path: string): Promise<T> => {
  // The key may be put in on the way (a network secret), so a missing one is no error here.
  const response = await fetch(`${base}/api/report/dance${path}`, { headers: { authorization: `Bearer ${process.env.REPORT_KEY ?? 'unset'}` } });
  if (!response.ok) throw new Error(`${path || '/'}: HTTP ${response.status} (404: no key set on the server or video unknown, 401: wrong key)`);
  return (await response.json()) as T;
};
const sheet = (checks: LearnAttempt['checks']) => {
  if (!checks) return [];
  const levels = checkLevels(checks);
  return CHECK_KEYS.filter((key) => levels[key] === 'bad').map((key) => `${key} bad`);
};
const time = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

const report = await read<Report>('');
const rows: Array<{ id: string; title: string; doubts: string[] }> = [];
for (const dance of report.learned.filter((one) => !one.mergedInto)) {
  const doubts = sheet(dance.quality?.checks ?? null);
  const score = scoreOf(dance.coverage, dance.quality)?.score ?? null;
  if (score === null || score < PUBLISH_SCORE) doubts.push(`score ${score ?? 'none'}`);
  if (dance.learnedAt < SHEET_FIXED_AT) doubts.push('scanned before D-179');
  const { review } = await read<{ review: DanceReview }>(`/${dance.danceVideoId}`);
  for (const stretch of review.stretches.filter((one) => one.reasons.length > 0)) doubts.push(`${time(stretch.fromSec)} ${stretch.reasons.join('+')}${stretch.limbs.length ? ` (${stretch.limbs.join(', ')})` : ''}`);
  for (const open of report.problems.open.filter((one) => one.danceVideoId === dance.danceVideoId)) doubts.push(`${open.problem} (${open.by})`);
  rows.push({ id: dance.danceVideoId, title: dance.title, doubts });
  // 30 readings a minute are let through.
  if (report.learned.length > 25) await new Promise((next) => setTimeout(next, 2100));
}
for (const attempt of report.attempts) rows.push({ id: attempt.danceVideoId, title: attempt.title, doubts: [`not kept: ${attempt.reason}`, ...sheet(attempt.checks)] });

rows.sort((a, b) => b.doubts.length - a.doubts.length);
console.log(`${base} ${report.build.gitSha?.slice(0, 7) ?? ''}: ${report.learned.length} scanned, ${report.attempts.length} not kept`);
for (const row of rows) console.log(`${row.id}  ${row.title}\n    ${row.doubts.join(' · ') || 'nothing doubtful'}`);
