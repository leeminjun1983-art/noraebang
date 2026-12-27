import { guessToScan, isUnfit, isUnsent, nextForOne, type FindSong } from './learn/finds';
import { motionItems, motionNext, type MotionItem } from './learn/motion';
import type { WorkItem } from './learn/work';
import type { MapSources, MapTone, RepairState } from './map';

/**
 * D-164 — the site map drawn as a factory: every dance song is at one step of the line, or through
 * all of them. Pure, made from what the site map reads. D-166: a machine runs only while a window says
 * that it works there; else it stands still, and says why.
 */
type Text = [string, string];

/** The machines of the line, in order. Behind the last one visitors have the song. */
export const STEPS = ['karaoke', 'dance', 'timing', 'scan', 'check'] as const;
export type StepId = (typeof STEPS)[number];
/** Why a song is still at a step: it is stuck, the operator is to look, or its turn is to come. */
export type Hold = 'stuck' | 'you' | 'waiting';
export const HOLDS: readonly Hold[] = ['stuck', 'you', 'waiting'];

/** What a machine that stands still waits for. */
type Why = 'searches' | 'changing' | 'finding' | 'no_karaoke' | 'unplayable' | 'unlisted' | 'start' | 'off' | 'not_found' | 'failed' | 'rescan' | 'scan' | 'no_solo' | 'finish' | 'back' | 'several';
/** On the sign of the machine, in two lines. */
const WHY: Record<Why, (n: number) => Sign> = {
  searches: (n) => [[`${n}곡 오후 5시 뒤`, '이어서 함'], [`${n} songs wait`, 'for searches']],
  changing: (n) => [[`${n}곡 서버가`, '영상 바꿀 차례'], [`${n} songs: to be`, 'changed by itself']],
  finding: (n) => [[`${n}곡 서버가`, '안무 찾을 차례'], [`${n} songs: to be`, 'searched by itself']],
  no_karaoke: (n) => [[`${n}곡 재생되는`, '영상 못 찾음'], [`${n} songs: none`, 'that plays']],
  unplayable: (n) => [[`영상 ${n}곡이`, '재생 안 됨'], [`${n} videos`, 'do not play']],
  unlisted: (n) => [[`${n}곡이 작업`, '목록에 없음'], [`${n} songs not on`, 'the work list']],
  start: (n) => [[`${n}곡 작업 시작`, '눌러야 함'], [`${n} songs wait`, 'for "Start"']],
  off: (n) => [[`${n}곡 직접`, '미뤄 둠'], [`${n} songs put`, 'off by you']],
  not_found: (n) => [[`${n}곡 안무`, '영상 못 찾음'], [`${n} songs: no`, 'dance found']],
  failed: (n) => [[`${n}곡 동작을`, '읽지 못함'], [`${n} songs: moves`, 'not read']],
  rescan: (n) => [[`${n}곡 다시`, '스캔해야 함'], [`${n} songs to`, 'scan again']],
  scan: (n) => [[`${n}곡 스캔`, '눌러야 함'], [`${n} songs wait`, 'for "Scan"']],
  no_solo: (n) => [[`${n}곡 혼자 추는`, '영상이 없음'], [`${n} songs: no`, 'solo dance']],
  several: (n) => [[`${n}곡 기다림`, '이유 여러 가지'], [`${n} songs wait,`, 'several reasons']],
  finish: (n) => [[`${n}곡 저절로`, '완료할 차례'], [`${n} songs: to be`, 'finished by itself']],
  back: (n) => [[`${n}곡 직접`, '손님에게서 내림'], [`${n} songs taken`, 'back by you']],
};
/** [Korean, English], two lines each. */
export type Sign = [ko: Text, en: Text];

