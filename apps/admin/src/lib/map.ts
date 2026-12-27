import { SKINS } from '@gk/themes';
import { canGoOn, nextToLook, nextToTime, type FindSong } from './learn/finds';
import { motionDone, motionItems, motionNext, type MotionItem } from './learn/motion';
import type { ProblemBoard } from './learn/problems';
import { leftToDo } from './learn/through';
import type { LearnAttempt, LearnedSummary, SongLinkView } from './learn/types';
import type { Running } from './running';
import { workLists, type WorkBoard, type WorkItem } from './learn/work';

/**
 * D-148 — the whole site on one map: every step with its state, what is wrong and what waits for
 * the operator, each with the address of the screen where it is dealt with. Pure: made from what
 * the other screens already read. A source that could not be read is `null` and says so.
 */
export type MapTone = 'danger' | 'warning' | 'primary' | 'success' | 'neutral';
type Text = [string, string];

/** Something wrong (danger) or waiting for the operator (warning). `name` is a title, shown as it is. */
export interface MapIssue {
  tone: 'danger' | 'warning';
  name?: string;
  text: Text;
  href: string;
}
export interface MapNode {
  id: string;
  title: Text;
  /** The state in a word or a number. */
  value: Text;
  tone: MapTone;
  href: string;
  issues: MapIssue[];
}
export interface MapLane {
  id: 'songs' | 'dance' | 'visitors' | 'operations';
  title: Text;
  nodes: MapNode[];
}

/** D-168, D-170: what the server does about a song by itself: soon, once there are searches again, or nothing more. */
export type RepairState = 'queued' | 'no_searches' | 'given_up';

export interface MapSources {
  status: { database: { ok: boolean }; errors: { lastHour: number; last24h: number } } | null;
  search: { configured: boolean; state: string; unitsToday: number; dailyUnitBudget: number } | null;
  review: { totals: { total: number; verified: number; unverified: number }; channels: Array<{ channelId: string; title: string; lastError: string; warning: boolean }> } | null;
  pronunciation: { pendingSuggestions: number } | null;
  rooms: { total: number; enabled: boolean } | null;
  work: WorkBoard | null;
  finds: FindSong[] | null;
  learned: LearnedSummary[] | null;
  links: Record<string, SongLinkView[]> | null;
  attempts: LearnAttempt[] | null;
  /** D-168: songs the server puts right by itself: still to do, or every way tried. */
  repairs: Record<string, RepairState> | null;
  /** D-157: what is wrong in the dances, as the program or the operator found. */
  problems: ProblemBoard['open'] | null;
  /** D-164: what visitors have switched on, and the skin they see first. */
  visitors: { dance: boolean; microphone: boolean; ads: boolean; skin: string } | null;
  /** D-166: what programs work at right now, in the operator's windows. */
  running: Running[] | null;
}

/** From this share of the day's search budget on, it is said that it runs low. */
const LOW_BUDGET = 0.9;

const link = (...parts: string[]) => `#/${parts.map(encodeURIComponent).join('/')}`;
const nameOf = (song: FindSong) => song.title || song.songVideoId;
const count = (n: number, one = '곡'): Text => [`${n}${one}`, String(n)];

const HELD: Record<string, Text> = {
  pick_song: ['어떤 노래인지 알려 주세요', 'say which song it is'],
  no_karaoke: ['일반 반주를 못 찾음', 'no ordinary backing track found'],
  no_dance: ['안무 영상을 못 찾음', 'no dance video found'],
  no_solo: ['1인 안무 영상을 못 찾음', 'no dance of one person found'],
  no_moves: ['모션 스캔 품질이 부족함', 'its scans were not good enough'],
  operator: ['직접 미뤄 둠', 'put off by you'],
};

/** Without an own tone: the worst issue, else what is left for the program, else fine; nothing at all is neutral. */
function node(id: string, title: Text, href: string, value: Text, issues: MapIssue[], rest: MapTone): MapNode {
  const tone = issues.some((issue) => issue.tone === 'danger') ? 'danger' : issues.length > 0 ? 'warning' : rest;
  return { id, title, href, value, issues, tone };
}
const unread = (id: string, title: Text, href: string): MapNode => ({ id, title, href, value: ['불러오지 못함', 'Not read'], tone: 'neutral', issues: [] });

