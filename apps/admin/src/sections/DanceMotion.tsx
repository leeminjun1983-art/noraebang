'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { PUBLISH_SCORE, decodeLearned, doubtfulTimes, encodeLearned, findAdvice, findAgreement, learnedOutdated, oneDancer, reviewDance, type FeetSeen, type LearnedDance, type Pose } from '@gk/dance-coach';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, Notice, cn } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { API_BASE, adminApi } from '@/lib/api';
import { hashFocus } from '@/lib/focus';
import { outcomeCoverage, outcomeScore, reviewReason } from '@/lib/learn/choose';
import { drawPose } from '@/lib/learn/draw';
import { minutes, type FindSong } from '@/lib/learn/finds';
import { MOTION_MIN_COVERAGE, motionDone, motionItems, motionNext, type MotionItem, type MotionNext } from '@/lib/learn/motion';
import { readDance } from '@/lib/learn/read';
import { LearnSession } from '@/lib/learn/session';
import type { AttemptReason, LearnAttempt, LearnedSummary, LearnedUpgradeView, LearnProgress, SongLinkView } from '@/lib/learn/types';
import { useAdminLang, useTx, type Tx } from '@/lib/tx';
import { ChecksTable } from './dance/ChecksTable';
import { MotionNextStep } from './dance/MotionNextStep';
import { MotionPlayer } from './dance/MotionPlayer';
import { clock } from './dance/QualityPanel';

type Message = { tone: 'info' | 'success' | 'warning' | 'danger'; text: string };
interface Data {
  songs: FindSong[];
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
}

