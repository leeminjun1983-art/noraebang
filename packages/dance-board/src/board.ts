import { PUBLISH_SCORE } from '@gk/dance-coach';
import { dutiesOf, usableDance, type Duty } from './duty';
import { guessToHear, type FindSong } from './finds';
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
  /** D-201: a window whose page was opened before the last change of the program. */
  old?: boolean;
  /** D-219: it takes up the new version by itself, after the song it is at. */
  renews?: boolean;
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
/** What a set is made of. D-245: the music video is added when there is one; a set is whole without it. */
export const PARTS = ['karaoke', 'mv', 'dance'] as const;
export type PartId = (typeof PARTS)[number];
/** fine; there, but weak; or missing. */
export type PartState = 'ok' | 'weak' | 'missing';
/** D-193 — a song that left the line: a whole set for the product store, or something for the operator to look at. */
export interface Product {
  id: string;
  name: string;
  parts: Record<PartId, PartState>;
  /** What is missing or weak; none: a whole set. Never the music video (D-245). */
  faults: Array<{ part: PartId; /** The machine it is about (D-197). */ at: StepId; text: Text }>;
  href: string;
  /** D-245: what is still open about its music video; null: it is there. */
  film: Text | null;
  /** Visitors have its dance, set or not. */
  shown: boolean;
}
export interface Station {
  id: StepId;
  title: Text;
  href: string;
  /** Songs that are through this step. */
  passed: number;
  /** Songs that wait here. Those at the music video are in the product store already (D-245). */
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
  /** Whole sets: a karaoke video that plays, and the dance scanned and checked. D-245: with the music video or without. */
  products: Product[];
  /** Something is missing or weak, and the program can do no more about it. */
  review: Product[];
  /** Songs on the line, in neither store. */
  waiting: number;
  total: number;
}

const TITLES: Record<StepId, Text> = { karaoke: ['노래방 영상', 'Karaoke video'], dance: ['안무 영상', 'Dance video'], timing: ['시간 맞추기', 'Timing'], scan: ['모션 스캔', 'Motion scan'], check: ['모션 검사', 'Motion check'], mv: ['뮤직비디오', 'Music video'] };
const HREFS: Record<StepId, string> = { karaoke: '#/dance-videos/check', dance: '#/dance-videos', timing: '#/dance-videos/check', scan: '#/dance', check: '#/dance', mv: '#/dance-videos/check//mv' };
/** The machines without their songs: shown when these could not be read. */
export const EMPTY_STATIONS: readonly Station[] = STEPS.map((id) => ({ id, title: TITLES[id], href: HREFS[id], passed: 0, held: [], tone: 'neutral', state: 'unread', now: '', sign: [['상태를', '불러오지 못함'], ['Not read', '']] }));

type Place = { at: StepId; hold: 'waiting'; text: Text; why: Why; item?: MotionItem } | { at: StepId; hold: 'stuck' | 'you'; text: Text; item?: MotionItem } | null;

/**
 * Where the song is on its way to a dance; null: visitors have it. What is next comes from
 * `dutiesOf` (D-200), the same that the server and the laptop go by; here it is only put into words.
 */
function placeOf(song: FindSong, items: readonly MotionItem[], work: WorkItem | undefined, listed: boolean, repair: RepairState | undefined): Place {
  // D-194: visitors have its dance already; what is left is told with the song itself (`factoryLine`).
  if (song.playable && items.some((item) => item.state === 'shown')) return null;
  const [duty, second] = dutiesOf(song, items, { putOff: work?.status === 'held' && work.reason === 'operator' });
  if (!duty) return null;
  const item = items.find((one) => one.find.danceVideoId === duty.videoId);
  switch (duty.step) {
    case 'put_off':
      return { at: 'dance', hold: 'you', text: ['직접 미뤄 둠', 'put off by you'] };
    case 'back':
      return { at: 'check', hold: 'you', text: ['직접 손님에게서 내림', 'taken back by you'], ...(item ? { item } : {}) };
    // D-181: the server finishes it within minutes.
    case 'finish':
      return { at: 'check', hold: 'waiting', text: ['저절로 완료할 차례', 'to be finished by itself'], why: 'finish', ...(item ? { item } : {}) };
    case 'scan':
      // D-181: turned down in 완성된 댄스곡; "작업 시작" scans it again.
      if (item?.link?.review === 'scan') return { at: 'scan', hold: 'waiting', text: ['반려함, 다시 스캔할 차례', 'turned down: to be scanned again'], why: 'start', item };
      return { at: 'scan', hold: 'waiting', text: ['스캔할 차례', 'to be scanned'], why: item ? 'scan' : 'start', ...(item ? { item } : {}) };
    // Looked at and timed by the program once "작업 시작" is pressed: nobody has to hear it (D-187).
    case 'look':
    case 'time':
      return { at: 'timing', hold: 'waiting', text: ['맞출 차례', 'to be timed'], why: 'start' };
    case 'karaoke':
      return karaokePlace(song, repair);
    default:
      return dancePlace(song, items, repair, second !== undefined, listed, work);
  }
}

