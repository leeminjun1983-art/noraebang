import type { Running } from './board';
import { dutiesOf, type Duty } from './duty';
import { guessToHear, type DanceFind, type FindSong } from './finds';
import { motionItems } from './motion';
import type { LearnAttempt, LearnedSummary, SongLinkView } from './types';

/**
 * D-200 — follows a dance song through the factory without a browser or searches: each duty is
 * done, well or badly, and the shared judgement is asked again, until visitors have the song or
 * every way was tried. A song that nobody takes, or that goes round in circles, is found before it
 * happens on the live site. Used by the tests, by `scripts/factory-trace.ts` (before a deployment) and by the server
 * itself every day (D-203).
 */
export interface FactoryState {
  song: FindSong;
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
}
/** Whether the step of that number goes well. */
export type Luck = (step: number) => boolean;
export const good: Luck = () => true;
export const bad: Luck = () => false;
/** All well, all badly, and mixtures of both, always the same. */
export const LUCK: readonly Luck[] = [good, bad, ...[0b01, 0b10, 0b0011, 0b1100, 0b011, 0b101, 0b00101101].map((bits, index) => (step: number) => ((bits >> step % [2, 2, 4, 4, 3, 3, 8][index]!) & 1) === 1)];
export interface TraceEnd {
  /** done: visitors have it, with nothing left to do. asked: the operator is asked, as every way was tried. lost: nobody has it. circle: it never ends. */
  end: 'done' | 'asked' | 'lost' | 'circle';
  steps: string[];
}

const STEPS_MAX = 150;
/** Searches the server makes for a song before the operator is asked: each of its ways brings the same videos again. */
const WAYS = 2;
const seen = (alone: boolean) => ({ pictures: 36, one: alone ? 1 : 0.3, many: alone ? 0 : 0.7, none: 0, dancers: alone ? 1 : 4, body: 0.9, height: 0.6, light: 120, contrast: 60, front: 0.9, diagonal: 0.1, side: 0, covered: 0, sharp: 6, pixelsW: 1280, pixelsH: 720, cutsPerMin: 0, seconds: 60 }) as unknown as NonNullable<DanceFind['checks']>;
const quality = { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, cutsPerMin: 0, reader: 99 } as unknown as LearnedSummary['quality'];
const video = (danceVideoId: string, kind: DanceFind['kind'], more: Partial<DanceFind> = {}): DanceFind => ({ danceVideoId, kind, title: '', channelTitle: '', durationSec: 200, fit: 'fits', mirrored: false, group: false, partial: false, duplicate: false, single: false, offsetSec: 0, sections: [], sound: '', verdict: '', byProgram: false, reasons: [], note: '', solo: null, look: null, checks: null, ...more });