function danceNodes({ work, finds, learned, links, attempts, repairs }: MapSources): MapNode[] {
  const nodes: MapNode[] = [];
  const page = 'dance-videos';

  if (work) {
    const lists = workLists(work);
    const left = lists.waiting.length + (lists.now ? 1 : 0);
    // D-187: one the server still looks for is nobody's work yet.
    const sought = (item: WorkItem) => item.reason !== 'operator' && ['queued', 'no_searches'].includes(repairs?.[item.songVideoId] ?? '');
    const held = lists.held.filter((item) => !sought(item)).map((item): MapIssue => ({ tone: 'warning', name: item.name || item.sourceVideoId || item.songVideoId, text: HELD[item.reason] ?? ['확인해 주세요', 'needs a look'], href: ['no_dance', 'no_solo', 'no_moves', 'no_karaoke'].includes(item.reason) && item.songVideoId ? link(page, 'find') : link(page, 'held') }));
    nodes.push(node('work', ['작업할 노래', 'Songs to work on'], link(page), left > 0 ? [`${left}곡 남음`, `${left} left`] : ['남은 곡 없음', 'None left'], held, left > 0 ? 'primary' : 'neutral'));
  } else nodes.push(unread('work', ['작업할 노래', 'Songs to work on'], link(page)));

  if (finds) {
    const at = (song: FindSong, kind: 'dance' | 'mv') => link(page, 'check', song.songVideoId, kind);
    const playable = finds.filter(canGoOn);
    const shown = (song: FindSong, kind: 'dance' | 'mv') => song.finds.some((find) => find.kind === kind && find.verdict === 'use');

    // D-168: one the server is going to change needs nobody.
    const byItself = (song: FindSong) => ['queued', 'no_searches'].includes(repairs?.[song.songVideoId] ?? '');
    const changing = finds.some((song) => !canGoOn(song) && byItself(song));
    const silent = finds
      .filter((song) => !canGoOn(song) && !byItself(song))
      .map((song): MapIssue =>
        song.playable
          ? { tone: 'warning', name: nameOf(song), text: repairs?.[song.songVideoId] === 'given_up' ? ['일반 반주를 못 찾음, 링크 필요', 'no ordinary backing track was found: paste a link'] : ['일반 반주가 아님', 'not the ordinary backing track'], href: at(song, 'dance') }
          : repairs?.[song.songVideoId] === 'given_up'
          ? { tone: 'warning', name: nameOf(song), text: ['재생되는 노래방 영상을 못 찾음, 링크 필요', 'no karaoke video that plays was found: paste a link'], href: at(song, 'dance') }
          : { tone: 'danger', name: nameOf(song), text: ['노래방 영상이 재생 안 됨', 'its karaoke video does not play'], href: at(song, 'dance') },
      );
    nodes.push(node('karaoke', ['노래방 영상', 'Karaoke videos'], link(page, 'check'), count(playable.length), silent, changing ? 'primary' : playable.length > 0 ? 'success' : 'neutral'));

    const waits = (kind: 'dance' | 'mv') => playable.some((song) => nextToTime({ ...song, finds: song.finds.filter((find) => find.kind === kind) }) !== null);
    const timed = (kind: 'dance' | 'mv') => playable.filter((song) => shown(song, kind)).length;
    for (const [id, kind, title] of [['timing', 'dance', ['안무 시간 맞추기', 'Dance timing']], ['mv', 'mv', ['뮤직비디오', 'Music videos']]] as const) {
      nodes.push(node(id, [...title], link(page, 'check', '', kind), [`${timed(kind)}곡 맞춤`, `${timed(kind)} timed`], [], waits(kind) ? 'primary' : timed(kind) > 0 ? 'success' : 'neutral'));
    }
    const solo = playable.filter((song) => song.finds.some((find) => find.kind === 'dance' && find.verdict !== 'drop' && find.solo === true)).length;
    nodes.push(node('solo', ['1인 안무 찾기', 'One dancer'], link(page, 'check'), count(solo), [], playable.some((song) => nextToLook(song) !== null) ? 'primary' : solo > 0 ? 'success' : 'neutral'));
  } else {
    nodes.push(unread('karaoke', ['노래방 영상', 'Karaoke videos'], link(page, 'check')), unread('timing', ['안무 시간 맞추기', 'Dance timing'], link(page, 'check')), unread('mv', ['뮤직비디오', 'Music videos'], link(page, 'check')), unread('solo', ['1인 안무 찾기', 'One dancer'], link(page, 'check')));
  }

  if (finds && learned && links && attempts) {
    const items = motionItems(finds, learned, links, attempts);
    const of = (state: MotionItem['state']) => items.filter((item) => item.state === state);
    const issue = (tone: MapIssue['tone'], text: Text) => (item: MotionItem): MapIssue => ({ tone, name: nameOf(item.song), text, href: link('dance', item.song.songVideoId, item.find.danceVideoId) });
    // D-188: only what nothing else goes on with: a dance taken back by hand, or a song nobody knows.
    const mine = of('check').filter((item) => motionNext(item) === 'song' || (motionNext(item) === 'finish' && item.link?.review === 'back'));
    const helped = new Set([...items.filter(motionDone).map((item) => item.song.songVideoId), ...(work ? leftToDo(finds, { learned, links, attempts, work }) : []), ...Object.entries(repairs ?? {}).flatMap(([id, state]) => (state === 'queued' || state === 'no_searches' ? [id] : []))]);
    const failed = of('failed').filter((item) => !helped.has(item.song.songVideoId));
    const toRead = of('read').length;
    const shown = of('shown').length;
    nodes.push(
      node('read', ['동작 읽기', 'Reading moves'], link('dance'), toRead > 0 ? [`${toRead}개 남음`, `${toRead} left`] : ['남은 것 없음', 'None left'], failed.map(issue('danger', ['동작을 읽지 못함', 'its moves could not be read'])), toRead > 0 ? 'primary' : 'neutral'),
      node('check', ['동작 검사', 'Checking moves'], link('dance'), [`${mine.length}개 확인할 것`, `${mine.length} to check`], mine.map(issue('warning', ['동작이 맞는지 봐 주세요', 'see whether the moves are right'])), 'neutral'),
      node('shown', ['손님에게 보임', 'Shown to visitors'], link('dance-songs'), count(shown, '개'), [], shown > 0 ? 'success' : 'neutral'),
    );
  } else nodes.push(unread('read', ['동작 읽기', 'Reading moves'], link('dance')), unread('check', ['동작 검사', 'Checking moves'], link('dance')), unread('shown', ['손님에게 보임', 'Shown to visitors'], link('dance')));
  return nodes;
}