export interface HeldSong {
  id: string;
  name: string;
  hold: Hold;
  text: Text;
  why: Why;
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
  /** running: a program works here now. stopped: songs are here and nothing moves them. idle: no song is here. */
  state: 'running' | 'stopped' | 'idle' | 'unread';
  /** The song worked on ('' when not known). */
  now: string;
  /** Why it stands still. */
  sign: Sign | null;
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
export const EMPTY_STATIONS: readonly Station[] = STEPS.map((id) => ({ id, title: TITLES[id], href: HREFS[id], passed: 0, held: [], tone: 'neutral', state: 'unread', now: '', sign: [['상태를', '불러오지 못함'], ['Not read', '']] }));

type Place = { at: StepId; hold: Hold; text: Text; why: Why; item?: MotionItem } | null;

/** Where the song is; null: visitors have it. */
function placeOf(song: FindSong, items: readonly MotionItem[], work: WorkItem | undefined, listed: boolean, repair: RepairState | undefined): Place {
  // D-170: the day's searches come back at midnight Pacific time: 17:00 in Korea, 16:00 in summer.
  if (repair === 'no_searches') return { at: song.playable ? (song.finds.some((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find)) ? 'scan' : 'dance') : 'karaoke', hold: 'waiting', text: song.playable ? ['오후 5시 뒤에 이어서 찾음', 'searched on once there are searches'] : ['재생 안 돼 바꿀 차례 (오후 5시 뒤)', 'does not play: changed once there are searches'], why: 'searches' };
  // D-168: what the server puts right by itself waits for its turn; what it could not is for the operator.
  if (!song.playable && repair === 'queued') return { at: 'karaoke', hold: 'waiting', text: ['재생 안 돼 바꿀 차례', 'does not play: to be changed'], why: 'changing' };
  if (!song.playable && repair === 'given_up') return { at: 'karaoke', hold: 'you', text: ['재생되는 영상 못 찾음, 링크 필요', 'none that plays was found: paste a link'], why: 'no_karaoke' };
  if (!song.playable) return { at: 'karaoke', hold: 'stuck', text: ['재생 안 됨', 'does not play'], why: 'unplayable' };
  if (items.some((item) => item.state === 'shown')) return null;

  const dances = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find));
  const reason = work?.status === 'held' ? work.reason : '';
  if (dances.length === 0 && items.length === 0) {
    if (reason === 'operator') return { at: 'dance', hold: 'you', text: ['직접 미뤄 둠', 'put off by you'], why: 'off' };
    if (repair === 'queued') return { at: 'dance', hold: 'waiting', text: ['자동으로 찾을 차례', 'to be searched by itself'], why: 'finding' };
    if (repair === 'given_up') return { at: 'dance', hold: 'you', text: ['안무 영상 못 찾음, 링크 필요', 'no dance found: paste a link'], why: 'not_found' };
    return reason === 'no_dance' || reason === 'no_solo' ? { at: 'dance', hold: 'you', text: ['못 찾음', 'not found'], why: 'not_found' } : { at: 'dance', hold: 'waiting', text: listed ? ['찾을 차례', 'to be found'] : ['작업 목록에 없음', 'not on the work list'], why: listed ? 'start' : 'unlisted' };
  }

  // The video that is furthest along speaks for the song.
  const next = (...wanted: Array<ReturnType<typeof motionNext>>) => items.find((item) => wanted.includes(motionNext(item)));
  // D-181: the server finishes it within minutes, unless a person took it back.
  const finish = next('finish');
  if (finish) return finish.link?.review === 'back' ? { at: 'check', hold: 'you', text: ['직접 손님에게서 내림', 'taken back by you'], why: 'back', item: finish } : { at: 'check', hold: 'waiting', text: ['저절로 완료할 차례', 'to be finished by itself'], why: 'finish', item: finish };
  // D-187: what the server looks for by itself, or could not find, is said before what did not come out well.
  const sought: Place =
    repair === 'queued' ? { at: 'scan', hold: 'waiting', text: ['다른 1인 안무 자동으로 찾을 차례', 'another solo dance to be searched by itself'], why: 'finding' } : repair === 'given_up' ? { at: 'scan', hold: 'you', text: ['쓸 수 있는 1인 안무 못 찾음, 링크 필요', 'no solo dance that does was found: paste a link'], why: 'no_solo' } : null;
  const again = next('rescan');
  // D-181: turned down in 완성된 댄스곡; "작업 시작" scans it again.
  if (again?.link?.review === 'scan') return { at: 'scan', hold: 'waiting', text: ['반려함, 다시 스캔할 차례', 'turned down: to be scanned again'], why: 'start', item: again };
  const scan = next('scan');
  if (scan) return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'], why: 'scan', item: scan };
  if (song.finds.some((find) => isUnsent(find) && find !== again?.find) || guessToScan(song, new Set(again ? [again.find.danceVideoId] : []))) return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'], why: 'start' };
  if (sought) return sought;
  // Looked at and timed by the program once "작업 시작" is pressed: nobody has to hear it (D-187).
  if (nextForOne(song, new Set(again ? [again.find.danceVideoId] : []))?.find.kind === 'dance') return { at: 'timing', hold: 'waiting', text: ['맞출 차례', 'to be timed'], why: 'start' };
  if (again) return { at: 'scan', hold: 'stuck', text: again.state === 'failed' ? ['동작 못 읽음', 'moves not read'] : ['다시 스캔 필요', 'scan it again'], why: again.state === 'failed' ? 'failed' : 'rescan', item: again };
  if (reason === 'operator') return { at: 'dance', hold: 'you', text: ['직접 미뤄 둠', 'put off by you'], why: 'off' };
  return { at: 'scan', hold: 'you', text: ['1인 안무 없음', 'no dance of one'], why: 'no_solo' };
}