/** The state after the duty was done, well or badly. */
function after(state: FactoryState, duty: Duty, well: boolean, n: number): FactoryState {
  const { song } = state;
  const id = duty.videoId;
  const change = (more: Partial<DanceFind>): FactoryState => ({ ...state, song: { ...song, finds: song.finds.map((find) => (find.danceVideoId === id ? { ...find, ...more } : find)) } });
  const add = (find: DanceFind): FactoryState => ({ ...state, song: { ...song, finds: [...song.finds, find] } });
  switch (duty.step) {
    case 'karaoke':
      return { ...state, song: { ...song, playable: true, ordinary: true, karaoke: { state: 'pass', why: 'maker' } } };
    case 'dance':
    case 'solo':
      return add(video(`new-${n}`, 'dance'));
    case 'find_mv': {
      const looked = { ...state, song: { ...song, mvLooked: true } };
      return well ? { ...looked, song: { ...looked.song, finds: [...song.finds, video(`film-${n}`, 'mv')] } } : looked;
    }
    case 'look':
      return change(well ? { look: '', checks: seen(true) } : { look: 'not_solo', checks: seen(false) });
    case 'time':
    case 'watch':
      return change(well ? { sound: 'sure', verdict: 'use', byProgram: true } : { sound: 'none' });
    case 'time_mv':
      return change(well ? { sound: 'sure', verdict: 'use', byProgram: true } : { sound: 'guess', verdict: song.finds.find((find) => find.danceVideoId === id)?.sound === 'guess' ? 'use' : '', byProgram: true });
    case 'hear':
      // D-216: its music video with it.
      return { ...state, song: { ...song, finds: song.finds.map((find) => (guessToHear(find) ? { ...find, heardWhole: true, ...(well ? { sound: 'sure' as const } : {}) } : find)) } };
    case 'scan': {
      const sent = change({ solo: true });
      // Turned down before, and no better now: said so (`noBetter` in apps/admin/src/lib/learn/scan.ts), not scanned over and over.
      const down = (state.links[id] ?? []).some((link) => link.songVideoId === song.songVideoId && link.review === 'scan');
      if (!well && down) return { ...sent, links: { ...state.links, [id]: state.links[id]!.map((link) => (link.songVideoId === song.songVideoId ? { ...link, review: 'poor' as const } : link)) } };
      const attempts = state.attempts.filter((entry) => entry.danceVideoId !== id);
      const learned = state.learned.filter((entry) => entry.danceVideoId !== id);
      const links = { ...state.links, [id]: [{ songVideoId: song.songVideoId, auto: true, title: '', timingConfirmed: false, review: '' as const }] };
      if (!well) return { ...sent, learned, attempts: [...attempts, { danceVideoId: id, songVideoId: song.songVideoId, title: '', status: 'review', reason: 'low_score', coverage: 0, triedAt: '' }] };
      return { ...sent, attempts, links, learned: [...learned, { danceVideoId: id, title: '', seconds: 200, coverage: 1, learnedAt: '', quality }] };
    }
    case 'renew':
      // No better: laid aside (`tried`), and visitors keep the earlier one.
      return well ? { ...state, learned: state.learned.map((entry) => (entry.danceVideoId === id ? { ...entry, quality } : entry)) } : change({ aside: true });
    case 'finish':
      return { ...change({ verdict: 'use', ...(song.finds.find((find) => find.danceVideoId === id)?.verdict === 'use' ? {} : { byProgram: true }) }), links: { ...state.links, [id]: [{ songVideoId: song.songVideoId, auto: true, title: '', timingConfirmed: true, review: 'wait' }] } };
    default:
      return state;
  }
}

export function traceSong(start: FactoryState, luck: Luck, putOff = false): TraceEnd {
  let state = start;
  const steps: string[] = [];
  let searches = 0;
  for (let n = 0; n < STEPS_MAX; n += 1) {
    const own = motionItems([state.song], state.learned, state.links, state.attempts).filter((item) => item.song.songVideoId === state.song.songVideoId);
    const [duty] = dutiesOf(state.song, own, { putOff });
    if (!duty) return { end: own.some((item) => item.state === 'shown') ? 'done' : 'lost', steps };
    steps.push(`${duty.who}:${duty.step}${duty.videoId ? ` ${duty.videoId}` : ''}`);
    if (duty.who === 'person') return { end: 'asked', steps };
    const well = luck(n);
    if (duty.step === 'karaoke' || duty.step === 'dance' || duty.step === 'solo') {
      searches += 1;
      if (!well || searches > WAYS) {
        if (searches >= WAYS) return { end: 'asked', steps };
        continue;
      }
    }
    state = after(state, duty, well, n);
  }
  return { end: 'circle', steps };
}

/** What is wrong with one real song: each kind of luck is tried on it. Empty: it reaches its end. */
export function songFaults(state: FactoryState, putOff = false): string[] {
  const name = state.song.title || state.song.songVideoId;
  const wrong: string[] = [];
  for (const [index, luck] of LUCK.entries()) {
    const { end, steps } = traceSong(state, luck, putOff);
    if (end === 'lost' && steps.length === 0) return [`${name}: nobody has it`];
    if (end === 'lost' || end === 'circle' || (luck === good && end !== 'done' && !putOff)) wrong.push(`${name}: ${end} (run ${index}): ${steps.slice(-6).join(' > ')}`);
  }
  return wrong;
}

/** D-201: following the songs supposes that everybody does their part. Here is what the clock and the windows really did. */
export function liveFaults(songs: readonly FindSong[], asides: ReadonlyArray<{ songVideoId: string; danceVideoId: string; step: string }>, running: readonly Running[]): string[] {
  const wrong: string[] = [];
  for (const { songVideoId, danceVideoId, step } of asides) {
    const find = songs.find((song) => song.songVideoId === songVideoId)?.finds.find((one) => one.danceVideoId === danceVideoId);
    if (step === 'look' && find && find.look === null && !find.checks) wrong.push(`${songVideoId}/${danceVideoId}: laid aside, and nobody ever looked at it`);
  }
  for (const one of running) if (one.old && !one.renews) wrong.push(`the window that works at "${one.step}" was opened before the last change of the program`);
  return wrong;
}