function songNodes({ search, review, pronunciation }: MapSources): MapNode[] {
  const nodes: MapNode[] = [];
  if (search) {
    const issues: MapIssue[] = [];
    const href = link('search', 'status');
    if (!search.configured || search.state === 'not_configured') issues.push({ tone: 'danger', text: ['유튜브 검색 키가 없음', 'no YouTube search key'], href });
    else if (search.state === 'quota_exceeded') issues.push({ tone: 'danger', text: ['오늘 검색 한도를 다 씀', 'today’s search budget is used up'], href });
    else if (search.unitsToday >= search.dailyUnitBudget * LOW_BUDGET) issues.push({ tone: 'warning', text: ['오늘 검색 한도가 거의 참', 'today’s search budget is nearly used up'], href });
    const share = search.dailyUnitBudget > 0 ? Math.min(100, Math.round((search.unitsToday / search.dailyUnitBudget) * 100)) : 0;
    nodes.push(node('search', ['노래 검색', 'Song search'], href, [`오늘 한도 ${share}% 씀`, `${share}% of today used`], issues, 'success'));
  } else nodes.push(unread('search', ['노래 검색', 'Song search'], link('search')));

  if (review) {
    const bad = review.channels.filter((channel) => channel.lastError || channel.warning).map((channel): MapIssue => ({ tone: 'danger', name: channel.title || channel.channelId, text: channel.lastError ? ['새 영상을 가져오지 못함', 'its new videos could not be read'] : ['재생이 막힌 영상이 많음', 'many of its videos are refused'], href: link('review', 'channels') }));
    const { unverified, verified } = review.totals;
    nodes.push(node('review', ['노래방 영상 검수', 'Karaoke video review'], link('review', 'queue'), unverified > 0 ? [`${unverified}개 남음`, `${unverified} left`] : [`${verified}개 끝남`, `${verified} done`], bad, unverified > 0 ? 'primary' : verified > 0 ? 'success' : 'neutral'));
  } else nodes.push(unread('review', ['노래방 영상 검수', 'Karaoke video review'], link('review')));

  if (pronunciation) {
    const n = pronunciation.pendingSuggestions;
    const href = link('pronunciation', 'pron-suggestions');
    nodes.push(node('pronunciation', ['발음 가사', 'Pronunciation'], href, n > 0 ? [`제안 ${n}개`, `${n} suggestions`] : ['볼 것 없음', 'Nothing to see'], n > 0 ? [{ tone: 'warning', text: [`손님이 보낸 발음 제안 ${n}개`, `${n} suggestions from visitors`], href }] : [], 'success'));
  } else nodes.push(unread('pronunciation', ['발음 가사', 'Pronunciation'], link('pronunciation')));
  return nodes;
}

