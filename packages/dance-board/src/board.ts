import { learnedOutdated } from '@gk/dance-coach';
import { canGoOn, guessToHear, guessToScan, guessedVideo, isUnfit, isUnsent, nextForOne, nextVideo, type FindSong } from './finds';
import { motionItems, motionNext, type MotionItem } from './motion';
import type { LearnAttempt, LearnedSummary, SongLinkView } from './types';
import type { WorkBoard, WorkItem } from './work';

/**
 * D-164 — the site map drawn as a factory: every dance song is at one step of the line, or through
 * all of them. Pure, made from what the site map reads. D-166: a machine runs only while a window says
 * that it works there; else it stands still, and says why.
 */
type Text = [string, string];
export type MapTone = 'danger' | 'warning' | 'primary' | 'success' | 'neutral';

/** D-168, D-170: what the server does about a song by itself: soon, once there are searches again, or nothing more. */
export type RepairState = 'queued' | 'no_searches' | 'given_up';
/** D-166 — a machine of the live board, or the review of karaoke videos, that a program works at; `pack`: a finished song is on its way to a store. */
export type RunningStep = 'review' | 'dance' | 'timing' | 'scan' | 'mv' | 'pack';
export interface Running {
  step: RunningStep;
  /** The song or video it is about; '' when it is not known yet. */
  name: string;
}
/** What the line is made from; a part that could not be read is null. */
export interface BoardSources {
  work: WorkBoard | null;
  finds: FindSong[] | null;
  learned: LearnedSummary[] | null;
  links: Record<string, SongLinkView[]> | null;
  attempts: LearnAttempt[] | null;
  /** D-168: songs the server puts right by itself: still to do, or every way tried. */
  repairs: Record<string, RepairState> | null;
  /** D-157: what is wrong in the dances, as the program or the operator found. */
  problems: ReadonlyArray<{ danceVideoId: string; problem: string; by: 'program' | 'person' }> | null;
  /** D-166: what programs work at right now, in the operator's windows. */
  running: Running[] | null;
}

/** The machines of the line, in order. Behind the last one a song is packed as a set (D-193). */
export const STEPS = ['karaoke', 'dance', 'timing', 'scan', 'check', 'mv'] as const;
export type StepId = (typeof STEPS)[number];
/** What a machine that stands still waits for. */
type Why = 'searches' | 'changing' | 'finding' | 'unlisted' | 'start' | 'scan' | 'finish' | 'mv' | 'several';
/** On the sign of the machine, in two lines. */
const WHY: Record<Why, (n: number) => Sign> = {
  searches: (n) => [[`${n}곡 오후 5시 뒤`, '이어서 함'], [`${n} songs wait`, 'for searches']],
  changing: (n) => [[`${n}곡 서버가`, '영상 바꿀 차례'], [`${n} songs: to be`, 'changed by itself']],
  finding: (n) => [[`${n}곡 서버가`, '안무 찾을 차례'], [`${n} songs: to be`, 'searched by itself']],
  mv: (n) => [[`${n}곡 서버가`, '뮤비 찾을 차례'], [`${n} songs: to be`, 'searched by itself']],
  unlisted: (n) => [[`${n}곡이 작업`, '목록에 없음'], [`${n} songs not on`, 'the work list']],
  start: (n) => [[`${n}곡 전원`, '켜기를 기다림'], [`${n} songs wait`, 'for the power']],
  scan: (n) => [[`${n}곡 전원`, '켜기를 기다림'], [`${n} songs wait`, 'for the power']],
  several: (n) => [[`${n}곡 기다림`, '이유 여러 가지'], [`${n} songs wait,`, 'several reasons']],
  finish: (n) => [[`${n}곡 저절로`, '완료할 차례'], [`${n} songs: to be`, 'finished by itself']],
};
/** [Korean, English], two lines each. */
export type Sign = [ko: Text, en: Text];