/** The server looks for another karaoke video. D-170: the day's searches come back at midnight Pacific time: 17:00 in Korea, 16:00 in summer. */
function karaokePlace(song: FindSong, repair: RepairState | undefined): Place {
  // It plays, but is another version (D-194).
  const other = song.playable;
  // D-231: it may play very well, but nothing says that it is a karaoke video.
  if (!other && song.karaoke && song.karaoke.state !== 'pass') {
    const refused = song.karaoke.state === 'refused';
    if (repair === 'given_up') return { at: 'karaoke', hold: 'you', text: refused ? ['노래방 영상이 아님, 링크 필요', 'no karaoke video: paste a link'] : ['노래방 영상인지 확인 필요', 'is it a karaoke video?'] };
    if (repair === 'no_searches') return { at: 'karaoke', hold: 'waiting', text: ['확인된 노래방 영상으로 바꿀 차례 (오후 5시 뒤)', 'gets a sure karaoke video once there are searches'], why: 'searches' };
    return { at: 'karaoke', hold: 'waiting', text: ['확인된 노래방 영상으로 바꿀 차례', 'gets a sure karaoke video'], why: 'changing' };
  }
  if (repair === 'no_searches') return { at: 'karaoke', hold: 'waiting', text: other ? ['일반 반주로 바꿀 차례 (오후 5시 뒤)', 'gets the ordinary backing track once there are searches'] : ['재생 안 돼 바꿀 차례 (오후 5시 뒤)', 'does not play: changed once there are searches'], why: 'searches' };
  // D-168: what the server puts right by itself waits for its turn; what it could not is for the operator.
  if (repair === 'given_up') return { at: 'karaoke', hold: 'you', text: other ? ['일반 반주 못 찾음, 링크 필요', 'no ordinary backing track was found: paste a link'] : ['재생되는 영상 못 찾음, 링크 필요', 'none that plays was found: paste a link'] };
  if (other) return { at: 'karaoke', hold: 'waiting', text: ['일반 반주로 바꿀 차례', 'gets the ordinary backing track'], why: 'changing' };
  return repair === 'queued' ? { at: 'karaoke', hold: 'waiting', text: ['재생 안 돼 바꿀 차례', 'does not play: to be changed'], why: 'changing' } : { at: 'karaoke', hold: 'stuck', text: ['재생 안 됨', 'does not play'] };
}

/** The server looks for a dance, or for another one of one person; `watch`: meanwhile the laptop times one of several people. */
function dancePlace(song: FindSong, items: readonly MotionItem[], repair: RepairState | undefined, watch: boolean, listed: boolean, work: WorkItem | undefined): Place {
  const some = items.length > 0 || song.finds.some(usableDance);
  if (repair === 'no_searches') return { at: some ? 'scan' : 'dance', hold: 'waiting', text: ['오후 5시 뒤에 이어서 찾음', 'searched on once there are searches'], why: 'searches' };
  if (!some) {
    if (repair === 'queued') return { at: 'dance', hold: 'waiting', text: ['자동으로 찾을 차례', 'to be searched by itself'], why: 'finding' };
    // D-200: not even a short or a piece of one: most likely nobody dances to it.
    if (repair === 'given_up') return { at: 'dance', hold: 'you', text: song.finds.some((find) => find.kind === 'dance') ? ['안무 영상 못 찾음, 링크 필요', 'no dance found: paste a link'] : ['댄스곡이 아닌 듯 (춤 없음)', 'nobody seems to dance to it'] };
    // The automatic searches are switched off, and the one of the work list found none.
    if (work?.status === 'held' && (work.reason === 'no_dance' || work.reason === 'no_solo')) return { at: 'dance', hold: 'you', text: ['못 찾음', 'not found'] };
    return { at: 'dance', hold: 'waiting', text: listed ? ['찾을 차례', 'to be found'] : ['작업 목록에 없음', 'not on the work list'], why: listed ? 'start' : 'unlisted' };
  }
  // D-187: what the server looks for by itself, or could not find, is said before what did not come out well.
  if (repair === 'queued') return { at: 'scan', hold: 'waiting', text: ['다른 1인 안무 자동으로 찾을 차례', 'another solo dance to be searched by itself'], why: 'finding' };
  if (repair === 'given_up') return { at: 'scan', hold: 'you', text: ['쓸 수 있는 1인 안무 못 찾음, 링크 필요', 'no solo dance that does was found: paste a link'] };
  if (watch) return { at: 'timing', hold: 'waiting', text: ['맞출 차례', 'to be timed'], why: 'start' };
  const again = items.find((item) => motionNext(item) === 'rescan');
  if (again) return { at: 'scan', hold: 'stuck', text: again.state === 'failed' ? ['동작 못 읽음', 'moves not read'] : ['다시 스캔 필요', 'scan it again'], item: again };
  return { at: 'scan', hold: 'you', text: ['1인 안무 없음', 'no dance of one'] };
}