/** Set by the operator, with nothing to go wrong: on, off, or which one. */
function switchNodes({ visitors }: MapSources): MapNode[] {
  const ON: Text = ['켜짐', 'On'];
  const OFF: Text = ['꺼짐', 'Off'];
  const make = (id: string, title: Text, value: Text | undefined, on: boolean) => (value ? node(id, title, link(id), value, [], on ? 'success' : 'neutral') : unread(id, title, link(id)));
  const flag = (on: boolean | undefined) => (on === undefined ? undefined : on ? ON : OFF);
  const skin = SKINS.find((entry) => entry.id === visitors?.skin)?.label ?? visitors?.skin;
  return [
    make('microphone', ['휴대폰 마이크', 'Phone microphone'], flag(visitors?.microphone), visitors?.microphone === true),
    make('skins', ['디자인 스킨', 'Design skins'], skin === undefined ? undefined : [skin, skin], true),
    make('ads', ['광고·홍보', 'Ads'], flag(visitors?.ads), visitors?.ads === true),
  ];
}

function otherNodes({ status, rooms }: MapSources): { rooms: MapNode; server: MapNode; errors: MapNode } {
  const server = link('overview');
  const errors = link('errors');
  const { lastHour, last24h } = status?.errors ?? { lastHour: 0, last24h: 0 };
  return {
    rooms: rooms ? node('rooms', ['룸 (TV·리모컨)', 'Rooms (TV, remotes)'], link('rooms'), rooms.enabled ? [`지금 ${rooms.total}개`, `${rooms.total} now`] : ['꺼 둠', 'Switched off'], [], rooms.enabled ? 'success' : 'neutral') : unread('rooms', ['룸 (TV·리모컨)', 'Rooms (TV, remotes)'], link('rooms')),
    server: status ? node('server', ['서버', 'Server'], server, status.database.ok ? ['정상', 'Running'] : ['문제 있음', 'Trouble'], status.database.ok ? [] : [{ tone: 'danger', text: ['데이터베이스에 연결되지 않음', 'the database is not reached'], href: server }], 'success') : unread('server', ['서버', 'Server'], server),
    errors: status
      ? node(
          'errors',
          ['오류 기록', 'Error log'],
          errors,
          [`24시간 ${last24h}건`, `${last24h} in 24 h`],
          lastHour > 0 ? [{ tone: 'danger', text: [`최근 1시간에 오류 ${lastHour}건`, `${lastHour} errors in the last hour`], href: errors }] : last24h > 0 ? [{ tone: 'warning', text: [`최근 24시간에 오류 ${last24h}건`, `${last24h} errors in the last 24 hours`], href: errors }] : [],
          'success',
        )
      : unread('errors', ['오류 기록', 'Error log'], errors),
  };
}

export function buildMap(sources: MapSources): MapLane[] {
  const { rooms, server, errors } = otherNodes(sources);
  return [
    { id: 'songs', title: ['노래 준비', 'Songs'], nodes: songNodes(sources) },
    { id: 'dance', title: ['춤·뮤비', 'Dances, videos'], nodes: danceNodes(sources) },
    { id: 'visitors', title: ['손님 화면', 'Visitors'], nodes: [rooms, ...switchNodes(sources)] },
    { id: 'operations', title: ['운영', 'Operations'], nodes: [server, errors] },
  ];
}

export function countIssues(lanes: readonly MapLane[]): { danger: number; warning: number } {
  const issues = lanes.flatMap((lane) => lane.nodes.flatMap((item) => item.issues));
  const danger = issues.filter((issue) => issue.tone === 'danger').length;
  return { danger, warning: issues.length - danger };
}
