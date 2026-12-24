'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { PUBLISH_SCORE, decodeLearned, doubtfulTimes, encodeLearned, findAdvice, findAgreement, learnedOutdated, oneDancer, reviewDance, type FeetSeen, type LearnedDance, type Pose } from '@gk/dance-coach';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, Notice, cn } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { API_BASE, adminApi } from '@/lib/api';
import { hashFocus, hashTo } from '@/lib/focus';
import { runAutoLearning, type AutoStatus } from '@/lib/learn/auto';
import { outcomeCoverage, outcomeScore, reviewReason } from '@/lib/learn/choose';
import { drawPose } from '@/lib/learn/draw';
import { minutes, type FindIntake, type FindSong } from '@/lib/learn/finds';
import { isMirroredVideo } from '@/lib/learn/mirrored';
import { MOTION_MIN_COVERAGE, motionDone, motionItems, motionNext, type MotionItem, type MotionNext } from '@/lib/learn/motion';
import { readDance } from '@/lib/learn/read';
import { LearnSession } from '@/lib/learn/session';
import type { AttemptReason, LearnAttempt, LearnedSummary, LearnedUpgradeView, LearnProgress, LearnQueue, ListingCheck, SongLinkView } from '@/lib/learn/types';
import { useAdminLang, useTx, type Tx } from '@/lib/tx';
import { AutoScanBar, QUEUE_SHOWN } from './dance/AutoScanBar';
import { ChecksTable } from './dance/ChecksTable';
import { DanceSettings } from './dance/DanceSettings';
import { MotionDetails } from './dance/MotionDetails';
import { MotionNextStep } from './dance/MotionNextStep';
import { MotionPlayer } from './dance/MotionPlayer';
import { clock } from './dance/QualityPanel';
import { reasonText } from './dance/texts';

