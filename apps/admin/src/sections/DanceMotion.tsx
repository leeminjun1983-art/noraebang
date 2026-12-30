'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FollowTrack, doubtfulTimes, findAdvice, findAgreement, learnedOutdated, oneDancer, reviewDance, type FeetSeen, type FollowAnswer, type LearnedDance, type Pose } from '@gk/dance-coach';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, Notice, cn } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import { hashFocus, hashTo } from '@/lib/focus';
import { runAutoLearning, type AutoStatus } from '@/lib/learn/auto';
import { drawPose } from '@/lib/learn/draw';
import { fetchLearned } from '@/lib/learn/fetch';
import { finishScanned } from '@/lib/learn/finish';
import { motionDone, motionItems, motionNext, startGuessed, type AttemptReason, type FindIntake, type FindSong, type LearnAttempt, type LearnedSummary, type LearnProgress, type LearnQueue, type ListingCheck, type MotionItem, type MotionNext, type SongLinkView } from '@gk/dance-board';
import { findProblems, lookedFor, nextDance, severalPeople, slowStretches, type DanceProblem, type Fix, type ProblemBoard } from '@/lib/learn/problems';
import { stoppedAt } from '@/lib/learn/resume';
import { scanItem } from '@/lib/learn/scan';
import { canShareTab, notShared } from '@/lib/learn-capture';
import { LearnSession, type FollowQuestion } from '@/lib/learn/session';
import { passSharing, runLog } from '@/lib/learn/run-log';
import { songsLeft } from '@/lib/learn/through';
import { takeHandover, type WorkBoard } from '@/lib/learn/work';
import { useRunningSignal } from '@/lib/running';
import { useStayAwake } from '@/lib/stay-awake';
import { useAdminLang, useTx, type Tx } from '@/lib/tx';
import { AutoScanBar, QUEUE_SHOWN } from './dance/AutoScanBar';
import { DanceSettings } from './dance/DanceSettings';
import { MotionDetails } from './dance/MotionDetails';
import { MotionNextStep } from './dance/MotionNextStep';
import { MotionPlayer } from './dance/MotionPlayer';
import { PersonPicker } from './dance/PersonPicker';
import { ProblemList } from './dance/ProblemList';
import { SCAN_PLAYER_WIDTH, ScanSide } from './dance/ScanSide';
import { SongVideos } from './dance/SongVideos';
import type { StuckSongs } from './dance/StuckList';
import { reasonText } from './dance/texts';

type Message = { tone: 'info' | 'success' | 'warning' | 'danger'; text: string; /** D-165: this song is finished, on to the next one. */ next?: boolean; /** D-188: the button that goes on with all songs stands beside it. */ goOn?: boolean };
interface Data {
  songs: FindSong[];
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
  /** What the automatic scan takes next, and what visitors are listed (null: could not be read). */
  queue: LearnQueue | null;
  listing: Record<string, ListingCheck[]> | null;
  /** D-157: what is wrong, over all songs (null: could not be read). */
  board: ProblemBoard | null;
  /** D-188: the songs of the work list, for the one button that goes through all (null: could not be read). */
  work: WorkBoard | null;
}
type Tab = 'todo' | 'settings';
const AUTO_OFF: AutoStatus = { running: false, kept: 0, review: 0, filtered: 0, timed: 0, current: '', note: '', dancers: null };
/** From this many videos on, the list has a search box. */
const SEARCH_FROM = 10;

type StateBadge = { ko: string; en: string; tone: 'success' | 'warning' | 'danger' | 'primary' | 'neutral' };
/** D-152: the list says what is to be done with each video, not only that something is. */
const TODO: Record<Exclude<MotionNext, 'none'>, StateBadge> = {
  scan: { ko: '스캔 전', en: 'To scan', tone: 'neutral' },
  rescan: { ko: '다시 스캔 필요', en: 'Scan again', tone: 'danger' },
  song: { ko: '노래 연결 필요', en: 'Song needed', tone: 'warning' },
  timing: { ko: '시간 맞추기 필요', en: 'To time', tone: 'warning' },
  finish: { ko: '확인하고 완료', en: 'Check and finish', tone: 'primary' },
  renew: { ko: '다시 스캔 필요', en: 'Scan again', tone: 'warning' },
  spare: { ko: '예비 영상, 안 씀', en: 'Spare, not used', tone: 'neutral' },
};
const badgeOf = (item: MotionItem): StateBadge => {
  const next = motionNext(item);
  // D-200: taken off the motion review by a person.
  if (next === 'spare' && item.find.solo === false) return { ko: '댄스모션에서 뺌', en: 'Taken off', tone: 'neutral' };
  if (next !== 'none') return TODO[next];
  return item.state === 'merged' ? { ko: '다른 영상에 합쳐짐', en: 'Merged', tone: 'primary' } : { ko: '손님이 쓰는 중', en: 'In use', tone: 'success' };
};
const FAILED: Partial<Record<AttemptReason, [string, string]>> = {
  unplayable: ['영상이 재생되지 않았습니다.', 'The video did not play.'],
  too_long: ['영상이 너무 깁니다.', 'The video is too long.'],
  no_dancer: ['춤추는 사람을 찾지 못했습니다.', 'Nobody dancing was found.'],
  camera_cuts: ['카메라가 너무 자주 바뀝니다.', 'The camera cuts too often.'],
  low_coverage: ['사람이 보이는 시간이 절반도 안 됩니다.', 'The dancer is seen less than half of the time.'],
};
const failedText = (tx: Tx, reason: AttemptReason): string => (FAILED[reason] ? tx(...FAILED[reason]!) : reasonText(tx, reason));
/** Other videos of the song compared with the open one. */
const COMPARED_MAX = 4;

const itemsOf = (data: Data): MotionItem[] => motionItems(data.songs, data.learned, data.links, data.attempts);

const failure = (tx: Tx, error: unknown): Message => ({ tone: 'danger', text: tx(`하지 못했습니다. 잠시 뒤 다시 해 주세요. (${isAppError(error) ? error.message : String(error)})`, `It did not work. Try again in a while. (${isAppError(error) ? error.message : String(error)})`) });