type StateBadge = { ko: string; en: string; tone: 'success' | 'warning' | 'danger' | 'primary' | 'neutral' };
/** D-152: the list says what is to be done with each video, not only that something is. */
const TODO: Record<Exclude<MotionNext, 'none'>, StateBadge> = {
  scan: { ko: '스캔 전', en: 'To scan', tone: 'neutral' },
  rescan: { ko: '다시 스캔 필요', en: 'Scan again', tone: 'danger' },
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
 * them read again. What to do now stands above the video (D-152). The start against the song is the one already set in the first step.
 */
export function DanceMotionSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  // D-148: the map names the song and the video to open.
  const [picked, setPicked] = useState<string | null>(() => (hashFocus('dance').length === 2 ? hashFocus('dance').join('>') : null));
  /** The list open: what is left to do, or what is done (null: the one the opened video is in). */
  const [tab, setTab] = useState<'todo' | 'done' | null>(() => (hashFocus('dance')[0] === 'done' ? 'done' : null));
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
    const [finds, learned, links, attempts] = await Promise.all([
      adminApi<{ songs: FindSong[] }>('/dance/finds'),
      adminApi<{ learned: LearnedSummary[] }>('/dance/learned'),
      adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links'),
      adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
    ]);
    setData({ songs: finds.songs, learned: learned.learned, links: links.links, attempts: attempts.attempts });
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
  const listed = lists[view];
  const renew = lists.done.filter((entry) => motionNext(entry) === 'renew').length;
  const item = (running && items.find((entry) => entry.key === running.key)) || (listed.find((entry) => entry.key === picked) ?? listed[0] ?? null);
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
    const outcome = await readDance(tool(), find.danceVideoId, { mirrored: find.mirrored, slow }, {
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
      return { kept: false, text: tx(...(FAILED[reason] ?? FAILED.no_dancer!)) };
    }
    const score = outcomeScore(outcome) ?? 0;
    // D-151: moves read the earlier way give way to any reading good enough for visitors, also one scoring a little less.
    const needed = target.score !== null && learnedOutdated(target.learned?.quality) ? Math.min(target.score, PUBLISH_SCORE) : target.score;
    if (needed !== null && score < needed) return { kept: false, text: tx(`다시 스캔한 것(${score}점)이 전보다 나빠서 전에 스캔한 것(${target.score}점)을 그대로 두었습니다.`, `This reading (${score}) is worse than the one before (${target.score}), which was kept.`) };
    const saved = await adminApi<{ upgrade?: LearnedUpgradeView }>(`/dance/learned/${find.danceVideoId}`, { method: 'PUT', body: { document: encodeLearned(read), title: find.title, songVideoIds: [song.songVideoId] } });
    return { kept: true, text: saved.upgrade?.status === 'merged' ? tx('같은 노래의 다른 영상과 동작이 같아 하나로 합쳤습니다.', 'The same moves as another video of the song: merged with it.') : tx(`방금 스캔이 끝나 저장했습니다 (품질 ${score}점).`, `Just scanned and stored (quality ${score}).`) };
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
      if (!tool().shared && !(await tool().share())) {
        said = { tone: 'warning', text: tx('화면 공유가 허락되지 않았습니다. 다시 눌러 공유 창에서 "이 탭"을 골라 주세요.', 'Sharing was not allowed. Press again and pick "this tab".') };
        return;
      }
      if (!(await tool().loadEngine())) {
        said = { tone: 'danger', text: tx('동작을 읽는 프로그램을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.', 'The motion reader could not be loaded. Check the connection and try again.') };
        return;
      }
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
  const stop = () => {
    on.current = false;
    session.current?.stop(false);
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
      if (target.learned) await adminApi(`/dance/learned/${target.find.danceVideoId}`, { method: 'DELETE' });
      await adminApi(`/dance/finds/songs/${target.song.songVideoId}/videos/${target.find.danceVideoId}`, { method: 'PUT', body: { solo: false } });
      setPicked(null);
      return { tone: 'info', text: tx('목록에서 뺐습니다. 안무 영상으로는 그대로 볼 수 있습니다.', 'Off this list. It can still be watched as a dance video.') };
    });

  const card = 'rounded-skin-md border border-line bg-surface p-3';
  const base = item?.learned?.mergedInto ? items.find((entry) => entry.find.danceVideoId === item.learned?.mergedInto) : null;
  return (
    <div className="flex flex-col gap-3" data-testid="dance-motion">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-xl font-bold">{tx('댄스모션검수', 'Dance motion review')}</h2>
        {items.length > 0 ? (
          <div className="flex gap-2" role="group" aria-label={tx('보기', 'View')}>
            {([
              ['todo', tx('할 일', 'To do')],
              ['done', tx('완료', 'Done')],
            ] as const).map(([id, label]) => (
              <Button key={id} size="sm" variant={view === id ? 'primary' : 'secondary'} aria-pressed={view === id} disabled={running !== null} onClick={() => { setTab(id); setPicked(null); setMessage(null); }} data-testid={`motion-tab-${id}`} data-count={lists[id].length}>
                {label} {lists[id].length}
                {id === 'done' && renew > 0 ? <span data-testid="motion-renew-count">{tx(`· 다시 스캔 ${renew}`, `· ${renew} to rescan`)}</span> : null}
              </Button>
            ))}
          </div>
        ) : null}
        <p className="min-w-60 flex-1 text-sm text-muted">{tx('혼자 추는 안무 영상의 동작을 읽어 춤 점수의 정답으로 씁니다.', 'Reads the moves of dances by one person, for the dance score to compare with.')}</p>
        {running ? (
          <Button variant="secondary" onClick={stop} data-testid="motion-stop">
            {tx('■ 멈추기', '■ Stop')}
          </Button>
        ) : unread.length === 0 ? null : (
          <Button variant={unread.length > 1 ? 'primary' : 'secondary'} disabled={locked} onClick={() => void readAll(unread)} data-testid="motion-read-all" data-count={unread.length}>
            {tx(`스캔 안 한 영상 모두 스캔 (${unread.length})`, `Scan all not scanned (${unread.length})`)}
          </Button>
        )}
      </div>
      {running ? (
        <p className="truncate rounded-skin-sm border border-primary px-3 py-2 text-sm font-semibold" role="status" data-testid="motion-running">
          {running.text}
          {tx(' · 다른 탭으로 옮기거나 화면을 내리지 마세요', ' · do not switch tabs or scroll')}
        </p>
      ) : null}
      {message ? (
        <Notice tone={message.tone} testId="motion-message">
          {message.text}
        </Notice>
      ) : null}

      {data && items.length === 0 ? (
        <p className={cn(card, 'py-10 text-center text-muted')} data-testid="motion-empty">
          {tx('아직 보낸 영상이 없습니다. "안무영상검수"에서 혼자 추는 영상을 골라 "댄스모션으로 보내기"를 눌러 주세요.', 'Nothing sent yet. In "Dance video review" pick a dance of one person and press "Send to motion".')}
        </p>
      ) : null}
      {data && items.length > 0 && listed.length === 0 ? (
        <p className={cn(card, 'py-10 text-center text-muted')} data-testid="motion-none">
          {view === 'todo'
            ? tx(`할 일이 없습니다. 끝난 영상 ${lists.done.length}개는 위의 "완료"에 있습니다.`, `Nothing to do. The ${lists.done.length} finished are under "Done" above.`)
            : tx('아직 끝난 영상이 없습니다. "할 일"에서 "완료하기"를 누르면 여기로 옵니다.', 'Nothing is done yet. Press "Finish" under "To do" and it comes here.')}
        </p>
      ) : null}
      {!data && !message ? <p className="text-muted">{tx('불러오는 중…', 'Loading…')}</p> : null}

      {item ? (
        <div className="grid items-start gap-3 lg:grid-cols-[12rem_minmax(0,1fr)]">
          <section className={cn(card, 'flex flex-col gap-2')} aria-label={tx('영상 목록', 'Videos')}>
            <ul className="flex max-h-[34rem] flex-col gap-1 overflow-y-auto">
              {listed.map((entry) => (
                <li key={entry.key}>
                  <button type="button" disabled={running !== null} aria-pressed={entry === item} onClick={() => { setPicked(entry.key); setMessage(null); }} className={cn('gk-focusable flex w-full flex-col items-start gap-1 rounded-skin-sm border px-2 py-2 text-start text-sm', entry === item ? 'border-primary bg-surface-alt' : 'border-transparent hover:bg-surface-alt')} data-testid="motion-item" data-video-id={entry.find.danceVideoId} data-state={entry.state}>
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
            {/* The program's own player and what it reads: always in the page, seen only while it reads. */}
            <div className={cn('flex flex-col gap-2', !running && 'hidden')} data-testid="motion-reading">
              <div className="grid gap-2 md:grid-cols-2">
                <div ref={box} className="aspect-video min-h-[200px] w-full overflow-hidden rounded-skin-sm bg-black" data-testid="motion-tool-player" />
                <canvas ref={figure} width={480} height={270} className="aspect-video min-h-[200px] w-full rounded-skin-sm border border-line bg-surface text-accent" aria-hidden="true" />
              </div>
              {progress ? (
                <p className="text-sm" data-testid="motion-progress" data-frames={progress.frames}>
                  {progress.hidden ? <b className="text-warning">{tx('영상이 화면에 다 보여야 읽을 수 있습니다. ', 'The whole video must be on screen. ')}</b> : null}
                  {tx(`${clock(progress.seconds)} / ${minutes(item.find.durationSec)} 읽음 · 보이는 사람 ${progress.people}명 · 재생 속도 ${progress.rate}배`, `${clock(progress.seconds)} / ${minutes(item.find.durationSec)} read · ${progress.people} in view · ${progress.rate}×`)}
                </p>
              ) : null}
              {progress?.checks ? <ChecksTable checks={progress.checks} live testId="motion-live-checks" /> : null}
            </div>

            {running ? null : (
              <>
                <MotionNextStep
                  item={item}
                  into={base?.find.title || item.learned?.mergedInto || ''}
                  failed={item.attempt ? tx(...(FAILED[item.attempt.reason] ?? FAILED.no_dancer!)) : ''}
                  locked={locked}
                  ready={dance !== null}
                  onScan={() => void readAll([item], learnedOutdated(item.learned?.quality) ? [] : doubtfulTimes(review?.stretches ?? []))}
                  onFinish={() => void publish(item)}
                  onUnpublish={() => void unpublish(item)}
                />
                <MotionPlayer key={item.find.danceVideoId} danceVideoId={item.find.danceVideoId} dance={dance} mirrored={item.find.mirrored} stretches={review?.stretches ?? []} />
                {item.learned && review ? (
                  <p className="text-sm text-muted" data-testid="motion-facts" data-score={item.score ?? ''} data-compared={review.compared}>
                    {tx(`읽기 품질 ${item.score ?? '-'}점 (영상이 얼마나 잘 읽혔는지이며, 춤이 맞다는 뜻은 아닙니다) · `, `Reading quality ${item.score ?? '-'} (how well it was read, not that the dance is right) · `)}
                    {review.compared > 0 ? tx(`같은 노래의 다른 영상 ${review.compared}개와 비교함`, `compared with ${review.compared} other video(s) of the song`) : tx('비교할 다른 영상이 아직 없음', 'no other video of the song to compare with')}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                  <span className="min-w-60 flex-1">{tx('여러 명이 추거나 쓰지 않을 영상이면 목록에서 뺍니다.', 'Several people in it, or not wanted: take it off the list.')}</span>
                  <ConfirmButton key={item.key} label={tx('목록에서 빼기', 'Take off the list')} confirmLabel={item.learned ? tx('정말 빼기 (읽은 동작 지움)', 'Really (deletes the moves)') : tx('정말 빼기', 'Really')} onConfirm={() => void sendBack(item)} disabled={locked} testId="motion-back" />
                </div>
                {(item.learned?.quality?.checks ?? item.attempt?.checks ?? item.find.checks) ? (
                  <details className={card}>
                    <summary className="gk-focusable cursor-pointer text-sm font-bold">{tx('영상 상태표 (인원·각도·화질·조명·의상·카메라)', 'Check sheet (people, angle, picture, light, clothes, camera)')}</summary>
                    <ChecksTable checks={item.learned?.quality?.checks ?? item.attempt?.checks ?? item.find.checks} live testId="motion-checks" />
                  </details>
                ) : null}
              </>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
