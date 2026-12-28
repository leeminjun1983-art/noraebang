/**
 * D-200 — follows every real dance song of the live site to its end with the program as it is here,
 * before it is deployed (read only; nothing is searched or changed).
 *
 *   REPORT_KEY=... npx tsx scripts/factory-trace.ts [address]
 *
 * Behind a proxy: NODE_USE_ENV_PROXY=1.
 *
 * Ends with an error when a song would belong to nobody or go round in circles, or (D-201) when
 * the live site laid a video aside that nobody looked at, or runs in a window with an old page.
 */
import { dutiesOf, itemsOf, motionItems, type FindSong, type LearnAttempt, type LearnedSummary, type SongLinkView } from '@gk/dance-board';
import { good, LUCK, traceSong } from './lib/factory-trace';

interface Report {
  build: { gitSha?: string };
  songs: FindSong[];
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
  /** From D-200 on. */
  duties?: Array<{ songVideoId: string; who: string; step: string; since: string }>;
  asides?: Array<{ songVideoId: string; danceVideoId: string; step: string }>;
  /** From D-201 on: the windows that work now. */
  running?: Array<{ step: string; name: string; old?: boolean }>;
}

const base = (process.argv[2] ?? 'https://noraebang.onrender.com').replace(/\/$/, '');
// The key may be put in on the way (a network secret), so a missing one is no error here.
const response = await fetch(`${base}/api/report/dance`, { headers: { authorization: `Bearer ${process.env.REPORT_KEY ?? 'unset'}` } });
if (!response.ok) throw new Error(`HTTP ${response.status} (404: no key set on the server, 401: wrong key)`);
const report = (await response.json()) as Report;

const items = motionItems(report.songs, report.learned, report.links, report.attempts);
const now = new Map<string, string[]>();
const wrong: string[] = [];
for (const song of report.songs) {
  const own = itemsOf(items, song.songVideoId);
  const [duty] = dutiesOf(song, own);
  const key = duty ? `${duty.who}: ${duty.step}` : 'nothing left';
  const since = report.duties?.find((entry) => entry.songVideoId === song.songVideoId)?.since;
  now.set(key, [...(now.get(key) ?? []), `${song.title || song.songVideoId}${since ? ` (since ${since.slice(0, 16)})` : ''}`]);
  if (!duty && !own.some((item) => item.state === 'shown')) wrong.push(`${song.title}: nobody has it`);
  for (const [index, luck] of LUCK.entries()) {
    const { end, steps } = traceSong({ song, learned: report.learned, links: report.links, attempts: report.attempts }, luck);
    if (end === 'lost' || end === 'circle' || (luck === good && end !== 'done')) wrong.push(`${song.title}: ${end} (run ${index}): ${steps.slice(-6).join(' > ')}`);
  }
}
console.log(`${base} ${report.build.gitSha?.slice(0, 7) ?? ''}: ${report.songs.length} songs`);
for (const [key, songs] of now) console.log(`\n${key} (${songs.length})\n    ${songs.join('\n    ')}`);
if (report.asides?.length) console.log(`\nlaid aside: ${report.asides.map((one) => `${one.songVideoId}/${one.danceVideoId} (${one.step})`).join(', ')}`);
// D-201: following the songs supposes that everybody does their part; what the clock did on the live site is looked at too.
for (const { songVideoId, danceVideoId, step } of report.asides ?? []) {
  const find = report.songs.find((song) => song.songVideoId === songVideoId)?.finds.find((one) => one.danceVideoId === danceVideoId);
  if (step === 'look' && find && find.look === null && !find.checks) wrong.push(`${songVideoId}/${danceVideoId}: laid aside, and nobody ever looked at it`);
}
for (const one of report.running ?? []) if (one.old) wrong.push(`the window that works at "${one.step}" was opened before the last change of the program`);
console.log(wrong.length === 0 ? '\nEvery song reaches its end.' : `\n${wrong.length} wrong:\n    ${wrong.join('\n    ')}`);
process.exitCode = wrong.length === 0 ? 0 : 1;