/** What is open about the music video of a song that has its dance: null, it is fine. `why`: the program goes on with it by itself. */
function videoPlace(song: FindSong, duties: readonly Duty[]): { text: Text; state: PartState; why?: Why } | null {
  const used = song.finds.filter((find) => find.kind === 'mv' && find.verdict === 'use');
  // A start that a person set or heard, or that the sound settled.
  if (used.some((find) => !find.byProgram || find.sound !== 'guess')) return null;
  // D-216: heard from beginning to end once more, before it stays a guess.
  if (used.some(guessToHear) && duties.some((duty) => duty.step === 'hear')) return { state: 'weak', text: ['뮤직비디오 시작 시간을 다시 들을 차례', 'the start of its music video is to be heard again'], why: 'start' };
  if (used.length > 0) return { state: 'weak', text: ['뮤직비디오 시작 시간이 짐작', 'the start of its music video is a guess'] };
  if (!song.ordinary) return { state: 'missing', text: ['뮤직비디오는 일반 반주로 바꾼 뒤 맞춤', 'its music video is timed to the ordinary backing track'] };
  if (duties.some((duty) => duty.step === 'time_mv')) return { state: 'missing', text: ['뮤직비디오 맞출 차례', 'its music video is to be timed'], why: 'start' };
  if (duties.some((duty) => duty.step === 'find_mv')) return { state: 'missing', text: ['뮤직비디오 찾을 차례', 'its music video is to be searched'], why: 'mv' };
  return { state: 'missing', text: song.finds.some((find) => find.kind === 'mv' && find.verdict !== 'drop') ? ['뮤직비디오 시간을 못 맞춤', 'no music video could be timed'] : ['맞는 뮤직비디오 못 찾음', 'no music video found'] };
}

/**
 * D-199: joints read unsurely for a moment are found in every scan there is (two stretches of 5 s are
 * enough), and the score counts them already: a dance that visitors have scored enough.
 */
const inTheScore = (problem: string): boolean => problem.startsWith('motion_');

/** D-237: visitors' start and the one found by the sound are the same, to this many seconds. */
const SAME_START_SEC = 0.5;

/** What is weak in the dance visitors have; null: nothing, or the operator said that it is right. */
function danceFault(shown: readonly MotionItem[], problems: BoardSources['problems']): Text | null {
  const faults = shown.map((item): Text | null => {
    const open = problems?.filter((one) => one.danceVideoId === item.find.danceVideoId) ?? [];
    if (open.some((one) => one.by === 'person')) return ['춤에 문제가 있다고 표시됨', 'you said its dance is wrong'];
    if (item.link?.review !== 'wait') return null;
    // D-237: what an earlier step could not tell is asked here once more: it is no yes.
    if (item.score === null || item.score < PUBLISH_SCORE) return ['춤이 한 사람의 것인지, 또렷한지 확인 안 됨', 'nobody knows yet that its dance is clear and of one person'];
    if (item.find.sound !== '' && item.link.offsetSec !== undefined && Math.abs(item.link.offsetSec - item.find.offsetSec) > SAME_START_SEC) return ['춤 시작 시간이 두 가지로 적혀 있음', 'its dance has two different starts'];
    if (open.some((one) => !inTheScore(one.problem))) return ['춤 영상이 의심됨, 확인 필요', 'its dance video is doubtful'];
    if (item.find.byProgram && item.find.sound === 'guess') return ['춤 시작 시간이 짐작', 'the start of its dance is a guess'];
    // D-214: one scanned the earlier way is scanned again by itself, and nobody is asked.
    return null;
  });
  // One good dance is enough.
  return faults.length === 0 || faults.includes(null) ? null : faults[0]!;
}