/** null when something it is made from could not be read. */
export function factoryLine({ finds, learned, links, attempts, work, running, repairs }: MapSources): FactoryLine | null {
  if (!finds || !learned || !links || !attempts) return null;
  const items = motionItems(finds, learned, links, attempts);
  const songs = new Map(finds.map((song) => [song.songVideoId, song]));
  // Read by the automatic scan, without being on the list of 안무영상검수.
  for (const item of items) if (item.song.songVideoId && !songs.has(item.song.songVideoId)) songs.set(item.song.songVideoId, { ...item.song, finds: [item.find] });

  const held: Record<StepId, HeldSong[]> = { karaoke: [], dance: [], timing: [], scan: [], check: [] };
  const finished: string[] = [];
  for (const song of songs.values()) {
    const id = song.songVideoId;
    const entry = work?.items.find((item) => item.songVideoId === id);
    // "작업 시작" takes the songs of the list, then those collected from channels. Not read: not said to be missing.
    const listed = !work || entry?.status === 'waiting' || entry?.status === 'doing' || work.later.some((item) => item.songVideoId === id);
    const place = placeOf(song, items.filter((item) => item.song.songVideoId === id), entry, listed, repairs?.[id]);
    const name = song.title || id;
    if (!place) finished.push(name);
    else {
      // D-183: those only the operator can find a video for are together on one list.
      const to = place.item ? ['dance', id, place.item.find.danceVideoId] : repairs?.[id] === 'given_up' ? ['dance-videos', 'find'] : ['dance-videos', 'check', id, 'dance'];
      held[place.at].push({ id, name, hold: place.hold, text: place.text, why: place.why, href: `#/${to.map(encodeURIComponent).join('/')}` });
    }
  }
  let left = songs.size;
  const stations = STEPS.map((id): Station => {
    const here = held[id].sort((a, b) => HOLDS.indexOf(a.hold) - HOLDS.indexOf(b.hold));
    left -= here.length;
    const at = running?.find((one) => one.step === id);
    const base = { id, title: TITLES[id], href: HREFS[id], passed: left, held: here };
    if (at) return { ...base, tone: 'success', state: 'running', now: at.name, sign: null };
    if (!running) return { ...base, tone: 'neutral', state: 'unread', now: '', sign: [['도는지', '확인 못 함'], ['Not known', 'whether it runs']] };
    const first = here[0];
    if (!first) return { ...base, tone: 'neutral', state: 'idle', now: '', sign: [['들어온 노래', '없음'], ['No song', 'is here']] };
    // All songs of the worst sort, as the bin below counts them, with the reason they share.
    const same = here.filter((song) => song.hold === first.hold);
    const reasons = new Set(same.map((song) => song.why));
    const why: Why = reasons.size === 1 ? first.why : [...reasons].every((one) => one === 'failed' || one === 'rescan') ? 'rescan' : 'several';
    return { ...base, tone: ({ stuck: 'danger', you: 'warning', waiting: 'primary' } as const)[first.hold], state: 'stopped', now: '', sign: WHY[why](same.length) };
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