type Message = { tone: 'info' | 'success' | 'warning' | 'danger'; text: string };
interface Data {
  songs: FindSong[];
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
  /** What the automatic scan takes next, and what visitors are listed (null: could not be read). */
  queue: LearnQueue | null;
  listing: Record<string, ListingCheck[]> | null;
}
type Tab = 'todo' | 'done' | 'settings';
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
};
const badgeOf = (item: MotionItem): StateBadge => {
  const next = motionNext(item);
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

const fetchLearned = async (danceVideoId: string): Promise<LearnedDance | null> => {
  const answer = (await fetch(`${API_BASE}/api/dance/learned?videoId=${encodeURIComponent(danceVideoId)}`, { cache: 'no-store' })).json() as Promise<unknown>;
  const dance = decodeLearned(await answer);
  // The answer falls back to a linked dance: only this video's own moves are looked at.
  return dance && dance.sourceVideoId === danceVideoId ? dance : null;
};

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
  // D-148: the map names the song and the video to open.
  const [picked, setPicked] = useState<string | null>(() => (hashFocus('dance').length === 2 ? hashFocus('dance').join('>') : null));
  /** The list open: what is left to do, or what is done (null: the one the opened video is in). */
  const [tab, setTab] = useState<Tab | null>(() => (['done', 'settings'] as const).find((id) => id === hashFocus('dance')[0]) ?? null);
  const [query, setQuery] = useState('');
  const [auto, setAuto] = useState<AutoStatus>(AUTO_OFF);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<{ text: string; key: string } | null>(null);
  const [progress, setProgress] = useState<LearnProgress | null>(null);
  const [dance, setDance] = useState<LearnedDance | null>(null);
  const [others, setOthers] = useState<LearnedDance[]>([]);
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

  const load = async () => {
    const [finds, learned, links, attempts, queue, listing] = await Promise.all([
      adminApi<{ songs: FindSong[] }>('/dance/finds'),
      adminApi<{ learned: LearnedSummary[] }>('/dance/learned'),
      adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links'),
      adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
      adminApi<LearnQueue>(`/dance/learn-queue?limit=${QUEUE_SHOWN}`).catch(() => null),
      adminApi<{ listing: Record<string, ListingCheck[]> }>('/dance/learned-listing').then((answer) => answer.listing, () => null),
    ]);
    setData({ songs: finds.songs, learned: learned.learned, links: links.links, attempts: attempts.attempts, queue, listing });
  };
  useEffect(() => {
    load().catch((error: unknown) => setMessage(failure(tx, error)));
    return () => {
      on.current = false;
      session.current?.dispose();
      session.current = null;
    };
  }, []);

  const items = useMemo(() => (data ? motionItems(data.songs, data.learned, data.links, data.attempts) : []), [data]);
  const asked = items.find((entry) => entry.key === picked);
  const view = tab ?? (asked && motionDone(asked) ? 'done' : 'todo');
  const lists = { todo: items.filter((entry) => !motionDone(entry)), done: items.filter(motionDone) };
  const listed = view === 'settings' ? [] : lists[view];
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = listed.filter((entry) => words.every((word) => `${entry.find.title} ${entry.song.title} ${entry.find.danceVideoId}`.toLowerCase().includes(word)));
  const renew = lists.done.filter((entry) => motionNext(entry) === 'renew').length;
  const item = (running && items.find((entry) => entry.key === running.key)) || (listed.find((entry) => entry.key === picked) ?? found[0] ?? null);
  const reading = running ? items.find((entry) => entry.key === running.key)?.find.durationSec : null;
  const length = reading ? ` / ${minutes(reading)}` : '';
  const unread = items.filter((entry) => entry.state === 'read');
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
  }, [openId, version, siblings]);
  const review = useMemo(() => (dance ? reviewDance(dance, others) : null), [dance, others]);

  const act = async (work: () => Promise<Message | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const said = await work();
      await load();
      setMessage(said);
    } catch (error) {
      setMessage(failure(tx, error));
    } finally {
      setBusy(false);
    }
  };

  /** Reads one video and stores what came out; what to tell the operator, or null when stopped. */
  const readOne = async (target: MotionItem, slow: Array<{ fromSec: number; toSec: number }>): Promise<{ kept: boolean; text: string } | null> => {
    const { song, find } = target;
    const name = find.title || find.danceVideoId;
    const mirrored = target.sent ? find.mirrored : await isMirroredVideo(find.danceVideoId);
    const outcome = await readDance(tool(), find.danceVideoId, { mirrored, slow }, {
      isOn: () => on.current,
      progress: setProgress,
      pose: (pose: Pose | null, feet?: FeetSeen | null) => drawPose(figure.current, pose, feet),
      again: (rate, pass) => setRunning({ key: target.key, text: tx(`${pass}번째 스캔 중 (${rate}배 속도로 더 천천히) · ${name}`, `Reading, pass ${pass} (${rate}×) · ${name}`) }),
    });
    if (outcome.kind === 'stopped') return null;
    const read = outcome.kind === 'done' ? outcome.dance : null;
    if (!read || outcomeCoverage(outcome) < MOTION_MIN_COVERAGE) {
      const reason: AttemptReason = read ? 'low_coverage' : reviewReason(outcome);
      // Read before: what was stored stays, and so does its state.
      if (!target.learned) await adminApi(`/dance/learn-attempts/${find.danceVideoId}`, { method: 'PUT', body: { songVideoId: song.songVideoId, title: find.title, status: 'review', reason, coverage: outcomeCoverage(outcome), checks: tool().lastChecks ?? undefined } });
      return { kept: false, text: failedText(tx, reason) };
    }
    const score = outcomeScore(outcome) ?? 0;
    // D-151: moves read the earlier way give way to any reading good enough for visitors, also one scoring a little less.
    const needed = target.score !== null && learnedOutdated(target.learned?.quality) ? Math.min(target.score, PUBLISH_SCORE) : target.score;
    if (needed !== null && score < needed) return { kept: false, text: tx(`다시 스캔한 것(${score}점)이 전보다 나빠서 전에 스캔한 것(${target.score}점)을 그대로 두었습니다.`, `This reading (${score}) is worse than the one before (${target.score}), which was kept.`) };
    const saved = await adminApi<{ upgrade?: LearnedUpgradeView }>(`/dance/learned/${find.danceVideoId}`, { method: 'PUT', body: { document: encodeLearned(read), title: find.title, songVideoIds: song.songVideoId ? [song.songVideoId] : [] } });
    return { kept: true, text: saved.upgrade?.status === 'merged' ? tx('같은 노래의 다른 영상과 동작이 같아 하나로 합쳤습니다.', 'The same moves as another video of the song: merged with it.') : tx(`방금 스캔이 끝나 저장했습니다 (품질 ${score}점).`, `Just scanned and stored (quality ${score}).`) };
  };
  /** Shares the tab and loads the reader; what to tell the operator when it cannot. */
  const prepare = async (): Promise<Message | null> => {
    if (!tool().shared && !(await tool().share())) return { tone: 'warning', text: tx('화면 공유가 허락되지 않았습니다. 다시 눌러 공유 창에서 "이 탭"을 골라 주세요.', 'Sharing was not allowed. Press again and pick "this tab".') };
    if (!(await tool().loadEngine())) return { tone: 'danger', text: tx('동작을 읽는 프로그램을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.', 'The motion reader could not be loaded. Check the connection and try again.') };
    return null;
  };
  const readAll = async (targets: MotionItem[], slow: Array<{ fromSec: number; toSec: number }> = []) => {
    if (on.current || targets.length === 0) return;
    on.current = true;
    setMessage(null);
    setTab(motionDone(targets[0]!) ? 'done' : 'todo');
    setRunning({ key: targets[0]!.key, text: tx('준비하는 중', 'Getting ready') });
    let kept = 0;
    let done = 0;
    let said: Message | null = null;
    try {
      said = await prepare();
      if (said) return;
      for (const [index, target] of targets.entries()) {
        if (!on.current) break;
        setProgress(null);
        setPicked(target.key);
        setRunning({ key: target.key, text: tx(`동작 스캔 중 ${index + 1}/${targets.length} · ${target.find.title || target.find.danceVideoId}`, `Reading ${index + 1}/${targets.length} · ${target.find.title || target.find.danceVideoId}`) });
        const result = await readOne(target, slow);
        if (!result) break;
        done += 1;
        if (result.kept) kept += 1;
        said = { tone: result.kept ? 'success' : 'warning', text: targets.length === 1 ? result.text : tx(`스캔이 끝났습니다. ${done}개 가운데 ${kept}개를 저장했습니다. 하나씩 눌러 다음 할 일을 해 주세요.`, `Scanning is done: ${kept} of ${done} stored. Open each for what comes next.`) };
        await load();
      }
      said ??= { tone: 'info', text: tx('스캔을 멈췄습니다. 끝까지 스캔한 것만 저장됩니다.', 'Stopped. Only what was read to the end is stored.') };
    } catch (error) {
      said = failure(tx, error);
    } finally {
      on.current = false;
      setRunning(null);
      setMessage(said);
    }
  };
  /** D-154: what is not scanned under "할 일" first, then the collected videos, until nothing is left or it is turned off. */
  const autoScan = async (targets: MotionItem[]) => {
    if (on.current) return;
    on.current = true;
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
        reload: load,
        tx,
      });
    } catch (error) {
      said = failure(tx, error);
    } finally {
      stopped = !on.current;
      on.current = false;
      setRunning(null);
      say({ running: false, current: '', dancers: null });
      setMessage(said ?? (stopped ? { tone: 'info', text: tx('자동 스캔을 껐습니다. 끝까지 스캔한 영상만 저장했습니다.', 'The automatic scan is off. Only what was read to the end is stored.') } : null));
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
  /** Timed in 안무영상검수; a video only the automatic scan knows is put on the song's list there first (D-154). */
  const toTiming = async (target: MotionItem) => {
    const { song, find } = target;
    if (!target.sent) {
      setBusy(true);
      setMessage(null);
      try {
        const videos = `/dance/finds/songs/${song.songVideoId}/videos`;
        if (!song.finds.includes(find)) {
          const { intake } = await adminApi<{ intake: FindIntake }>(videos, { method: 'POST', body: { text: find.danceVideoId } });
          if (intake.added + intake.known === 0) {
            setMessage({ tone: 'warning', text: tx('이 안무 영상은 지금 우리 사이트에서 재생되지 않아 시간을 맞출 수 없습니다. 목록에서 빼고 다른 영상을 써 주세요.', 'This dance video does not play inside this site now, so it cannot be timed. Take it off and use another one.') });
            return;
          }
        }
        await adminApi(`${videos}/${find.danceVideoId}`, { method: 'PUT', body: { solo: true, ...(find.offsetSec === 0 ? {} : { offsetSec: find.offsetSec }) } });
      } catch (error) {
        setMessage(isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED' ? { tone: 'warning', text: tx('오늘 유튜브에 물어볼 수 있는 횟수를 다 썼습니다. 오후 5시가 지나 다시 눌러 주세요.', "Today's YouTube budget is used up. Try again tomorrow.") } : failure(tx, error));
        return;
      } finally {
        setBusy(false);
      }
    }
    window.location.hash = hashTo('dance-videos', 'check', song.songVideoId, 'dance', find.danceVideoId);
  };

  const publish = (target: MotionItem) =>
    act(async () => {
      const url = `/dance/learned/${target.find.danceVideoId}/songs`;
      await adminApi(url, { method: 'POST', body: { songVideoId: target.song.songVideoId } });
      await adminApi(`${url}/${target.song.songVideoId}`, { method: 'PUT', body: { offsetSec: target.find.offsetSec, timingConfirmed: true } });
      setTab('todo');
      setPicked(null);
      return { tone: 'success', text: tx('완료했습니다. "완료" 칸으로 옮겼고, 이제 손님이 이 동작으로 춤추고 점수를 받습니다.', 'Done and moved to "Done": visitors now dance and are scored with these moves.') };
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
              ['done', tx('완료', 'Done')],
              ['settings', tx('설정', 'Settings')],
            ] as const).map(([id, label]) => (
              <Button key={id} size="sm" variant={view === id ? 'primary' : 'secondary'} aria-pressed={view === id} disabled={running !== null} onClick={() => { setTab(id); setPicked(null); setQuery(''); setMessage(null); }} data-testid={`motion-tab-${id}`} data-count={id === 'settings' ? undefined : lists[id].length}>
                {label} {id === 'settings' ? null : lists[id].length}
                {id === 'done' && renew > 0 ? <span data-testid="motion-renew-count">{tx(`· 다시 스캔 ${renew}`, `· ${renew} to rescan`)}</span> : null}
              </Button>
            ))}
          </div>
        ) : null}
        <p className="min-w-60 flex-1 text-sm text-muted">{tx('혼자 추는 안무 영상의 동작을 읽어 춤 점수의 정답으로 씁니다.', 'Reads the moves of dances by one person, for the dance score to compare with.')}</p>
        {running && !auto.running ? (
          <Button variant="secondary" onClick={stop} data-testid="motion-stop">
            {tx('■ 멈추기', '■ Stop')}
          </Button>
        ) : null}
      </div>
      {data && view === 'todo' && (!running || auto.running) ? <AutoScanBar status={auto} unread={unread} queue={data.queue} locked={locked} onStart={() => void autoScan(unread)} onStop={stop} /> : null}
      {running?.text ? (
        <p className="truncate rounded-skin-sm border border-primary px-3 py-2 text-sm font-semibold" role="status" data-testid="motion-running">
          {running.text}
        </p>
      ) : null}
      {message ? (
        <Notice tone={message.tone} testId="motion-message">
          {message.text}
        </Notice>
      ) : null}

      {/* The program's own player and what it reads: always in the page, seen only while it reads. */}
      <div className={cn('flex flex-col gap-2', !running && 'hidden')} data-testid="motion-reading">
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_12rem]">
          {/* As wide as the window allows while the whole player stays on screen: it is only read when wholly visible. */}
          <div ref={box} className="aspect-video min-h-[200px] min-w-[200px] justify-self-end overflow-hidden rounded-skin-sm bg-black" style={{ width: 'min(100%, calc((100vh - 9rem) * 16 / 9))' }} data-testid="motion-tool-player" />
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-semibold text-warning">{tx('다른 탭으로 옮기거나 화면을 내리지 마세요', 'Do not switch tabs or scroll')}</p>
            <canvas ref={figure} width={480} height={270} className="aspect-video w-full max-w-md rounded-skin-sm border border-line bg-surface text-accent" aria-hidden="true" />
            {progress ? (
              <p className="text-sm" data-testid="motion-progress" data-frames={progress.frames} data-rate={progress.rate}>
                {progress.hidden ? <b className="text-warning">{tx('영상이 화면에 다 보여야 읽을 수 있습니다. ', 'The whole video must be on screen. ')}</b> : null}
                {tx(`${clock(progress.seconds)}${length} 읽음 · 보이는 사람 ${progress.people}명 · 재생 속도 ${progress.rate}배`, `${clock(progress.seconds)}${length} read · ${progress.people} in view · ${progress.rate}×`)}
                {session.current?.readsDetail === false ? tx(' · 손가락·표정은 못 읽는 중', ' · not reading fingers and face') : null}
                {session.current?.secondProblem ? tx(' · 두 번째 판독은 쓰지 못함', ' · second reading not used') : null}
              </p>
            ) : null}
            {/* Beside the player: scrolling stops the reading. */}
            {progress?.checks ? (
              <div className="[contain:inline-size]">
                <ChecksTable checks={progress.checks} live testId="motion-live-checks" />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {view === 'settings' && !running ? <DanceSettings /> : null}
      {data && items.length === 0 && view !== 'settings' && !running ? (
        <p className={cn(card, 'py-10 text-center text-muted')} data-testid="motion-empty">
          {tx('아직 보낸 영상이 없습니다. "안무영상검수"에서 혼자 추는 영상을 골라 "댄스모션으로 보내기"를 눌러 주세요.', 'Nothing sent yet. In "Dance video review" pick a dance of one person and press "Send to motion".')}
        </p>
      ) : null}
      {data && items.length > 0 && listed.length === 0 && view !== 'settings' && !running ? (
        <p className={cn(card, 'py-10 text-center text-muted')} data-testid="motion-none">
          {view === 'todo'
            ? tx(`할 일이 없습니다. 끝난 영상 ${lists.done.length}개는 위의 "완료"에 있습니다.`, `Nothing to do. The ${lists.done.length} finished are under "Done" above.`)
            : tx('아직 끝난 영상이 없습니다. "할 일"에서 "완료하기"를 누르면 여기로 옵니다.', 'Nothing is done yet. Press "Finish" under "To do" and it comes here.')}
        </p>
      ) : null}
      {!data && !message ? <p className="text-muted">{tx('불러오는 중…', 'Loading…')}</p> : null}

      {listed.length > 0 && !running ? (
        <div className="grid items-start gap-3 lg:grid-cols-[12rem_minmax(0,1fr)]">
          <section className={cn(card, 'flex flex-col gap-2')} aria-label={tx('영상 목록', 'Videos')}>
            {listed.length >= SEARCH_FROM ? (
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tx('제목으로 찾기', 'Find by title')} aria-label={tx('제목으로 찾기', 'Find by title')} className="gk-focusable min-h-11 w-full rounded-skin-sm border border-line bg-canvas px-2 text-fg" data-testid="motion-search" />
            ) : null}
            <ul className="flex max-h-[34rem] flex-col gap-1 overflow-y-auto">
              {found.map((entry) => (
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

          <section className="flex min-w-0 flex-col gap-2" aria-label={tx('동작 검사', 'Check the moves')}>
            {item === null ? <p className="text-muted">{tx('찾는 영상이 없습니다.', 'No video matches.')}</p> : (
              <>
                <MotionNextStep
                  key={`next ${item.key}`}
                  item={item}
                  into={base?.find.title || item.learned?.mergedInto || ''}
                  failed={item.attempt ? failedText(tx, item.attempt.reason) : ''}
                  locked={locked}
                  ready={dance !== null}
                  onScan={() => void readAll([item], learnedOutdated(item.learned?.quality) ? [] : doubtfulTimes(review?.stretches ?? []))}
                  onSong={(songVideoId) => void linkSong(item, songVideoId)}
                  onTiming={() => void toTiming(item)}
                  onFinish={() => void publish(item)}
                  onUnpublish={() => void unpublish(item)}
                />
                <MotionPlayer key={`player ${item.key}`} danceVideoId={item.find.danceVideoId} dance={dance} mirrored={item.find.mirrored} stretches={review?.stretches ?? []} />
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