/** null when something it is made from could not be read. */
export function factoryLine({ finds, learned, links, attempts, work, running, repairs, problems }: BoardSources): FactoryLine | null {
  if (!finds || !learned || !links || !attempts) return null;
  const items = motionItems(finds, learned, links, attempts);
  const songs = new Map(finds.map((song) => [song.songVideoId, song]));
  // Read by the automatic scan, without being on the list of 안무영상검수. D-200: the server puts those that are new on
  // it, so what visitors do not have was taken off the list by the operator: nobody works on it.
  for (const item of items) if (item.state === 'shown' && item.song.songVideoId && !songs.has(item.song.songVideoId)) songs.set(item.song.songVideoId, { ...item.song, finds: [item.find] });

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
    const duties = dutiesOf(song, own);
    const video = videoPlace(song, duties);
    if (place) {
      // D-183: those only the operator can find a video for are together on one list.
      const href = place.item ? to('dance', id, place.item.find.danceVideoId) : repairs?.[id] === 'given_up' ? to('dance-videos', 'find') : to('dance-videos', 'check', id, 'dance');
      if (place.hold === 'waiting') held[place.at].push({ id, name, text: place.text, why: place.why, href });
      else {
        left[place.at] += 1;
        const part: PartId = place.at === 'karaoke' ? 'karaoke' : 'dance';
        review.push({ id, name, href, shown: false, parts: { karaoke: song.playable ? 'ok' : 'missing', mv: video?.state ?? 'ok', dance: 'missing' }, film: video?.text ?? null, faults: [{ part, at: place.at, text: place.text }] });
      }
      continue;
    }
    const shown = own.filter((item) => item.state === 'shown');
    const dance = danceFault(shown, problems);
    // D-199: a guessed start is heard once more, from beginning to end, before anybody is asked; its music video is timed just before (`dutiesOf`).
    if (dance && duties.some((duty) => duty.step === 'hear' || duty.step === 'time_mv') && song.finds.some((find) => find.kind === 'dance' && guessToHear(find))) {
      held.timing.push({ id, name, text: ['춤 시작 시간을 다시 들을 차례', 'the start of its dance is to be heard again'], why: 'start', href: to('dance-videos', 'check', id, 'dance') });
      continue;
    }
    // D-245: the song goes on to its store without the music video, which is still looked for and timed.
    if (video?.why) held.mv.push({ id, name, text: video.text, why: video.why, href: to('dance-videos', 'check', id, 'mv') });
    else if (video?.state === 'missing') left.mv += 1;
    // D-194: visitors keep it as it is until the ordinary backing track is there and timed.
    const track: Text | null = song.ordinary ? null : repairs?.[id] === 'given_up' ? ['일반 반주 못 찾음, 링크 필요', 'no ordinary backing track was found: paste a link'] : ['일반 반주로 바꿀 차례', 'gets the ordinary backing track'];
    const faults: Product['faults'] = [...(track ? [{ part: 'karaoke' as const, at: 'karaoke' as const, text: track }] : []), ...(dance ? [{ part: 'dance' as const, at: 'check' as const, text: dance }] : [])];
    const product: Product = { id, name, shown: true, parts: { karaoke: track ? 'weak' : 'ok', mv: video?.state ?? 'ok', dance: dance ? 'weak' : 'ok' }, film: video?.text ?? null, faults, href: faults[0]?.part === 'karaoke' ? (repairs?.[id] === 'given_up' ? to('dance-videos', 'find') : to('dance-videos', 'check', id, 'dance')) : to('dance-songs') };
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
  return { stations, products, review, waiting: songs.size - products.length - review.length, total: songs.size };
}

/** What the songs of the review store lack, the most frequent first. */
export function faultCounts(review: readonly Product[]): Array<{ text: Text; songs: number }> {
  const counts = new Map<string, { text: Text; songs: number }>();
  for (const { text } of review.flatMap((product) => product.faults)) counts.set(text[0], { text, songs: (counts.get(text[0])?.songs ?? 0) + 1 });
  return [...counts.values()].sort((a, b) => b.songs - a.songs);
}
