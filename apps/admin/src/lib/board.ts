import { guessToScan, isUnfit, nextToLook, nextToTime, type FindSong } from './learn/finds';
import { motionItems, motionNext, type MotionItem } from './learn/motion';
import type { WorkItem } from './learn/work';
import { unsure, type MapSources, type MapTone } from './map';

/**
 * D-164 — the site map drawn as a factory: every dance song is at one step of the line, or through
 * all of them. Pure, made from what the site map reads; nothing here says that a program runs now.
 */
type Text = [string, string];

/** The machines of the line, in order. Behind the last one visitors have the song. */
export const STEPS = ['karaoke', 'dance', 'timing', 'scan', 'check'] as const;
export type StepId = (typeof STEPS)[number];
/** Why a song is still at a step: it is stuck, the operator is to look, or its turn is to come. */
export type Hold = 'stuck' | 'you' | 'waiting';
export const HOLDS: readonly Hold[] = ['stuck', 'you', 'waiting'];

export interface HeldSong {
  id: string;
  name: string;
  hold: Hold;
  text: Text;
  /** The screen, and the song on it, where it is dealt with. */
  href: string;
}
export interface Station {
  id: StepId;
  title: Text;
  href: string;
  /** Songs that are through this step. */
  passed: number;
  held: HeldSong[];
  tone: MapTone;
}
export interface FactoryLine {
  stations: Station[];
  /** Titles of the songs that visitors have. */
  finished: string[];
  total: number;
}

const TITLES: Record<StepId, Text> = { karaoke: ['노래방 영상', 'Karaoke video'], dance: ['안무 영상', 'Dance video'], timing: ['시간 맞추기', 'Timing'], scan: ['모션 스캔', 'Motion scan'], check: ['모션 검사', 'Motion check'] };
const HREFS: Record<StepId, string> = { karaoke: '#/dance-videos/check', dance: '#/dance-videos', timing: '#/dance-videos/check', scan: '#/dance', check: '#/dance' };
/** The machines without their songs: shown when these could not be read. */
export const EMPTY_STATIONS: readonly Station[] = STEPS.map((id) => ({ id, title: TITLES[id], href: HREFS[id], passed: 0, held: [], tone: 'neutral' }));

type Place = { at: StepId; hold: Hold; text: Text; item?: MotionItem } | null;

/** Where the song is; null: visitors have it. */
function placeOf(song: FindSong, items: readonly MotionItem[], work: WorkItem | undefined): Place {
  if (!song.playable) return { at: 'karaoke', hold: 'stuck', text: ['재생 안 됨', 'does not play'] };
  if (items.some((item) => item.state === 'shown')) return null;

  const dances = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find));
  const reason = work?.status === 'held' ? work.reason : '';
  if (dances.length === 0 && items.length === 0) {
    return reason === 'no_dance' || reason === 'no_solo' ? { at: 'dance', hold: 'you', text: ['못 찾음', 'not found'] } : { at: 'dance', hold: 'waiting', text: ['찾을 차례', 'to be found'] };
  }

  const hears: Place = { at: 'timing', hold: 'you', text: ['듣고 O·X', 'hear it, O or X'] };
  // D-167: one with a guessed start goes on to its scan; whether it fits is heard at the end.
  const guess = guessToScan(song);
  if (!guess && !dances.some((find) => find.verdict === 'use')) {
    // As the menu counts it: one that only a person can judge is for the operator, also when others wait.
    const listen = reason === 'check' || reason === 'timing' || dances.some(unsure) || nextToTime({ ...song, finds: dances }) === null;
    return listen ? hears : { at: 'timing', hold: 'waiting', text: ['맞출 차례', 'to be timed'] };
  }

  // The video that is furthest along speaks for the song.
  const next = (...wanted: Array<ReturnType<typeof motionNext>>) => items.find((item) => wanted.includes(motionNext(item)));
  const finish = next('finish');
  if (finish) return { at: 'check', hold: 'you', text: ['보고 O 누르기', 'look, press O'], item: finish };
  const timing = next('timing', 'song');
  if (timing) return { ...hears, item: undefined };
  const again = next('rescan');
  if (again) return { at: 'scan', hold: 'stuck', text: again.state === 'failed' ? ['동작 못 읽음', 'moves not read'] : ['다시 스캔 필요', 'scan it again'], item: again };
  const scan = next('scan');
  if (scan) return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'], item: scan };
  if (guess) return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'] };
  return reason === 'no_solo' || nextToLook(song) === null
    ? { at: 'scan', hold: 'you', text: ['1인 안무 없음', 'no dance of one'] }
    : { at: 'scan', hold: 'waiting', text: ['1인 안무 찾을 차례', 'one dancer to be found'] };
}

/** null when something it is made from could not be read. */
export function factoryLine({ finds, learned, links, attempts, work }: MapSources): FactoryLine | null {
  if (!finds || !learned || !links || !attempts) return null;
  const items = motionItems(finds, learned, links, attempts);
  const songs = new Map(finds.map((song) => [song.songVideoId, song]));
  // Read by the automatic scan, without being on the list of 안무영상검수.
  for (const item of items) if (item.song.songVideoId && !songs.has(item.song.songVideoId)) songs.set(item.song.songVideoId, { ...item.song, finds: [item.find] });

  const held: Record<StepId, HeldSong[]> = { karaoke: [], dance: [], timing: [], scan: [], check: [] };
  const finished: string[] = [];
  for (const song of songs.values()) {
    const id = song.songVideoId;
    const place = placeOf(song, items.filter((item) => item.song.songVideoId === id), work?.items.find((item) => item.songVideoId === id));
    const name = song.title || id;
    if (!place) finished.push(name);
    else {
      const to = place.item ? ['dance', id, place.item.find.danceVideoId] : ['dance-videos', 'check', id, 'dance'];
      held[place.at].push({ id, name, hold: place.hold, text: place.text, href: `#/${to.map(encodeURIComponent).join('/')}` });
    }
  }
  let left = songs.size;
  const stations = STEPS.map((id): Station => {
    const here = held[id].sort((a, b) => HOLDS.indexOf(a.hold) - HOLDS.indexOf(b.hold));
    left -= here.length;
    const tone: MapTone = here[0] ? ({ stuck: 'danger', you: 'warning', waiting: 'primary' } as const)[here[0].hold] : left > 0 ? 'success' : 'neutral';
    return { id, title: TITLES[id], href: HREFS[id], passed: left, held: here, tone };
  });
  return { stations, finished, total: songs.size };
}

/** How full the tank of a step before the line is, 0 to 1; null when nothing is counted there. */
export function tankLevel(id: string, { search, review, work, finds }: MapSources): number | null {
  const share = (part: number, all: number) => (all > 0 ? Math.min(1, Math.max(0, part / all)) : 0);
  if (id === 'search' && search) return 1 - share(search.unitsToday, search.dailyUnitBudget);
  if (id === 'review' && review) return share(review.totals.verified, review.totals.verified + review.totals.unverified);
  if (id === 'work' && work) return share(work.items.filter((item) => item.done).length, work.items.length);
  if (id === 'mv' && finds) {
    const playable = finds.filter((song) => song.playable);
    return share(playable.filter((song) => song.finds.some((find) => find.kind === 'mv' && find.verdict === 'use')).length, playable.length);
  }
  return null;
}