/**
 * D-139 — 댄스모션검수, the second step: the dance videos of one person sent on from
 * 안무영상검수. Their moves are read by the program one after another; a person watches the video
 * beside the moves, looking at the places the program doubts, and gives them to visitors or has
 * them read again. What to do now stands above the video (D-152). The automatic scan, what it read
 * and the settings are here too, instead of on an earlier screen of their own (D-154). The start against the song is the one already set in the first step.
 */
export function DanceMotionSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  // D-165: the work on a song ended here, with something to say.
  useEffect(() => {
    const text = takeHandover();
    if (text) setMessage({ tone: 'success', text });
  }, []);
  // D-148: the map names the song and the video to open.
  const [picked, setPicked] = useState<string | null>(() => (hashFocus('dance').length === 2 ? hashFocus('dance').join('>') : null));
  /** The list open (null: the one the opened video is in). */
  const [tab, setTab] = useState<Tab | null>(() => (hashFocus('dance')[0] === 'settings' ? 'settings' : null));
  const [query, setQuery] = useState('');
  const [auto, setAuto] = useState<AutoStatus>(AUTO_OFF);
  /** D-188: the scan of collected videos was started here: what it did stays to be seen. */
  const [autoRan, setAutoRan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<{ text: string; key: string } | null>(null);
  const [progress, setProgress] = useState<LearnProgress | null>(null);
  const [dance, setDance] = useState<LearnedDance | null>(null);
  /** The stored moves were changed without a new scan: loaded again. */
  const [turned, setTurned] = useState(0);
  const [others, setOthers] = useState<LearnedDance[]>([]);
  /** The videos of the open one that its players were refused. */
  const [refused, setRefused] = useState<{ key: string; song?: boolean; dance?: boolean }>({ key: '' });
  /** D-160: whom to follow is asked now; and where the people pressed were, for scanning a video again. */
  const [question, setQuestion] = useState<FollowQuestion | null>(null);
  const reply = useRef<((answer: FollowAnswer) => void) | null>(null);
  const tracks = useRef(new Map<string, FollowTrack>());
  const answer = (given: FollowAnswer) => {
    setQuestion(null);
    reply.current?.(given);
    reply.current = null;
  };
  const on = useRef(false);
  const box = useRef<HTMLDivElement | null>(null);
  const figure = useRef<HTMLCanvasElement | null>(null);
  const session = useRef<LearnSession | null>(null);
  const tool = () =>
    (session.current ??= new LearnSession({
      box: () => box.current,
      locale: lang,
      onShareEnded: () => {
        on.current = false;
        session.current?.stop(false);
      },
    }));

  const load = async (): Promise<Data> => {
    const [finds, learned, links, attempts, queue, listing, board, work] = await Promise.all([
      adminApi<{ songs: FindSong[] }>('/dance/finds'),
      adminApi<{ learned: LearnedSummary[] }>('/dance/learned'),
      adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links'),
      adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
      adminApi<LearnQueue>(`/dance/learn-queue?limit=${QUEUE_SHOWN}`).catch(() => null),
      adminApi<{ listing: Record<string, ListingCheck[]> }>('/dance/learned-listing').then((answer) => answer.listing, () => null),
      adminApi<ProblemBoard>('/dance/problems').catch(() => null),
      adminApi<{ work: WorkBoard }>('/dance/work').then((answer) => answer.work, () => null),
    ]);
    const loaded: Data = { songs: finds.songs, learned: learned.learned, links: links.links, attempts: attempts.attempts, queue, listing, board, work };
    setData(loaded);
    return loaded;
  };
  /** D-181: a scanned dance needs no press: given to visitors at once, and looked at in 완성된 댄스곡 when there is time. */
  const gone = useRef(false);
  const finishedText = (count: number) => tx(`스캔이 끝난 ${count}곡을 완료했습니다. 시간 날 때 "완성된 댄스곡"의 "검수할 것"에서 봐 주세요.`, `${count} scanned songs are finished. Look at them under "To review" in "Finished dance songs" when you have time.`);
  const finishWaiting = async () => {
    const count = await finishScanned();
    if (gone.current || count === 0) return;
    await load();
    const text = finishedText(count);
    setMessage((before) => (before ? { ...before, text: `${before.text} ${text}` } : { tone: 'success', text }));
  };
  useEffect(() => {
    // Set again by React's second run of effects in development.
    gone.current = false;
    // The earlier address of what is done.
    if (hashFocus('dance')[0] === 'done') window.location.replace(hashTo('dance-songs'));
    load()
      .then(finishWaiting)
      .catch((error: unknown) => setMessage(failure(tx, error)));
    return () => {
      gone.current = true;
      on.current = false;
      session.current?.dispose();
      session.current = null;
    };
  }, []);

  const items = useMemo(() => (data ? itemsOf(data) : []), [data]);
  const asked = items.find((entry) => entry.key === picked);
  // D-158: what is done is listed in "완성된 댄스곡"; one of them is opened here with its song's other videos.
  const view = tab === 'settings' ? tab : asked && motionDone(asked) && tab !== 'todo' ? 'done' : 'todo';
  // D-188: a spare one is nobody's work.
  const lists = { todo: items.filter((entry) => !motionDone(entry) && (motionNext(entry) !== 'spare' || entry.key === picked)), done: items.filter(motionDone) };
  const listed = view === 'settings' ? [] : view === 'todo' ? lists.todo : lists.done.filter((entry) => entry.song.songVideoId === asked?.song.songVideoId);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = listed.filter((entry) => words.every((word) => `${entry.find.title} ${entry.song.title} ${entry.find.danceVideoId}`.toLowerCase().includes(word)));
  const renew = lists.done.filter((entry) => motionNext(entry) === 'renew').length;
  const item = (running && items.find((entry) => entry.key === running.key)) || (listed.find((entry) => entry.key === picked) ?? matching[0] ?? null);
  useStayAwake(running !== null);
  useRunningSignal(running ? 'scan' : null, (running && items.find((entry) => entry.key === running.key)?.song.title) || '', () => stop());
  const reading = running ? items.find((entry) => entry.key === running.key)?.find.durationSec : null;
  const unread = items.filter((entry) => entry.state === 'read');
  /** D-188: how many songs "작업 시작" goes through, here as in 안무영상검수. */
  const left = data?.work && canShareTab() ? songsLeft(data.songs, { ...data, work: data.work }).size : 0;
  const locked = busy || running !== null;
  // D-140: one sent by the program counts once a person confirmed its moves or took it back.
  const confirmed = new Set(items.filter((entry) => entry.state === 'shown').map((entry) => entry.find.danceVideoId));
  const agreement = findAgreement(
    (data?.songs ?? []).flatMap((song) => song.finds.map((find) => ({ advice: find.look === null ? null : findAdvice(find.look, find.checks), solo: find.solo === true && oneDancer(find.look, find.checks) && !confirmed.has(find.danceVideoId) ? null : find.solo }))),
  );

  // The open one's moves, and those read from the song's other videos.
  const openId = item?.learned ? item.find.danceVideoId : null;
  const version = item?.learned?.learnedAt ?? '';
  const siblings = item ? items.filter((entry) => entry.song === item.song && entry.key !== item.key && entry.learned).slice(0, COMPARED_MAX).map((entry) => entry.find.danceVideoId).join(',') : '';
  useEffect(() => {
    setDance(null);
    setOthers([]);
    if (!openId) return;
    let live = true;
    void fetchLearned(openId).then((own) => live && setDance(own), () => undefined);
    void Promise.all(siblings.split(',').filter(Boolean).map((id) => fetchLearned(id).catch(() => null))).then((all) => live && setOthers(all.flatMap((one) => one ?? [])));
    return () => {
      live = false;
    };
  }, [openId, version, siblings, turned]);
  const review = useMemo(() => (dance ? reviewDance(dance, others) : null), [dance, others]);

  // D-157: what the program finds wrong in the open one, kept on the server until it is finished.
  const found = useMemo(() => (item ? findProblems(item, review, refused.key === item.key ? refused : {}) : []), [item, review, refused]);
  const judged = item && !motionDone(item) && !running && (review !== null || !item.learned) ? `${item.key} ${version} ${found.map((one) => one.problem).join(' ')}` : '';
  useEffect(() => {
    if (!judged || !item) return;
    void adminApi<ProblemBoard>(`/dance/problems/${item.find.danceVideoId}`, { method: 'PUT', body: { songVideoId: item.song.songVideoId, found: found.map((one) => one.problem), looked: lookedFor(review) } }).then(
      (board) => setData((before) => before && { ...before, board }),
      () => undefined,
    );
  }, [judged]);
  const tries = (problem: DanceProblem) => data?.board?.open.find((one) => one.problem === problem && one.danceVideoId === item?.find.danceVideoId && one.songVideoId === item.song.songVideoId)?.tries ?? 0;
  const playerRefused = (target: MotionItem, which: 'song' | 'dance', code: string) => {
    setRefused((before) => ({ ...(before.key === target.key ? before : {}), key: target.key, [which]: true }));
    // Known from now on, everywhere (D-143).
    if (which === 'song') void adminApi(`/dance/finds/songs/${target.song.songVideoId}/refused`, { method: 'POST', body: { code } }).catch(() => undefined);
  };

  const act = async (work: () => Promise<Message | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const said = await work();
      await load();
      setMessage(said);
    } catch (error) {
      setMessage(isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED' ? overQuota : failure(tx, error));
    } finally {
      setBusy(false);
    }
  };

  /** Reads one video and stores what came out; what to tell the operator, or null when stopped. */
  const readOne = async (target: MotionItem, slow: Array<{ fromSec: number; toSec: number }>, pick = false): Promise<{ kept: boolean; text: string } | null> => {
    const { find } = target;
    // D-160: a person pressed anew; one pressed before is followed again, asked for when not known any more.
    if (pick) tracks.current.delete(find.danceVideoId);
    const track = pick || (target.learned?.quality?.picked && !target.learned.quality.crowd) ? (tracks.current.get(find.danceVideoId) ?? new FollowTrack()) : null;
    if (track) tracks.current.set(find.danceVideoId, track);
    const name = find.title || find.danceVideoId;
    const result = await scanItem(tool(), target, { slow, pick, track, ask: (asked) => new Promise((resolve) => { reply.current = resolve; setQuestion(asked); }) }, {
      isOn: () => on.current,
      progress: setProgress,
      pose: (pose: Pose | null, feet?: FeetSeen | null) => drawPose(figure.current, pose, feet),
      again: (rate, pass, score) => {
        runLog.pass(pass, score);
        setRunning({ key: target.key, text: tx(`${pass}번째 스캔 중 (${rate}배 이하로 더 천천히) · ${name}`, `Reading, pass ${pass} (${rate}× at most) · ${name}`) });
      },
    });
    if (result.kind === 'stopped') return null;
    if (result.kind === 'failed') return { kept: false, text: failedText(tx, result.reason) };
    if (result.kind === 'worse') return { kept: false, text: tx(`다시 스캔한 것(${result.score}점)이 전보다 나빠서 전에 스캔한 것(${result.before}점)을 그대로 두었습니다.`, `This reading (${result.score}) is worse than the one before (${result.before}), which was kept.`) };
    return { kept: true, text: result.kind === 'merged' ? tx('같은 노래의 다른 영상과 동작이 같아 하나로 합쳤습니다.', 'The same moves as another video of the song: merged with it.') : tx(`방금 스캔이 끝나 저장했습니다 (품질 ${result.score}점).`, `Just scanned and stored (quality ${result.score}).`) };
  };
  /** Shares the tab and loads the reader; what to tell the operator when it cannot. */
  const prepare = async (): Promise<Message | null> => {
    if (!tool().shared && !(await tool().share())) return { tone: 'warning', text: tx(...notShared()) };
    if (!(await tool().loadEngine())) return { tone: 'danger', text: tx('동작을 읽는 프로그램을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.', 'The motion reader could not be loaded. Check the connection and try again.') };
    return null;
  };
  /** D-188: the one button for many songs: 안무영상검수 does the work, with the tab shared here. */
  const goOn = async () => {
    if (on.current) return;
    if (!tool().shared && !(await tool().share())) return setMessage({ tone: 'warning', text: tx(...notShared()) });
    runLog.begin();
    leave();
  };
  const leave = () => {
    const stream = session.current?.release();
    if (!stream) return;
    passSharing(stream);
    window.location.hash = hashTo('dance-videos');
  };
  const readAll = async (targets: MotionItem[], slow: Array<{ fromSec: number; toSec: number }> = [], pick = false) => {
    if (on.current || targets.length === 0) return;
    on.current = true;
    setMessage(null);
    setTab(motionDone(targets[0]!) ? null : 'todo');
    setPicked(targets[0]!.key);
    setRunning({ key: targets[0]!.key, text: tx('준비하는 중', 'Getting ready') });
    let kept = 0;
    let done = 0;
    let said: Message | null = null;
    let goesOn = false;
    runLog.begin();
    try {
      said = await prepare();
      if (said) return;
      for (const [index, target] of targets.entries()) {
        if (!on.current) break;
        const others = data?.work ? [...songsLeft(data.songs, { ...data, work: data.work })].filter((id) => id !== target.song.songVideoId) : [];
        const name = target.song.title || target.find.title || target.find.danceVideoId;
        const following = others[0] ? data?.songs.find((one) => one.songVideoId === others[0])?.title || data?.work?.items.find((one) => (one.songVideoId || String(one.id)) === others[0])?.name || others[0] : '';
        runLog.song({ name, next: following, after: others.length });
        setProgress(null);
        setPicked(target.key);
        setRunning({ key: target.key, text: tx(`동작 스캔 중 ${index + 1}/${targets.length} · ${target.find.title || target.find.danceVideoId}`, `Reading ${index + 1}/${targets.length} · ${target.find.title || target.find.danceVideoId}`) });
        const result = await readOne(target, slow, pick);
        if (!result) break;
        done += 1;
        if (result.kept) kept += 1;
        // D-181: given to visitors at once; said to be done only when it is.
        const given = result.kept ? await finishScanned() : 0;
        said = { tone: result.kept ? 'success' : 'warning', text: targets.length === 1 ? result.text : tx(`스캔이 끝났습니다. ${done}개 가운데 ${kept}개를 저장했습니다. 하나씩 눌러 다음 할 일을 해 주세요.`, `Scanning is done: ${kept} of ${done} stored. Open each for what comes next.`) };
        if (given > 0) said = { ...said, text: `${said.text} ${finishedText(given)}` };
        const now = await load();
        const after = itemsOf(now).find((entry) => entry.key === target.key);
        runLog.end(after && motionDone(after) ? { name, end: 'done', text: after.score === null ? '' : tx(`${after.score}점`, `Scored ${after.score}`) } : { name, end: 'held', text: result.text });
        // On with the other songs, as in 안무영상검수: with something to do, or being looked for. Not when the operator finishes each one.
        const byItself = await adminApi<{ value: { autoFinish: boolean } }>('/settings/dance.learn').then(({ value }) => value.autoFinish, () => false);
        goesOn = byItself && !pick && on.current && now.work !== null && (songsLeft(now.songs, { ...now, work: now.work }).size > 0 || (await adminApi<StuckSongs>('/dance/stuck').then((answer) => answer.looking > 0, () => false)));
      }
      if (done < targets.length) {
        // The whole readings before the stop may have been stored.
        const now = await load();
        const before = itemsOf(now).find((entry) => entry.key === targets[done]!.key)?.score ?? null;
        const halfway = stoppedAt(targets[done]!.find.danceVideoId) !== null;
        said = {
          tone: 'info',
          goOn: true,
          text: `${tx('스캔을 멈췄습니다.', 'Stopped.')} ${halfway ? tx('다시 시작하면 멈춘 자리부터 이어집니다(새로고침하면 처음부터).', 'Started again it goes on where it stopped (after a reload, from the beginning).') : tx('방금 멈춘 스캔은 저장하지 않았습니다.', 'The scan that ran was not stored.')}${before === null ? '' : ` ${tx(`아래에 보이는 ${before}점은 끝까지 읽은 스캔의 결과입니다.`, `The score of ${before} below is of the last whole scan.`)}`}`,
        };
      }
    } catch (error) {
      said = failure(tx, error);
    } finally {
      on.current = false;
      answer('absent');
      setRunning(null);
      setMessage(said);
      runLog.halt();
      if (goesOn && !gone.current && tool().shared) leave();
    }
  };
  /** D-154: what is not scanned under "할 일" first, then the collected videos, until nothing is left or it is turned off. */
  const autoScan = async (targets: MotionItem[]) => {
    if (on.current) return;
    on.current = true;
    setAutoRan(true);
    runLog.begin();
    setMessage(null);
    setTab('todo');
    setPicked(null);
    let own: AutoStatus = { ...AUTO_OFF, running: true };
    const say = (change: Partial<AutoStatus>) => setAuto((own = { ...own, ...change }));
    say({ current: tx('준비하는 중', 'Getting ready') });
    setRunning({ key: '', text: '' });
    let said: Message | null = null;
    let stopped = false;
    try {
      said = await prepare();
      if (said) return;
      for (const target of targets) {
        if (!on.current) break;
        setProgress(null);
        say({ current: target.find.title || target.find.danceVideoId });
        setRunning({ key: target.key, text: '' });
        const result = await readOne(target, []);
        if (!result) break;
        say(result.kept ? { kept: own.kept + 1 } : { review: own.review + 1 });
        await load();
      }
      if (!on.current) return;
      setRunning({ key: '', text: '' });
      const before = own;
      await runAutoLearning(tool(), {
        isOn: () => on.current,
        status: (status) => say({ ...status, running: true, kept: before.kept + status.kept, review: before.review + status.review }),
        progress: setProgress,
        pose: (pose, feet) => drawPose(figure.current, pose, feet),
        reload: async () => {
          await load();
        },
        tx,
      });
    } catch (error) {
      said = failure(tx, error);
    } finally {
      stopped = !on.current;
      on.current = false;
      answer('absent');
      setRunning(null);
      say({ running: false, current: '', dancers: null });
      setMessage(said ?? (stopped ? { tone: 'info', text: tx('자동 스캔을 껐습니다. 끝까지 스캔한 영상만 저장했습니다.', 'The automatic scan is off. Only what was read to the end is stored.') } : null));
      if (!gone.current) await finishWaiting().catch(() => undefined);
    }
  };
  const stop = () => {
    on.current = false;
    session.current?.stop(false);
  };

  const linkSong = (target: MotionItem, songVideoId: string) =>
    act(async () => {
      await adminApi(`/dance/learned/${target.find.danceVideoId}/songs`, { method: 'POST', body: { songVideoId } });
      setPicked(`${songVideoId}>${target.find.danceVideoId}`);
      return { tone: 'success', text: tx('노래를 연결했습니다. 다음은 시작 시간을 맞출 차례입니다.', 'The song is linked. Next, its start is timed.') };
    });
  /** Puts a video only the scan knows on its song's list; false when it does not play here. */
  const putOnList = async ({ song, find }: MotionItem): Promise<boolean> => {
    if (song.finds.includes(find)) return true;
    const { intake } = await adminApi<{ intake: FindIntake }>(`/dance/finds/songs/${song.songVideoId}/videos`, { method: 'POST', body: { text: find.danceVideoId } });
    return intake.added + intake.known > 0;
  };
  const overQuota: Message = { tone: 'warning', text: tx('오늘 유튜브에 물어볼 수 있는 횟수를 다 썼습니다. 오후 5시가 지나 다시 눌러 주세요.', "Today's YouTube budget is used up. Try again tomorrow.") };
  /** Timed in 안무영상검수; a video only the automatic scan knows is put on the song's list there first (D-154). */
  const toTiming = async (target: MotionItem) => {
    const { song, find } = target;
    if (!target.sent) {
      setBusy(true);
      setMessage(null);
      try {
        if (!(await putOnList(target))) {
          setMessage({ tone: 'warning', text: tx('이 안무 영상은 지금 우리 사이트에서 재생되지 않아 시간을 맞출 수 없습니다. 목록에서 빼고 다른 영상을 써 주세요.', 'This dance video does not play inside this site now, so it cannot be timed. Take it off and use another one.') });
          return;
        }
        await adminApi(`/dance/finds/songs/${song.songVideoId}/videos/${find.danceVideoId}`, { method: 'PUT', body: { solo: true, ...(find.offsetSec === 0 ? {} : { offsetSec: find.offsetSec }) } });
      } catch (error) {
        setMessage(isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED' ? overQuota : failure(tx, error));
        return;
      } finally {
        setBusy(false);
      }
    }
    window.location.hash = hashTo('dance-videos', 'check', song.songVideoId, 'dance', find.danceVideoId);
  };

  /** What the song's videos were scanned or tried already: not offered as the next one. */
  const tried = new Set([...(data?.learned ?? []), ...(data?.attempts ?? [])].map((one) => one.danceVideoId));
  /** Sends one more dance video of the song on to be scanned, looked for on YouTube when none is known; its item, or null. */
  const sendNext = async (songVideoId: string, song: FindSong | undefined, skip: string): Promise<MotionItem | null> => {
    const known = new Set([...tried, skip]);
    const next =
      (song ? nextDance(song, known) : null) ??
      (await adminApi<{ songs: FindSong[] }>(`/dance/finds/songs/${songVideoId}/search`, { method: 'POST', body: {} }).then((answer) => {
        const found = answer.songs.find((one) => one.songVideoId === songVideoId);
        return found ? nextDance(found, known) : null;
      }));
    if (!next) return null;
    return sendOn(songVideoId, next.danceVideoId);
  };
  const sendOn = async (songVideoId: string, danceVideoId: string): Promise<MotionItem | null> => {
    await adminApi(`/dance/finds/songs/${songVideoId}/videos/${danceVideoId}`, { method: 'PUT', body: { solo: true } });
    return itemsOf(await load()).find((one) => one.key === `${songVideoId}>${danceVideoId}`) ?? null;
  };
  /** Another dance video of the song: `before` is done first, then it is scanned, at once if the tab is shared. */
  const another = async (target: MotionItem, find: () => Promise<MotionItem | null>, before?: () => Promise<void>) => {
    if (on.current) return;
    setBusy(true);
    setMessage(null);
    let next: MotionItem | null = null;
    try {
      // The sharing window only opens right after a press: asked first when there surely is something to scan.
      if (nextDance(target.song, new Set([...tried, target.find.danceVideoId])) && !tool().shared) await tool().share();
      await before?.();
      next = await find();
      if (!next) await load();
      setTab(null);
      setPicked(next?.key ?? null);
      setMessage(
        next
          ? { tone: 'info', text: tx('같은 노래의 다른 안무 영상을 올렸습니다. "스캔 시작"을 눌러 주세요.', 'Another dance video of the song is ready. Press "Start the scan".') }
          : { tone: 'warning', text: tx('이 노래의 다른 안무 영상을 찾지 못했습니다. 왼쪽 "이 곡에서 스캔한 영상" 칸에 안무 영상 링크를 넣어 주세요.', 'No other dance video of this song was found. Enter a link on the left.') },
      );
    } catch (error) {
      setMessage(isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED' ? overQuota : failure(tx, error));
    } finally {
      setBusy(false);
    }
    if (next && tool().shared) await readAll([next]);
  };
  const scanLink = (target: MotionItem, danceVideoId: string) => {
    const songId = target.song.songVideoId;
    return another(target, async () => {
      const { intake } = await adminApi<{ intake: FindIntake }>(`/dance/finds/songs/${songId}/videos`, { method: 'POST', body: { text: danceVideoId } });
      return intake.added + intake.known > 0 ? sendOn(songId, danceVideoId) : null;
    });
  };
  /** The dance video itself is no good: off the song's list for the reason pressed, with what was read from it. */
  const leaveOut = async (target: MotionItem, problem: DanceProblem) => {
    const { song, find } = target;
    if (!song.songVideoId || !(await putOnList(target))) {
      await adminApi(`/dance/exclude/${find.danceVideoId}`, { method: 'POST', body: { songVideoId: song.songVideoId, title: find.title.slice(0, 300) } });
      return;
    }
    if (target.learned) await adminApi(`/dance/learned/${find.danceVideoId}`, { method: 'DELETE' });
    await adminApi(`/dance/learn-attempts/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, title: find.title.slice(0, 200), status: 'skipped', reason: 'operator', coverage: 0 } });
    const body = problem === 'dance_unplayable' || problem === 'dance_other' ? { verdict: 'drop', reasons: ['other'] } : { solo: false };
    await adminApi(`/dance/finds/songs/${song.songVideoId}/videos/${find.danceVideoId}`, { method: 'PUT', body });
  };
  /** D-157 — a problem was pressed: kept, and put right as far as the program can. */
  const fix = async (target: MotionItem, problem: DanceProblem, how: Fix, link: string, at: number) => {
    const { song, find } = target;
    const songUrl = `/dance/finds/songs/${song.songVideoId}`;
    const keep = (fixed = false) => adminApi(`/dance/problems/${find.danceVideoId}`, { method: 'POST', body: { songVideoId: song.songVideoId, problem, fixed } });
    if (how === 'timing') {
      await keep().catch(() => undefined);
      return toTiming(target);
    }
    if (how === 'rescan') {
      // Not waited for: the sharing window only opens right after a press.
      void keep().catch(() => undefined);
      const doubts = learnedOutdated(target.learned?.quality) ? [] : doubtfulTimes(review?.stretches ?? []);
      // Fingers and face were hardly read anywhere: all of it slower.
      return readAll([target], problem === 'motion_detail' ? slowStretches([], 0) : slowStretches(doubts, at));
    }
    if (how === 'nextDance') {
      const wrongVideo = problem.startsWith('dance_') && !motionDone(target);
      return another(target, () => sendNext(song.songVideoId, song.finds.length > 0 ? song : undefined, find.danceVideoId), async () => {
        await keep();
        if (wrongVideo) await leaveOut(target, problem);
      });
    }
    return act(async () => {
      if (how === 'mirror') {
        if (song.songVideoId) await putOnList(target);
        const { mirrored } = await adminApi<{ mirrored: boolean }>(`/dance/mirrored?videoId=${find.danceVideoId}`);
        await adminApi(`/dance/mirrored/${find.danceVideoId}`, { method: 'PUT', body: { mirrored: !mirrored } });
        await keep(true);
        setTurned((count) => count + 1);
        return { tone: 'success', text: tx('왼쪽과 오른쪽을 바꿨습니다. 이 영상은 다음에 스캔해도 이렇게 읽습니다.', 'Left and right are swapped, for later scans of this video too.') };
      }
      await putOnList(target);
      await keep();
      const answer = await adminApi<{ swapped: string | null; retime?: boolean; others?: number }>(`${songUrl}/${how === 'standard' ? 'standard' : 'swap'}`, { method: 'POST', body: how === 'songLink' ? { link } : {} });
      if (!answer.swapped) return { tone: 'warning', text: tx('바꿀 노래방 영상을 찾지 못했습니다. "다른 노래"를 눌러 맞는 영상 링크를 넣어 주세요.', 'No karaoke video to change to was found. Press "Another song" and enter a link.') };
      setTab(null);
      setPicked(`${answer.swapped}>${find.danceVideoId}`);
      const alike = how === 'standard' && answer.retime === false;
      const others = answer.others ? tx(` 같은 문제가 있던 다른 곡 ${answer.others}개도 고쳤습니다.`, ` ${answer.others} other song(s) with the same trouble too.`) : '';
      return { tone: 'success', text: (alike ? tx('일반 반주로 바꿨습니다. 시작 시간은 그대로입니다.', 'Changed to the ordinary backing track; the start stays.') : tx('노래방 영상을 바꿨습니다. 다음은 시작 시간을 맞출 차례입니다.', 'The karaoke video is changed. Next, its start is timed.')) + others };
    });
  };
  const vote = (danceVideoId: string) =>
    act(async () => {
      await adminApi(`/dance/learned/${danceVideoId}/vote`, { method: 'POST', body: {} });
      setTurned((count) => count + 1);
      return { tone: 'success', text: tx('다른 영상 다수가 추는 동작으로 고쳤습니다.', 'Put right by what most of the videos show.') };
    });

  const publish = (target: MotionItem) =>
    act(async () => {
      const url = `/dance/learned/${target.find.danceVideoId}/songs`;
      // D-167: heard here together with the moves: that is the O of 안무영상검수.
      if (startGuessed(target)) await adminApi(`/dance/finds/songs/${target.song.songVideoId}/videos/${target.find.danceVideoId}`, { method: 'PUT', body: { verdict: 'use' } });
      await adminApi(url, { method: 'POST', body: { songVideoId: target.song.songVideoId } });
      await adminApi(`${url}/${target.song.songVideoId}`, { method: 'PUT', body: { offsetSec: target.find.offsetSec, timingConfirmed: true } });
      await adminApi(`/dance/problems/${target.find.danceVideoId}`, { method: 'DELETE' });
      setTab('todo');
      setPicked(null);
      return { tone: 'success', next: true, text: tx('완료했습니다. "완성된 댄스곡"으로 옮겼고, 이제 손님이 이 동작으로 춤추고 점수를 받습니다.', 'Done and moved to "Finished dance songs": visitors now dance and are scored with these moves.') };
    });
  const unpublish = (target: MotionItem) =>
    act(async () => {
      await adminApi(`/dance/learned/${target.find.danceVideoId}/songs/${target.song.songVideoId}`, { method: 'PUT', body: { timingConfirmed: false } });
      setTab('todo');
      setPicked(target.key);
      return { tone: 'info', text: tx('손님에게서 내렸습니다. "할 일" 칸으로 돌아갔습니다.', 'Taken from visitors; back to "To do".') };
    });
  /** Not one person after all: back to 안무영상검수, and what was read from it goes. */
  const sendBack = (target: MotionItem) =>
    act(async () => {
      const { song, find } = target;
      if (!target.sent) {
        // Known only from its scan: off every list for good (D-122).
        await adminApi(`/dance/exclude/${find.danceVideoId}`, { method: 'POST', body: { songVideoId: song.songVideoId, title: find.title.slice(0, 300) } });
        setPicked(null);
        return { tone: 'info', text: tx('목록에서 뺐습니다. 자동 스캔도 이 영상을 다시 가져오지 않습니다.', 'Off the list. The automatic scan does not take it again.') };
      }
      if (target.learned) await adminApi(`/dance/learned/${find.danceVideoId}`, { method: 'DELETE' });
      // Nor does the automatic scan read it once more.
      await adminApi(`/dance/learn-attempts/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, title: find.title.slice(0, 200), status: 'skipped', reason: 'operator', coverage: 0 } });
      await adminApi(`/dance/finds/songs/${target.song.songVideoId}/videos/${target.find.danceVideoId}`, { method: 'PUT', body: { solo: false } });
      setPicked(null);
      return { tone: 'info', text: tx('목록에서 뺐습니다. 안무 영상으로는 그대로 볼 수 있습니다.', 'Off this list. It can still be watched as a dance video.') };
    });

  const goOnButton = (
    <Button variant="primary" disabled={locked} onClick={() => void goOn()} data-testid="motion-work-start">
      {tx(`작업 시작 (${left}곡)`, `Start (${left} songs)`)}
    </Button>
  );
  const card = 'rounded-skin-md border border-line bg-surface p-3';
  const base = item?.learned?.mergedInto ? items.find((entry) => entry.find.danceVideoId === item.learned?.mergedInto) : null;
  return (
    // D-114: while scanning it fills the window: the larger the picture, the surer the hands and feet.
    <div className={cn('flex flex-col gap-3', running && 'fixed inset-0 z-40 overflow-y-auto bg-canvas p-3')} data-testid="dance-motion" data-wide={running !== null}>
      <div className={cn('flex flex-wrap items-center gap-2', auto.running && 'hidden')}>
        <h2 className="font-display text-xl font-bold">{tx('댄스모션검수', 'Dance motion review')}</h2>
        {data && !running ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label={tx('보기', 'View')}>
            {([
              ['todo', tx('할 일', 'To do')],
              ['settings', tx('설정', 'Settings')],
            ] as const).map(([id, label]) => (
              <Button key={id} size="sm" variant={view === id ? 'primary' : 'secondary'} aria-pressed={view === id} disabled={running !== null} onClick={() => { setTab(id); setPicked(null); setQuery(''); setMessage(null); }} data-testid={`motion-tab-${id}`} data-count={id === 'settings' ? undefined : lists.todo.length}>
                {label} {id === 'settings' ? null : lists.todo.length}
              </Button>
            ))}
            <Button size="sm" variant={view === 'done' ? 'primary' : 'secondary'} disabled={locked} onClick={() => (window.location.hash = hashTo('dance-songs'))} data-testid="motion-to-songs" data-count={lists.done.length}>
              {view === 'done' ? tx('◀ 완성된 댄스곡', '◀ Finished songs') : tx('완성된 댄스곡', 'Finished songs')}
              {renew > 0 ? <span data-testid="motion-renew-count">{tx(`· 다시 스캔 ${renew}`, `· ${renew} to rescan`)}</span> : null}
            </Button>
          </div>
        ) : null}
        <p className="min-w-60 flex-1 text-sm text-muted">{tx('혼자 추는 안무 영상의 동작을 읽어 춤 점수의 정답으로 씁니다.', 'Reads the moves of dances by one person, for the dance score to compare with.')}</p>
        {running && !auto.running ? (
          <Button variant="secondary" onClick={stop} data-testid="motion-stop">
            {tx('■ 멈추기', '■ Stop')}
          </Button>
        ) : null}
      </div>
      {data && view === 'todo' && !running && left > 0 && !message?.goOn ? (
        <section className="flex flex-wrap items-center gap-3 rounded-skin-md border border-line bg-surface p-3" aria-label={tx('여러 곡 이어서 작업', 'Work through the songs')} data-testid="motion-go-on" data-count={left}>
          <p className="min-w-52 flex-1 text-sm text-muted">{tx(`이어서 할 노래 ${left}곡을 한 곡씩 스캔하고 완료합니다. 한 곡이 끝나면 다음 곡으로 저절로 넘어갑니다.`, `Scans and finishes the ${left} songs left, one after another by itself.`)}</p>
          {goOnButton}
        </section>
      ) : null}
      {/* D-188: videos collected from channels are a work of their own, under the settings. */}
      {data && (view === 'settings' || autoRan) && (!running || auto.running) ? <AutoScanBar status={auto} unread={unread} queue={data.queue} locked={locked} tight={false} onStart={() => void autoScan(unread)} onStop={stop} /> : null}
      {running?.text ? (
        <p className="shrink-0 truncate rounded-skin-sm border border-primary px-3 py-2 text-sm font-semibold" role="status" data-testid="motion-running">
          {running.text}
        </p>
      ) : null}
      {message ? (
        <Notice
          tone={message.tone}
          testId="motion-message"
          actionPlacement="end"
          action={
            message.goOn && left > 0 ? (
              goOnButton
            ) : message.next ? (
              <Button variant="primary" onClick={() => (window.location.hash = hashTo('dance-videos'))} data-testid="motion-next-song">
                {tx('다음 곡 작업하러 가기', 'On to the next song')}
              </Button>
            ) : undefined
          }
        >
          {message.text}
        </Notice>
      ) : null}

      {/* The program's own player and what it reads: always in the page, seen only while it reads. */}
      <div className={cn('flex flex-col gap-2', !running && 'hidden')} data-testid="motion-reading">
        {question ? <PersonPicker question={question} onAnswer={answer} /> : null}
        {/* While it is asked the video is paused and out of the way: nothing is ever put over the player. */}
        <div className={cn('grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_12rem]', question && 'hidden')}>
          <div ref={box} className="aspect-video min-h-[200px] min-w-[200px] justify-self-end overflow-hidden rounded-skin-sm bg-black" style={{ width: SCAN_PLAYER_WIDTH }} data-testid="motion-tool-player" />
          <ScanSide figure={figure} progress={progress} seconds={reading ?? null} session={session.current} />
        </div>
      </div>

      {view === 'settings' && !running && data?.board ? <ProblemList board={data.board} /> : null}
      {view === 'settings' && !running ? <DanceSettings /> : null}
      {data && items.length === 0 && view !== 'settings' && !running ? (
        <p className={cn(card, 'py-10 text-center text-muted')} data-testid="motion-empty">
          {tx('아직 보낸 영상이 없습니다. "안무영상검수"에서 혼자 추는 영상을 골라 "댄스모션으로 보내기"를 눌러 주세요.', 'Nothing sent yet. In "Dance video review" pick a dance of one person and press "Send to motion".')}
        </p>
      ) : null}
      {data && items.length > 0 && listed.length === 0 && view !== 'settings' && !running ? (
        <p className={cn(card, 'py-10 text-center text-muted')} data-testid="motion-none">
          {tx(`할 일이 없습니다. 끝난 영상 ${lists.done.length}개는 "완성된 댄스곡"에 있습니다.`, `Nothing to do. The ${lists.done.length} finished are in "Finished dance songs".`)}
        </p>
      ) : null}
      {!data && !message ? <p className="text-muted">{tx('불러오는 중…', 'Loading…')}</p> : null}

      {listed.length > 0 && !running ? (
        <div className="grid items-start gap-3 lg:grid-cols-[12rem_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
          <section className={cn(card, 'flex flex-col gap-2')} aria-label={tx('영상 목록', 'Videos')}>
            {listed.length >= SEARCH_FROM ? (
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tx('제목으로 찾기', 'Find by title')} aria-label={tx('제목으로 찾기', 'Find by title')} className="gk-focusable min-h-11 w-full rounded-skin-sm border border-line bg-canvas px-2 text-fg" data-testid="motion-search" />
            ) : null}
            <ul className="flex max-h-[24rem] flex-col gap-1 overflow-y-auto">
              {matching.map((entry) => (
                <li key={entry.key}>
                  <button type="button" aria-pressed={entry === item} onClick={() => { setPicked(entry.key); setMessage(null); }} className={cn('gk-focusable flex w-full flex-col items-start gap-1 rounded-skin-sm border px-2 py-2 text-start text-sm', entry === item ? 'border-primary bg-surface-alt' : 'border-transparent hover:bg-surface-alt')} data-testid="motion-item" data-video-id={entry.find.danceVideoId} data-state={entry.state}>
                    <span className="line-clamp-2 font-semibold" translate="no">{entry.find.title || entry.find.danceVideoId}</span>
                    <span className="line-clamp-1 text-xs text-muted" translate="no">{entry.song.title}</span>
                    <Badge tone={badgeOf(entry).tone}>{tx(badgeOf(entry).ko, badgeOf(entry).en)}</Badge>
                  </button>
                </li>
              ))}
            </ul>
            {agreement.total > 0 ? <p className="text-xs text-muted" data-testid="motion-agreement">{tx(`혼자 추는지 자동 판정이 맞은 수: ${agreement.agree}/${agreement.total}`, `The program was right on one dancer: ${agreement.agree}/${agreement.total}`)}</p> : null}
          </section>

          {item?.learned || item?.attempt ? (
            <SongVideos
              key={`videos ${item.song.songVideoId}`}
              item={item}
              items={items}
              hasNext={nextDance(item.song, new Set([...tried, item.find.danceVideoId])) !== null}
              locked={locked}
              onOpen={(one) => { setTab(null); setPicked(one.key); setMessage(null); }}
              onMore={() => void another(item, () => sendNext(item.song.songVideoId, item.song.finds.length > 0 ? item.song : undefined, item.find.danceVideoId))}
              onLink={(id) => void scanLink(item, id)}
              onVote={(id) => void vote(id)}
            />
          ) : null}
          </div>

          <section className="flex min-w-0 flex-col gap-2" aria-label={tx('동작 검사', 'Check the moves')}>
            {item === null ? <p className="text-muted">{tx('찾는 영상이 없습니다.', 'No video matches.')}</p> : (
              <>
                <MotionNextStep
                  key={`next ${item.key}`}
                  item={item}
                  into={base?.find.title || item.learned?.mergedInto || ''}
                  failed={item.attempt ? failedText(tx, item.attempt.reason) : ''}
                  found={found.length}
                  doubts={review?.stretches.filter((stretch) => stretch.reasons.length > 0).length ?? 0}
                  locked={locked}
                  ready={dance !== null}
                  several={severalPeople(item)}
                  quiet={left > 0}
                  onPick={() => void readAll([item], [], true)}
                  onScan={() => void readAll([item], learnedOutdated(item.learned?.quality) ? [] : doubtfulTimes(review?.stretches ?? []))}
                  onSong={(songVideoId) => void linkSong(item, songVideoId)}
                  onTiming={() => void toTiming(item)}
                  onFinish={() => void publish(item)}
                  onUnpublish={() => void unpublish(item)}
                />
                <MotionPlayer
                  key={`player ${item.key}`}
                  songVideoId={item.song.songVideoId}
                  danceVideoId={item.find.danceVideoId}
                  offsetSec={item.find.offsetSec}
                  sections={item.find.sections}
                  dance={dance}
                  mirrored={item.find.mirrored}
                  stretches={review?.stretches ?? []}
                  found={found}
                  tries={tries}
                  shown={motionDone(item)}
                  locked={locked}
                  hear={startGuessed(item)}
                  onRefused={(which, code) => playerRefused(item, which, code)}
                  onFix={(problem, how, link, at) => void fix(item, problem, how, link, at)}
                />
                {item.learned && review ? (
                  <p className="text-sm text-muted" data-testid="motion-facts" data-score={item.score ?? ''} data-compared={review.compared}>
                    {tx(`읽기 품질 ${item.score ?? '-'}점 (영상이 얼마나 잘 읽혔는지이며, 춤이 맞다는 뜻은 아닙니다) · `, `Reading quality ${item.score ?? '-'} (how well it was read, not that the dance is right) · `)}
                    {review.compared > 0 ? tx(`같은 노래의 다른 영상 ${review.compared}개와 비교함`, `compared with ${review.compared} other video(s) of the song`) : tx('비교할 다른 영상이 아직 없음', 'no other video of the song to compare with')}
                  </p>
                ) : null}
                <MotionDetails item={item} dance={dance} listing={data?.listing ?? null} className={cn(card, 'py-1')} />
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                  <span className="min-w-60 flex-1">{tx('여러 명이 추거나 쓰지 않을 영상이면 목록에서 뺍니다.', 'Several people in it, or not wanted: take it off the list.')}</span>
                  <ConfirmButton key={item.key} label={tx('목록에서 빼기', 'Take off the list')} confirmLabel={item.learned ? tx('정말 빼기 (읽은 동작 지움)', 'Really (deletes the moves)') : tx('정말 빼기', 'Really')} onConfirm={() => void sendBack(item)} disabled={locked} testId="motion-back" />
                </div>
              </>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