export interface HeldSong {
  id: string;
  name: string;
  text: Text;
  why: Why;
  /** The screen, and the song on it, where it is dealt with. */
  href: string;
}
/** What a set is made of. */
export const PARTS = ['karaoke', 'mv', 'dance'] as const;
export type PartId = (typeof PARTS)[number];
/** fine; there, but weak; or missing. */
export type PartState = 'ok' | 'weak' | 'missing';
/** D-193 — a song that left the line: a whole set for the product store, or something for the operator to look at. */
export interface Product {
  id: string;
  name: string;
  parts: Record<PartId, PartState>;
  /** What is missing or weak; none: a whole set. */
  faults: Array<{ part: PartId; /** The machine it is about (D-197). */ at: StepId; text: Text }>;
  href: string;
  /** Visitors have its dance, set or not. */
  shown: boolean;
}
export interface Station {
  id: StepId;
  title: Text;
  href: string;
  /** Songs that are through this step. */
  passed: number;
  held: HeldSong[];
  tone: MapTone;
  /** running: a program works here now. queued: it works at another machine, and comes here in turn. stopped: songs are here and nothing moves them. idle: no song is here. */
  state: 'running' | 'queued' | 'stopped' | 'idle' | 'unread';
  /** The song worked on ('' when not known). */
  now: string;
  /** Why it stands still. */
  sign: Sign | null;
}
export interface FactoryLine {
  stations: Station[];
  /** Whole sets: a karaoke video that plays, the music video, and the dance scanned and checked. */
  products: Product[];
  /** Something is missing or weak, and the program can do no more about it. */
  review: Product[];
  total: number;
}

const TITLES: Record<StepId, Text> = { karaoke: ['노래방 영상', 'Karaoke video'], dance: ['안무 영상', 'Dance video'], timing: ['시간 맞추기', 'Timing'], scan: ['모션 스캔', 'Motion scan'], check: ['모션 검사', 'Motion check'], mv: ['뮤직비디오', 'Music video'] };
const HREFS: Record<StepId, string> = { karaoke: '#/dance-videos/check', dance: '#/dance-videos', timing: '#/dance-videos/check', scan: '#/dance', check: '#/dance', mv: '#/dance-videos/check//mv' };
/** The machines without their songs: shown when these could not be read. */
export const EMPTY_STATIONS: readonly Station[] = STEPS.map((id) => ({ id, title: TITLES[id], href: HREFS[id], passed: 0, held: [], tone: 'neutral', state: 'unread', now: '', sign: [['상태를', '불러오지 못함'], ['Not read', '']] }));

type Place = { at: StepId; hold: 'waiting'; text: Text; why: Why; item?: MotionItem } | { at: StepId; hold: 'stuck' | 'you'; text: Text; item?: MotionItem } | null;

/** Where the song is on its way to a dance; null: visitors have it. */
function placeOf(song: FindSong, items: readonly MotionItem[], work: WorkItem | undefined, listed: boolean, repair: RepairState | undefined): Place {
  // D-194: visitors have its dance already; what is left is told with the song itself (`factoryLine`).
  const other = song.playable && !song.ordinary;
  if (other && items.some((item) => item.state === 'shown')) return null;
  const goesOn = canGoOn(song);
  // D-170: the day's searches come back at midnight Pacific time: 17:00 in Korea, 16:00 in summer.
  if (repair === 'no_searches') return { at: goesOn ? (song.finds.some((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find)) ? 'scan' : 'dance') : 'karaoke', hold: 'waiting', text: goesOn ? ['오후 5시 뒤에 이어서 찾음', 'searched on once there are searches'] : other ? ['일반 반주로 바꿀 차례 (오후 5시 뒤)', 'gets the ordinary backing track once there are searches'] : ['재생 안 돼 바꿀 차례 (오후 5시 뒤)', 'does not play: changed once there are searches'], why: 'searches' };
  // D-168: what the server puts right by itself waits for its turn; what it could not is for the operator.
  if (other) return repair === 'given_up' ? { at: 'karaoke', hold: 'you', text: ['일반 반주 못 찾음, 링크 필요', 'no ordinary backing track was found: paste a link'] } : { at: 'karaoke', hold: 'waiting', text: ['일반 반주로 바꿀 차례', 'gets the ordinary backing track'], why: 'changing' };
  if (!song.playable && repair === 'queued') return { at: 'karaoke', hold: 'waiting', text: ['재생 안 돼 바꿀 차례', 'does not play: to be changed'], why: 'changing' };
  if (!song.playable && repair === 'given_up') return { at: 'karaoke', hold: 'you', text: ['재생되는 영상 못 찾음, 링크 필요', 'none that plays was found: paste a link'] };
  if (!song.playable) return { at: 'karaoke', hold: 'stuck', text: ['재생 안 됨', 'does not play'] };
  if (items.some((item) => item.state === 'shown')) return null;

  const dances = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find));
  const reason = work?.status === 'held' ? work.reason : '';
  if (dances.length === 0 && items.length === 0) {
    if (reason === 'operator') return { at: 'dance', hold: 'you', text: ['직접 미뤄 둠', 'put off by you'] };
    if (repair === 'queued') return { at: 'dance', hold: 'waiting', text: ['자동으로 찾을 차례', 'to be searched by itself'], why: 'finding' };
    if (repair === 'given_up') return { at: 'dance', hold: 'you', text: ['안무 영상 못 찾음, 링크 필요', 'no dance found: paste a link'] };
    return reason === 'no_dance' || reason === 'no_solo' ? { at: 'dance', hold: 'you', text: ['못 찾음', 'not found'] } : { at: 'dance', hold: 'waiting', text: listed ? ['찾을 차례', 'to be found'] : ['작업 목록에 없음', 'not on the work list'], why: listed ? 'start' : 'unlisted' };
  }

  // The video that is furthest along speaks for the song.
  const next = (...wanted: Array<ReturnType<typeof motionNext>>) => items.find((item) => wanted.includes(motionNext(item)));
  // D-181: the server finishes it within minutes, unless a person took it back.
  const finish = next('finish');
  if (finish) return finish.link?.review === 'back' ? { at: 'check', hold: 'you', text: ['직접 손님에게서 내림', 'taken back by you'], item: finish } : { at: 'check', hold: 'waiting', text: ['저절로 완료할 차례', 'to be finished by itself'], why: 'finish', item: finish };
  // D-187: what the server looks for by itself, or could not find, is said before what did not come out well.
  const sought: Place =
    repair === 'queued' ? { at: 'scan', hold: 'waiting', text: ['다른 1인 안무 자동으로 찾을 차례', 'another solo dance to be searched by itself'], why: 'finding' } : repair === 'given_up' ? { at: 'scan', hold: 'you', text: ['쓸 수 있는 1인 안무 못 찾음, 링크 필요', 'no solo dance that does was found: paste a link'] } : null;
  const again = next('rescan');
  // D-181: turned down in 완성된 댄스곡; "작업 시작" scans it again.
  if (again?.link?.review === 'scan') return { at: 'scan', hold: 'waiting', text: ['반려함, 다시 스캔할 차례', 'turned down: to be scanned again'], why: 'start', item: again };
  const scan = next('scan');
  if (scan) return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'], why: 'scan', item: scan };
  if (song.finds.some((find) => isUnsent(find) && find !== again?.find) || guessToScan(song, new Set(again ? [again.find.danceVideoId] : []))) return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'], why: 'start' };
  if (sought) return sought;
  // Looked at and timed by the program once "작업 시작" is pressed: nobody has to hear it (D-187).
  if (nextForOne(song, new Set(again ? [again.find.danceVideoId] : []))?.find.kind === 'dance') return { at: 'timing', hold: 'waiting', text: ['맞출 차례', 'to be timed'], why: 'start' };
  if (again) return { at: 'scan', hold: 'stuck', text: again.state === 'failed' ? ['동작 못 읽음', 'moves not read'] : ['다시 스캔 필요', 'scan it again'], item: again };
  if (reason === 'operator') return { at: 'dance', hold: 'you', text: ['직접 미뤄 둠', 'put off by you'] };
  return { at: 'scan', hold: 'you', text: ['1인 안무 없음', 'no dance of one'] };
}

/** What is wrong with the music video of a song that has its dance: null, it is fine. */
function videoPlace(song: FindSong): { waiting: Text; why: Why } | { fault: Text; state: PartState } | null {
  const used = song.finds.filter((find) => find.kind === 'mv' && find.verdict === 'use');
  // A start that a person set or heard, or that the sound settled.
  if (used.some((find) => !find.byProgram || find.sound !== 'guess')) return null;
  if (used.length > 0) return { state: 'weak', fault: ['뮤직비디오 시작 시간이 짐작', 'the start of its music video is a guess'] };
  if (!song.ordinary) return { state: 'missing', fault: ['뮤직비디오는 일반 반주로 바꾼 뒤 맞춤', 'its music video is timed to the ordinary backing track'] };
  if (nextVideo(song) || guessedVideo(song)) return { waiting: ['뮤직비디오 맞출 차례', 'its music video is to be timed'], why: 'start' };
  if (!song.mvLooked) return { waiting: ['뮤직비디오 찾을 차례', 'its music video is to be searched'], why: 'mv' };
  return { state: 'missing', fault: song.finds.some((find) => find.kind === 'mv' && find.verdict !== 'drop') ? ['뮤직비디오 시간을 못 맞춤', 'no music video could be timed'] : ['맞는 뮤직비디오 못 찾음', 'no music video found'] };
}

/**
 * D-199: joints read unsurely for a moment are found in every scan there is (two stretches of 5 s are
 * enough), and the score counts them already: a dance that visitors have scored enough.
 */
const inTheScore = (problem: string): boolean => problem.startsWith('motion_');

/** What is weak in the dance visitors have; null: nothing, or the operator said that it is right. */
function danceFault(shown: readonly MotionItem[], problems: BoardSources['problems']): Text | null {
  const faults = shown.map((item): Text | null => {
    const open = problems?.filter((one) => one.danceVideoId === item.find.danceVideoId) ?? [];
    if (open.some((one) => one.by === 'person')) return ['춤에 문제가 있다고 표시됨', 'you said its dance is wrong'];
    if (item.link?.review !== 'wait') return null;
    if (open.some((one) => !inTheScore(one.problem))) return ['춤 영상이 의심됨, 확인 필요', 'its dance video is doubtful'];
    if (item.find.byProgram && item.find.sound === 'guess') return ['춤 시작 시간이 짐작', 'the start of its dance is a guess'];
    return item.learned && learnedOutdated(item.learned.quality) ? ['예전 방식으로 스캔됨', 'scanned the earlier way'] : null;
  });
  // One good dance is enough.
  return faults.length === 0 || faults.includes(null) ? null : faults[0]!;
}

/** null when something it is made from could not be read. */
export function factoryLine({ finds, learned, links, attempts, work, running, repairs, problems }: BoardSources): FactoryLine | null {
  if (!finds || !learned || !links || !attempts) return null;
  const items = motionItems(finds, learned, links, attempts);
  const songs = new Map(finds.map((song) => [song.songVideoId, song]));
  // Read by the automatic scan, without being on the list of 안무영상검수.
  for (const item of items) if (item.song.songVideoId && !songs.has(item.song.songVideoId)) songs.set(item.song.songVideoId, { ...item.song, finds: [item.find] });

  const held: Record<StepId, HeldSong[]> = { karaoke: [], dance: [], timing: [], scan: [], check: [], mv: [] };
  /** Songs that left the line at a machine, for the review store. */
  const left: Record<StepId, number> = { karaoke: 0, dance: 0, timing: 0, scan: 0, check: 0, mv: 0 };
  const products: Product[] = [];
  const review: Product[] = [];
  const to = (...parts: string[]) => `#/${parts.map(encodeURIComponent).join('/')}`;
  for (const song of songs.values()) {
    const id = song.songVideoId;
    const name = song.title || id;
    const own = items.filter((item) => item.song.songVideoId === id);
    const entry = work?.items.find((item) => item.songVideoId === id);
    // The program takes the songs of the list, then those collected from channels. Not read: not said to be missing.
    const listed = !work || entry?.status === 'waiting' || entry?.status === 'doing' || work.later.some((item) => item.songVideoId === id);
    const place = placeOf(song, own, entry, listed, repairs?.[id]);
    const video = videoPlace(song);
    if (place) {
      // D-183: those only the operator can find a video for are together on one list.
      const href = place.item ? to('dance', id, place.item.find.danceVideoId) : repairs?.[id] === 'given_up' ? to('dance-videos', 'find') : to('dance-videos', 'check', id, 'dance');
      if (place.hold === 'waiting') held[place.at].push({ id, name, text: place.text, why: place.why, href });
      else {
        left[place.at] += 1;
        const part: PartId = place.at === 'karaoke' ? 'karaoke' : 'dance';
        review.push({ id, name, href, shown: false, parts: { karaoke: song.playable ? 'ok' : 'missing', mv: video ? ('state' in video ? video.state : 'missing') : 'ok', dance: 'missing' }, faults: [{ part, at: place.at, text: place.text }] });
      }
      continue;
    }
    // It has its dance: the music video is what is left.
    if (video && 'waiting' in video) {
      held.mv.push({ id, name, text: video.waiting, why: video.why, href: to('dance-videos', 'check', id, 'mv') });
      continue;
    }
    const shown = own.filter((item) => item.state === 'shown');
    const dance = danceFault(shown, problems);
    // D-199: a guessed start is heard once more, from beginning to end, before anybody is asked.
    if (dance && canGoOn(song) && shown.some((item) => guessToHear(item.find))) {
      held.timing.push({ id, name, text: ['춤 시작 시간을 다시 들을 차례', 'the start of its dance is to be heard again'], why: 'start', href: to('dance-videos', 'check', id, 'dance') });
      continue;
    }
    if (video?.state === 'missing') left.mv += 1;
    // D-194: visitors keep it as it is until the ordinary backing track is there and timed.
    const track: Text | null = song.ordinary ? null : repairs?.[id] === 'given_up' ? ['일반 반주 못 찾음, 링크 필요', 'no ordinary backing track was found: paste a link'] : ['일반 반주로 바꿀 차례', 'gets the ordinary backing track'];
    const faults: Product['faults'] = [...(track ? [{ part: 'karaoke' as const, at: 'karaoke' as const, text: track }] : []), ...(dance ? [{ part: 'dance' as const, at: 'check' as const, text: dance }] : []), ...(video ? [{ part: 'mv' as const, at: 'mv' as const, text: video.fault }] : [])];
    const product: Product = { id, name, shown: true, parts: { karaoke: track ? 'weak' : 'ok', mv: video?.state ?? 'ok', dance: dance ? 'weak' : 'ok' }, faults, href: faults[0]?.part === 'karaoke' ? (repairs?.[id] === 'given_up' ? to('dance-videos', 'find') : to('dance-videos', 'check', id, 'dance')) : faults[0]?.part === 'mv' ? to('dance-videos', 'check', id, 'mv') : to('dance-songs') };
    (faults.length > 0 ? review : products).push(product);
  }
  let past = songs.size;
  const stations = STEPS.map((id): Station => {
    const here = held[id];
    past -= here.length + left[id];
    const at = running?.find((one) => one.step === id);
    const base = { id, title: TITLES[id], href: HREFS[id], passed: past, held: here };
    if (at) return { ...base, tone: 'success', state: 'running', now: at.name, sign: null };
    if (!running) return { ...base, tone: 'neutral', state: 'unread', now: '', sign: [['도는지', '확인 못 함'], ['Not known', 'whether it runs']] };
    const first = here[0];
    if (!first) return { ...base, tone: 'neutral', state: 'idle', now: '', sign: [['들어온 노래', '없음'], ['No song', 'is here']] };
    // One window does everything in turn: while it works, the others are not standing still.
    if (running.length > 0) return { ...base, tone: 'primary', state: 'queued', now: '', sign: [[`${here.length}곡이 차례를`, '기다림'], [`${here.length} songs wait`, 'their turn']] };
    const why: Why = here.every((song) => WHY[song.why](1)[0].join() === WHY[first.why](1)[0].join()) ? first.why : 'several';
    return { ...base, tone: 'primary', state: 'stopped', now: '', sign: WHY[why](here.length) };
  });
  return { stations, products, review, total: songs.size };
}

/** What the songs of the review store lack, the most frequent first. */
export function faultCounts(review: readonly Product[]): Array<{ text: Text; songs: number }> {
  const counts = new Map<string, { text: Text; songs: number }>();
  for (const { text } of review.flatMap((product) => product.faults)) counts.set(text[0], { text, songs: (counts.get(text[0])?.songs ?? 0) + 1 });
  return [...counts.values()].sort((a, b) => b.songs - a.songs);
}
