'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FIND_REASONS, PUBLISH_SCORE, findAdvice, goesOn, learnedOutdated, type FindAdvice, type FindLook, type FindReason } from '@gk/dance-coach';
import { isAppError, parseYouTubeVideoId } from '@gk/shared-types';
import { Badge, Button, Dialog, Notice, cn } from '@gk/ui';
import { isVideoRefused } from '@gk/youtube-player';
import { ConfirmButton } from '@/components/fields';
import { Factory, INK } from '@/components/Factory';
import { OldWindow } from '@/components/OldWindow';
import { FactoryStrip } from '@/components/FactoryStrip';
import { MachinePanel } from '@/components/MachinePanel';
import { Stores } from '@/components/Stores';
import { useSiteMap } from '@/components/map-context';
import { adminApi, patientApi } from '@/lib/api';
import { deviceCountry } from '@/lib/device-country';
import { hashFocus, hashTo } from '@/lib/focus';
import { hearSections, hearTiming, hearWhole, SECTION_RATE, settleTogether, SongSound } from '@/lib/learn/align';
import { drawPose } from '@/lib/learn/draw';
import { PASSED_NOTE, judge } from '@/lib/learn/judge';
import { canGoOn, crowdToScan, dutiesOf, givenLeft, guessedVideo, guessToScan, inOrder, isAlone, isOpen, isUnfit, isUnsent, itemsOf, minutes, motionDone, motionItems, motionNext, nextForOne, nextOpen, nextToLook, nextToTime, nextVideo, startGuessed, toFinish, toSettle, isGuessedStart, type AttemptReason, type DanceFind, type Duty, type FindIntake, type StepId as MachineId, type FindSong, type LearnAttempt, type LearnedSummary, type LearnProgress, type MotionItem, type SongLinkView, type SongMatch } from '@gk/dance-board';
import { stoppedAt } from '@/lib/learn/resume';
import { scanItem } from '@/lib/learn/scan';
import { KaraokeTurns } from '@/lib/learn/karaoke';
import { finishByItself, waitText } from '@/lib/learn/finish';
import { SHARING_EVENT, runLog, takeSharing } from '@/lib/learn/run-log';
import { handOver, nextWaiting, workLists, type StepId, type WorkBoard, type WorkItem, type WorkStep } from '@/lib/learn/work';
import { canShareTab, notShared } from '@/lib/learn-capture';
import { LearnSession } from '@/lib/learn/session';
import { againOnly, leftToDo, poorScan, renewalsLeft, songsLeft, videosLeft } from '@/lib/learn/through';
import type { DoneSongs } from '@/lib/learn/songs';
import { claimSong, gotSong, logRun, useRunningSignal, type RunEndWhy } from '@/lib/running';
import { graphicsCard } from '@/lib/graphics-card';
import { changeDue, renewWindow } from '@/lib/window-renewal';
import { useStayAwake } from '@/lib/stay-awake';
import { useAdminLang, useTx, type Tx } from '@/lib/tx';
import { AgainSongs } from './dance/AgainSongs';
import { REFUSED, StuckList, type Given, type StuckSongs } from './dance/StuckList';
import { ChoicePanel, NextVideoButton, OfferBox, OtherKaraokeButton, VerdictBadge, type Choice, type Offer } from './dance/ChoicePanel';
import { ChecksLine, ChecksTable } from './dance/ChecksTable';
import { CoverText } from './dance/VideoTime';
import { PairPlayer } from './dance/PairPlayer';
import { youtubeUrl } from './dance/VideoBox';
import { SCAN_PLAYER_WIDTH, ScanSide } from './dance/ScanSide';
import { RunResults } from './dance/RunStatus';
import { ScanHistory } from './dance/ScanHistory';
import { reasonText } from './dance/texts';
import { HELD, SongSteps, WorkBoardView } from './dance/WorkBoardView';
import { WorkPaste } from './dance/WorkPaste';

type Message = { tone: 'info' | 'success' | 'warning' | 'danger'; text: string };
type Kind = DanceFind['kind'];
type Change = Partial<Pick<DanceFind, 'offsetSec' | 'sections' | 'sound' | 'heardWhole' | 'verdict' | 'byProgram' | 'reasons' | 'note' | 'solo' | 'said' | 'look' | 'checks'>>;
interface Task {
  song: FindSong;
  find: DanceFind;
}

/** D-165: how the work on one song ended. */
/** D-231: a link nothing vouches for. */
const UNSURE: [string, string] = ['노래방 회사 채널의 영상이 아니라 진짜 노래방 영상인지 확인되지 않습니다. 직접 보셨고 맞으면 같은 링크로 한 번 더 눌러 주세요.', 'It is not from a karaoke company, so nothing says that it is a real karaoke video. If you watched it and it is, send the same link once more.'];
type Whole = { kind: 'ready'; item: MotionItem } | { kind: 'finished' | 'stopped' | 'song_unplayable' | /** D-225: the operator had its karaoke video changed: the song begins anew. */ 'song_changed' } | { kind: 'blocked'; scan: AttemptReason | null } | { kind: 'message'; message: Message } | { kind: 'later'; score: number | null };
/** D-225: nothing else of the song was found: so long the operator can give a link before the next song. */
const OFFER_SEC = 45;
/** Dances of a song scanned in one go before it is put on hold. */
const SCANS_MAX = 2;
const DOING: Record<StepId, [string, string]> = {
  karaoke: ['노래방 영상을 찾는 중', 'looking for its karaoke video'],
  dance: ['안무 영상 1개를 고르는 중', 'choosing one dance video'],
  mv: ['뮤직비디오 1개를 맞추는 중', 'timing one music video'],
  scan: ['모션을 스캔하는 중', 'scanning the moves'],
  done: ['', ''],
};

const REASONS: Record<FindReason, [string, string]> = {
  same: ['동일 영상', 'Same video twice'],
  short: ['1절만·쇼츠', 'First verse or a short'],
  not_dance: ['안무 영상이 아님', 'Not a dance'],
  other_song: ['다른 노래', 'Another song'],
  drifts: ['시작을 맞춰도 중간에 어긋남', 'Drifts apart later'],
  picture: ['화면이 보기 나쁨', 'Poor picture'],
  unplayable: ['재생 안 됨', 'Does not play'],
  other: ['기타', 'Other'],
};

/** Why a video is in the folded list. */
const whyApart = (find: DanceFind): [string, string] =>
  find.duplicate
    ? ['같은 영상이 이미 있음', 'The same video is on the list']
    : find.partial
      ? ['쇼츠·1절·앵글·다른 버전', 'A short, one verse, an angle or another version']
      : find.look === 'no_dancer'
        ? ['춤추는 사람이 안 보임', 'Nobody dancing in it']
        : ['길이가 맞지 않습니다', 'The length does not fit'];

const ADVICE: Record<FindAdvice, { tone: 'success' | 'warning' | 'danger'; ko: string; en: string }> = {
  good: { tone: 'success', ko: '혼자 추고 잘 보임', en: 'One person, clearly seen' },
  look: { tone: 'warning', ko: '직접 확인 필요', en: 'Look yourself' },
  poor: { tone: 'danger', ko: '점수용으로 맞지 않아 보임', en: 'Looks unfit for the score' },
};

const LOOKS: Record<Exclude<FindLook, ''>, [string, string]> = {
  no_dancer: ['춤추는 사람을 찾지 못했습니다.', 'Nobody dancing was found.'],
  not_solo: ['두 명 이상 보입니다.', 'More than one person is seen.'],
  body_hidden: ['몸이 잘리거나 가려진 장면이 많습니다.', 'The body is often cut off or hidden.'],
  dancer_size: ['사람이 너무 작거나 크게 나옵니다.', 'The dancer is too small or too large.'],
  camera_cuts: ['카메라가 전환되는 곳이 있습니다.', 'The camera cuts.'],
  unread: ['영상이 재생되지 않았거나 화면을 읽지 못했습니다.', 'The video did not play or could not be read.'],
};

const adviceOf = (find: DanceFind): FindAdvice | null => (find.look === null ? null : findAdvice(find.look, find.checks));

const failure = (tx: Tx, error: unknown): string => {
  if (isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED') return tx('오늘 유튜브에서 찾을 수 있는 횟수를 다 썼습니다. 오후 5시가 지나 다시 하거나 링크를 붙여 넣어 주세요.', "Today's YouTube budget is used up. Try tomorrow, or paste links.");
  if (isAppError(error) && error.code === 'VALIDATION_ERROR') return tx('유튜브 영상 링크를 찾지 못했습니다. 링크를 확인해 주세요. 한 번에 50개까지 넣을 수 있습니다.', 'No YouTube link was found. Check it; at most 50 at once.');
  return tx(`하지 못했습니다. 잠시 뒤 다시 해 주세요. (${isAppError(error) ? error.message : String(error)})`, `It did not work. Try again in a while. (${isAppError(error) ? error.message : String(error)})`);
};

/** Something is left for the program to do with this song (D-141). */
const hasWork = (song: FindSong): boolean => nextToLook(song) !== null || nextToTime(song) !== null || unsentOf([song]).length > 0;

/** D-187: while the server looks for videos, the work list is read again this often. */
const LOOK_AGAIN_SEC = 60;
/** D-193: the live board between two songs: as long as a set is packed and carried away. */
const PARADE_MS = 9_000;
/** ... and a song that found no searches left is asked for again after this long. */
const SEARCHES_AGAIN_MS = 30 * 60_000;
/** D-222: ... and one that another window took, should that window not finish it. */
const ELSEWHERE_AGAIN_MS = 10 * 60_000;
/** Dances of one person by the look, that nobody sent on or took back yet (D-140). */
const unsentOf = (songs: readonly FindSong[]): Task[] => songs.flatMap((song) => song.finds.filter(isUnsent).map((find) => ({ song, find })));

/**
 * D-138, D-139 — 안무영상검수: for each karaoke song, its dance videos (the singer's own or a cover)
 * and its music video. The program finds them, times them by their sound and shows those it is sure
 * of to visitors; the operator only looks at the rest (O or X), and sends the dances of one person
 * on to the dance motion review.
 */
export function DanceMatchSection() {
  return <DanceWork />;
}

/**
 * The work of 안무영상검수. D-196: with `factory` it is the live board that is seen while it goes on, on
 * the factory's own screen: the drawing, or in one row above the video a machine works on.
 */
export function DanceWork({ factory = false, opened = null, onRunning }: { factory?: boolean; /** D-197: the machine of the factory that is looked at meanwhile. */ opened?: MachineId | null; onRunning?: (running: boolean) => void }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [songs, showSongs] = useState<FindSong[] | null>(null);
  /** The same list, at once for what the program does step by step. */
  const latest = useRef<FindSong[]>([]);
  const setSongs = (next: FindSong[]) => {
    latest.current = next;
    showSongs(next);
  };
  const [loadError, setLoadError] = useState<unknown>(null);
  /** D-144: the songs worked on one after another, and which of the two views is open. */
  const [work, setWork] = useState<WorkBoard | null>(null);
  /** D-148: what the map asked for: `held`, or `check` with a song and a kind. D-152: and the video 댄스모션검수 waits for. */
  const [focus] = useState(() => hashFocus('dance-videos'));
  const [view, setView] = useState<'work' | 'find' | 'check'>(focus[0] === 'check' || focus[0] === 'find' ? focus[0] : 'work');
  /** D-160: dance videos the player was refused just now: another one is offered. */
  const [refusedDances, setRefusedDances] = useState<ReadonlySet<string>>(new Set());
  const [songId, setSongId] = useState<string | null>(focus[1] || null);
  const [videoId, setVideoId] = useState<string | null>(focus[3] || null);
  const [kind, setKind] = useState<Kind>(focus[2] === 'mv' ? 'mv' : 'dance');
  const [message, setMessage] = useState<Message | null>(null);
  const [scans] = useState(() => typeof navigator === 'undefined' || canShareTab());
  /** D-183: the songs only the operator can find a video for. */
  const [stuck, setStuck] = useState<StuckSongs | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<SongMatch[] | null>(null);
  const [links, setLinks] = useState('');
  const [dropping, setDropping] = useState(false);
  /** D-192: a finished dance would leave the visitors' songs: asked first. */
  const [leaving, setLeaving] = useState<{ title: string; go: () => void } | null>(null);
  const [note, setNote] = useState('');
  const [otherLink, setOtherLink] = useState('');
  /** What the program does on its own now ('' when nothing), in words. */
  const [running, setRunning] = useState<{ kind: 'find' | 'sound' | 'look' | 'scan' | 'play'; name?: string; text: string; waits?: boolean } | null>(null);
  /** D-170: the server cannot be reached just now; what runs waits for it. */
  const [away, setAway] = useState(false);
  /** D-166: which machine of the live board this window works at while `running`. */
  const [machine, setMachine] = useState<'dance' | 'timing' | 'scan' | 'review' | 'mv' | 'pack'>('dance');
  /** D-165: the song of the work list worked on and the step it is at; and the scan that runs. */
  const [job, setJob] = useState<{ id: number; step: StepId } | null>(null);
  const [scan, setScan] = useState<{ progress: LearnProgress | null; seconds: number | null } | null>(null);
  /** D-190: the video chosen from now, and those of the song seen before it in this run. */
  const [choice, showChoice] = useState<Choice | null>(null);
  const [parade, setParade] = useState(false);
  const [viewed, setViewed] = useState<readonly string[]>([]);
  const choosing = useRef<Choice | null>(null);
  const setChoice = (next: Choice | null) => {
    if (next && next.songVideoId !== choosing.current?.songVideoId) setViewed([]);
    choosing.current = next;
    showChoice(next);
    if (next) setViewed((before) => (before[0] === next.danceVideoId ? before : [next.danceVideoId, ...before.filter((id) => id !== next.danceVideoId)]));
  };
  /** D-225: what the operator pressed about the song worked on: a video of it passed over, its karaoke video called none. */
  const passedIn = useRef<string | null>(null);
  const notKaraoke = useRef<string | null>(null);
  const [offer, showOffer] = useState<Offer | null>(null);
  const offered = useRef<{ left: number; link: string; skip: boolean } | null>(null);
  const figure = useRef<HTMLCanvasElement | null>(null);
  const on = useRef(false);
  /** D-198: what ended the run, the first that did; null: nothing did, it is through. */
  const ended = useRef<RunEndWhy | null>(null);
  const halt = (why: RunEndWhy) => {
    on.current = false;
    ended.current ??= why;
  };
  /** D-219: the change of version that is made when this run has ended. */
  const versionChange = useRef<string | null>(null);
  /** Changes are sent one after another, so that the last press of a button wins. */
  const sending = useRef<Promise<unknown>>(Promise.resolve());

  const playerBox = useRef<HTMLDivElement | null>(null);
  const session = useRef<LearnSession | null>(null);
  const tool = () =>
    (session.current ??= new LearnSession({
      box: () => playerBox.current,
      locale: lang,
      onShareEnded: () => {
        halt('sharing');
      },
    }));

  /** D-158: finished songs that came in once more. */
  const [done, setDone] = useState<DoneSongs | null>(null);
  useEffect(() => {
    // Asked again whenever songs were put in or worked on.
    if (!work) return;
    adminApi<DoneSongs>('/dance/songs').then(setDone, () => undefined);
    adminApi<StuckSongs>('/dance/stuck').then(setStuck, () => undefined);
  }, [work]);

  /** The work of this screen, with a tab that was shared elsewhere (D-188, D-193). */
  const goOnWith = useRef<(stream: MediaStream, board: WorkBoard) => Promise<void>>(() => Promise.resolve());
  const load = () => {
    const read = adminApi<{ songs: FindSong[] }>('/dance/finds')
      .then((answer) => {
        latest.current = answer.songs;
        showSongs(answer.songs);
      })
      .catch((error: unknown) => {
        showSongs([]);
        setLoadError(error);
      });
    const board = adminApi<{ work: WorkBoard }>('/dance/work').then((answer) => {
      setWork(answer.work);
      return answer.work;
    });
    board.catch(setLoadError);
    return Promise.all([board, read]).then(([now]) => now);
  };
  useEffect(() => {
    const loaded = load();
    // D-188: started in 댄스모션검수 with its shared tab: the work goes on here by itself.
    const stream = takeSharing(factory ? 'factory' : 'videos');
    if (stream)
      void loaded.then((board) => goOnWith.current(stream, board), () => stream.getTracks().forEach((track) => track.stop()));
    else void loaded.catch(() => undefined);
    // D-193: switched on from the live board while this screen is open.
    const shared = () => {
      const own = on.current ? null : takeSharing(factory ? 'factory' : 'videos');
      if (own) void load().then((board) => goOnWith.current(own, board), () => own.getTracks().forEach((track) => track.stop()));
    };
    window.addEventListener(SHARING_EVENT, shared);
    return () => {
      window.removeEventListener(SHARING_EVENT, shared);
      halt('left');
      session.current?.dispose();
      session.current = null;
    };
  }, [factory]);

  const all = songs ?? [];
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = all.filter((item) => words.every((word) => item.title.toLowerCase().includes(word)));
  // Songs without a dance video to choose go to the bottom, folded.
  const hasDance = (item: FindSong) => item.finds.some((entry) => !isUnfit(entry));
  // D-143: nothing can be timed to a karaoke video that does not play here: those are kept apart.
  const listed = found.filter((item) => item.playable && hasDance(item));
  // D-144: once there is a work list, the songs that are not on it are folded.
  const inWork = (item: FindSong) => !work?.items.length || work.items.some((entry) => entry.songVideoId === item.songVideoId);
  const older = listed.filter((item) => !inWork(item));
  const without = found.filter((item) => item.playable && !hasDance(item));
  const silent = found.filter((item) => !item.playable);
  const song = all.find((item) => item.songVideoId === songId) ?? all.find((item) => item.playable && item.finds.some(isOpen)) ?? all.find((item) => item.playable && hasDance(item)) ?? all[0] ?? null;
  const ofKind = song?.finds.filter((item) => item.kind === kind) ?? [];
  const finds = inOrder(ofKind, song?.durationSec ?? null);
  const unfit = ofKind.filter(isUnfit);
  const find = ofKind.find((item) => item.danceVideoId === videoId) ?? finds[0] ?? null;
  const everything: Task[] = all.flatMap((item) => item.finds.map((entry) => ({ song: item, find: entry })));
  // What the program has still to do: the open song first, then the others in the list's order.
  const waiting = all.filter(hasWork).sort((a, b) => Number(b === song) - Number(a === song));
  const shown = everything.filter((task) => task.find.verdict === 'use');
  const suggested = unsentOf(all);
  useRunningSignal(running ? machine : null, running?.name ?? ((running?.kind !== 'find' && song?.title) || ''), () => stop('elsewhere'));
  useStayAwake(running !== null);
  const works = running !== null;
  useEffect(() => onRunning?.(works), [works, onRunning]);
  const locked = busy || running !== null;
  /** Karaoke videos are tested now: no dance song is open meanwhile. */
  const testing = running?.kind === 'play';
  /** D-152: the scanned video whose timing 댄스모션검수 waits for: the way back stays on screen. */
  const awaited = focus[3] ? (all.find((item) => item.songVideoId === focus[1])?.finds.find((item) => item.danceVideoId === focus[3]) ?? null) : null;
  /** D-160: the open video does not play here, and the one to go on with. */
  const broken = find !== null && find.verdict !== 'drop' && refusedDances.has(find.danceVideoId);
  const instead = find ? (inOrder(ofKind, song?.durationSec ?? null).find((entry) => entry !== find && entry.verdict !== 'drop' && !refusedDances.has(entry.danceVideoId)) ?? null) : null;

  const jobItem = job ? (work?.items.find((item) => item.id === job.id) ?? null) : null;
  /** D-165: the button names the song it takes up: the open one, or on the list the next one. */
  const nextUp = work ? workLists(work).now : null;
  const later = work?.later[0] ?? null;
  /** D-168: the songs one press takes on, one after another. */
  const { sources, reload: rereadMap } = useSiteMap();
  const left = songs && work && sources?.learned && sources.links && sources.attempts ? songsLeft(songs, { learned: sources.learned, links: sources.links, attempts: sources.attempts, work }).size : 0;
  /** D-214: of these, finished songs that are only scanned once more: they are not stuck. */
  const again = songs && work && sources?.learned && sources.links && sources.attempts ? againOnly(songs, { learned: sources.learned, links: sources.links, attempts: sources.attempts, work }) : 0;
  /** D-184: the list of songs to find a video for has its own work only; and a phone cannot scan. */
  const start =
    view === 'find' || !scans
      ? null
      : view === 'check'
        ? song && { song: song.songVideoId, label: tx('이 곡부터 작업', 'Start with this song'), name: song.title || song.songVideoId, go: () => workOnSong(song) }
        : nextUp
          ? { song: nextUp.songVideoId, label: nextUp.status === 'doing' ? tx('이어서 작업', 'Go on with') : tx('작업 시작', 'Start'), name: nextUp.name || nextUp.songVideoId || nextUp.sourceVideoId, go: () => workOn(() => Promise.resolve(nextUp.id)) }
          : later && { song: later.songVideoId, label: tx('채널 곡 작업', 'From a channel'), name: later.title || later.songVideoId, go: () => workOn(() => Promise.resolve('channel')) };

  const patch = (inSong: string, danceVideoId: string, change: Change) =>
    setSongs(
      latest.current.map((item) => ({
        ...item,
        finds: item.finds.map((entry) => {
          if (entry.danceVideoId !== danceVideoId) return entry;
          // Solo and the look belong to the video, whichever song it is matched to.
          const { solo, look, checks } = change;
          return item.songVideoId === inSong ? { ...entry, ...change } : { ...entry, ...(solo !== undefined ? { solo } : {}), ...(look !== undefined ? { look, checks: checks ?? null } : {}) };
        }),
      })),
    );
  const save = (inSong: string, danceVideoId: string, change: Change): Promise<void> => {
    patch(inSong, danceVideoId, change);
    const sent = sending.current.catch(() => undefined).then(() => patientApi(`/dance/finds/songs/${inSong}/videos/${danceVideoId}`, { method: 'PUT', body: change }, () => on.current, setAway));
    sending.current = sent;
    return sent.then(() => undefined);
  };

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (error) {
      setMessage({ tone: 'danger', text: failure(tx, error) });
      // What the screen shows is what the server holds.
      await adminApi<{ songs: FindSong[] }>('/dance/finds').then((answer) => setSongs(answer.songs), () => undefined);
    } finally {
      setBusy(false);
    }
  };
  const open = (nextSong: string, nextVideo: string | null = null, nextKind: Kind = 'dance') => {
    setSongId(nextSong);
    setVideoId(nextVideo);
    setKind(nextKind);
    setDropping(false);
  };

  // ---- Songs and their dance videos ----------------------------------------------------------

  const took = (intake: FindIntake, nothing: string) => {
    const parts = [intake.added > 0 ? tx(`영상 ${intake.added}개를 찾았습니다`, `${intake.added} videos found`) : nothing];
    if (intake.unfit) parts.push(tx(`그중 쇼츠·1절·앵글·다른 버전이거나 길이가 안 맞는 ${intake.unfit}개는 따로 뺐습니다`, `${intake.unfit} of them set apart (shorts, one verse, angles, length)`));
    if (intake.unplayable) parts.push(tx(`재생할 수 없는 영상 ${intake.unplayable}개`, `${intake.unplayable} not playable`));
    if (intake.known && !intake.added) parts.push(tx(`이미 있는 영상 ${intake.known}개`, `${intake.known} already here`));
    setMessage({ tone: intake.added > intake.unfit ? 'success' : 'info', text: parts.join(' · ') });
  };
  /** The karaoke video was refused by the player: kept apart from now on (D-143). */
  const refused = useRef(new Set<string>());
  const songRefused = async (id: string, code: string) => {
    if (refused.current.has(id)) return;
    refused.current.add(id);
    await adminApi<{ songs: FindSong[] }>(`/dance/finds/songs/${id}/refused`, { method: 'POST', body: { code } }).then(
      (answer) => setSongs(answer.songs),
      () => refused.current.delete(id),
    );
  };
  /** D-231: the link nothing vouches for; pressed once more, it is the operator's word. */
  const [doubted, setDoubted] = useState('');
  const swap = (id: string, link?: string) =>
    act(async () => {
      const answer = await adminApi<{ swapped: string | null; unsure?: boolean; songs: FindSong[] }>(`/dance/finds/songs/${id}/swap`, { method: 'POST', body: link ? { link, ...(link === doubted ? { sure: true } : {}) } : {} });
      setSongs(answer.songs);
      setDoubted(answer.unsure && link ? link : '');
      if (answer.unsure) return setMessage({ tone: 'warning', text: tx(...UNSURE) });
      setOtherLink('');
      if (answer.swapped) open(answer.swapped);
      setMessage(
        answer.swapped
          ? { tone: 'success', text: tx('재생되는 노래방 영상으로 바꿨습니다. 안무 영상은 그대로 옮겼습니다.', 'Changed to a karaoke video that plays; the dances were kept.') }
          : { tone: 'warning', text: tx('이 노래의 재생되는 일반 반주 영상을 찾지 못했습니다. 링크를 붙여 넣거나 노래를 숨겨 주세요.', 'No karaoke video of this song that plays was found. Paste a link or hide the song.') },
      );
    });
  const nothingNew = tx('새로 찾은 안무 영상이 없습니다. 유튜브에서 찾아 링크를 붙여 넣어 주세요', 'Nothing new was found. Find one on YouTube and paste its link');
  const search = async (id: string) => {
    const answer = await adminApi<{ intake: FindIntake; songs: FindSong[] }>(`/dance/finds/songs/${id}/search`, { method: 'POST', body: {} });
    setSongs(answer.songs);
    took(answer.intake, nothingNew);
  };
  const addSong = (id: string) =>
    act(async () => {
      setSongs((await adminApi<{ songs: FindSong[] }>(`/dance/finds/songs/${id}`, { method: 'PUT' })).songs);
      open(id);
      setMatches(null);
      setQuery('');
      await search(id);
    });
  const findSongs = () => {
    const text = query.trim();
    if (!text) return;
    const id = text.includes('/') ? parseYouTubeVideoId(text) : null;
    if (id) return void addSong(id);
    void act(async () => setMatches((await adminApi<{ songs: SongMatch[] }>(`/dance/finds/songs?q=${encodeURIComponent(text)}`)).songs));
  };
  const paste = (id: string) =>
    act(async () => {
      const answer = await adminApi<{ intake: FindIntake; songs: FindSong[] }>(`/dance/finds/songs/${id}/videos`, { method: 'POST', body: { text: links, kind } });
      const had = new Set(latest.current.find((item) => item.songVideoId === id)?.finds.map((entry) => entry.danceVideoId));
      const given = new Set(links.split(/[\s,]+/).flatMap((link) => parseYouTubeVideoId(link) ?? []));
      setSongs(answer.songs);
      setLinks('');
      took(answer.intake, tx('새로 넣은 영상이 없습니다', 'Nothing new was added'));
      // D-160: what was put in is opened at once: a new one, or else the one that was here already.
      const now = (answer.songs.find((item) => item.songVideoId === id)?.finds ?? []).filter((entry) => entry.kind === kind);
      const fresh = now.filter((entry) => !had.has(entry.danceVideoId));
      const put = fresh.find((entry) => !isUnfit(entry)) ?? fresh[0] ?? now.find((entry) => given.has(entry.danceVideoId));
      if (!put) return;
      open(id, put.danceVideoId, kind);
      // The box for links is below: the card and the players it changed come into view.
      setTimeout(() => document.querySelector(`[data-testid="match-video"][data-video-id="${put.danceVideoId}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' }), 50);
      const unfit = isUnfit(put) ? tx(` 다만 자동으로 뺀 영상입니다 (${whyApart(put)[0]}).`, ` It was set apart, though (${whyApart(put)[1]}).`) : '';
      const others = fresh.length > 1 ? tx(` 함께 넣은 ${fresh.length - 1}개는 위쪽 카드에 있습니다.`, ` The other ${fresh.length - 1} are among the cards above.`) : '';
      setMessage({
        tone: unfit ? 'warning' : 'success',
        text: `${fresh.length > 0 ? tx('넣은 영상으로 바꿨습니다.', 'Changed to the video you put in.') : tx('이미 있는 영상이라 그 영상을 골랐습니다.', 'It was here already and is open now.')}${unfit}${others} ${tx('"이 곡 작업"을 누르면 시간 맞추기와 스캔까지 이어집니다.', 'Press "Work on this song": it is timed and scanned.')}`,
      });
    });

  /** D-219: there is a newer version of the program, and it can be loaded: this run ends here and goes on in it. */
  const newerVersion = async (): Promise<boolean> => {
    if (!on.current) return false;
    versionChange.current = await changeDue();
    if (versionChange.current && on.current) halt('renewed');
    return versionChange.current !== null;
  };

  /** Something the program does on its own until it is done or stopped. */
  const run = async (kind: 'find' | 'sound' | 'look' | 'scan', text: string, work: () => Promise<Message | null>) => {
    if (on.current) return;
    on.current = true;
    ended.current = null;
    passedIn.current = null;
    notKaraoke.current = null;
    logRun('start', undefined, graphicsCard());
    setMessage(null);
    setDropping(false);
    setMachine(kind === 'sound' ? 'timing' : kind === 'scan' ? 'scan' : 'dance');
    setRunning({ kind, text });
    let said: Message | null = null;
    try {
      said = await work();
    } catch (error) {
      said = { tone: 'danger', text: failure(tx, error) };
      halt('error');
    } finally {
      on.current = false;
      logRun('end', ended.current ?? 'finished', said?.text);
      runLog.halt();
      setRunning(null);
      setAway(false);
      setJob(null);
      setChoice(null);
      setMessage(said);
      if (versionChange.current && ended.current === 'renewed') {
        // Nothing holds the shared tab here any more: the newer program goes on with it.
        const stream = session.current?.release();
        if (stream) return renewWindow({ stream, to: factory ? 'factory' : 'videos', ends: runLog.read().ends }, versionChange.current);
      }
      // What is left to do is counted from what the site map read.
      void rereadMap();
    }
  };
  const stop = (why: RunEndWhy = 'stopped') => {
    halt(why);
    session.current?.stop(false);
  };

  const dropped = (inSong: string, danceVideoId: string) => latest.current.find((item) => item.songVideoId === inSong)?.finds.find((item) => item.danceVideoId === danceVideoId)?.verdict === 'drop';
  const cutOff = (inSong: string, danceVideoId: string) => !on.current || notKaraoke.current === inSong || dropped(inSong, danceVideoId);
  /** D-190: the operator's word on a video while the program works: what runs for it ends, and the work goes on with the next step. */
  const tell = (danceVideoId: string, change: Change) => {
    const now = choosing.current;
    if (!now || !on.current) return;
    save(now.songVideoId, danceVideoId, change).catch((error: unknown) => setMessage({ tone: 'danger', text: failure(tx, error) }));
    if (danceVideoId === now.danceVideoId) session.current?.stop(false);
  };
  const playerClock = useCallback(() => session.current?.clock() ?? { at: 0, length: 0 }, []);
  const passOver = () => {
    const now = choosing.current;
    if (!now || !on.current || now.step === 'next') return;
    passedIn.current = now.songVideoId;
    tell(now.danceVideoId, { verdict: 'drop', reasons: ['other'], note: PASSED_NOTE });
    // Said at once: the reader takes a moment to end, and the next video to come.
    setChoice({ songVideoId: now.songVideoId, danceVideoId: now.danceVideoId, step: 'next' });
  };
  /** D-225: what plays as the karaoke video of the song is none. */
  const otherKaraoke = () => {
    const now = choosing.current;
    if (!now || !on.current) return;
    notKaraoke.current = now.songVideoId;
    setChoice({ songVideoId: now.songVideoId, danceVideoId: now.danceVideoId, step: 'karaoke' });
    session.current?.stop(false);
  };
  const testRun = useRef<KaraokeTurns | null>(null);
  const testRefused = () => {
    testRun.current?.notKaraoke();
    session.current?.stop(false);
  };
  /** Nothing else was found: the operator may know a video. True: one was given and taken. */
  const askLink = async (id: string, kind: Offer['kind'], state: Offer['state']): Promise<boolean> => {
    const wait = (offered.current = { left: OFFER_SEC, link: '', skip: false });
    let said = '';
    let asked = '';
    try {
      while (on.current && !wait.skip && wait.left > 0) {
        showOffer({ kind, state, left: wait.left, said });
        for (let ms = 0; ms < 1000 && !wait.link && !wait.skip && on.current; ms += 100) await new Promise((next) => setTimeout(next, 100));
        wait.left -= 1;
        if (!wait.link) continue;
        const text = wait.link;
        wait.link = '';
        wait.left = OFFER_SEC;
        try {
          if (kind === 'mv') {
            const { intake } = await adminApi<{ intake: FindIntake }>(`/dance/finds/songs/${id}/videos`, { method: 'POST', body: { text, kind } });
            if (intake.added > 0) return true;
            said = tx('넣을 수 없는 영상입니다. 다른 영상을 넣어 주세요.', 'This one cannot be used. Try another.');
          } else if (kind === 'karaoke') {
            const { swapped, unsure } = await adminApi<{ swapped: string | null; unsure?: boolean }>(`/dance/finds/songs/${id}/swap`, { method: 'POST', body: { link: text, ...(text === asked ? { sure: true } : {}) } });
            if (swapped) return true;
            asked = unsure ? text : '';
            said = unsure ? tx(...UNSURE) : tx('넣을 수 없는 영상입니다. 다른 노래방 영상을 넣어 주세요.', 'This one cannot be used. Try another karaoke video.');
          } else {
            const { result } = await adminApi<{ result: Given }>(`/dance/stuck/${id}/link`, { method: 'POST', body: { text } });
            if (result === 'taken') return true;
            said = tx(...REFUSED[result]);
          }
        } catch (error) {
          said = failure(tx, error);
        }
      }
      return false;
    } finally {
      offered.current = null;
      showOffer(null);
    }
  };
  /** D-225: the operator passed over what the song had: others of the same song, before any other song. True: there is one. */
  const moreOf = async (id: string, kind: Kind): Promise<boolean> => {
    if (passedIn.current !== id || !on.current) return false;
    passedIn.current = null;
    await sending.current.catch(() => undefined);
    const { state } = await patientApi<{ state: 'found' | 'busy' | 'none' }>(`/dance/finds/songs/${id}/more`, { method: 'POST', body: { kind } }, () => on.current, setAway);
    if (!on.current) return false;
    const more = state === 'found' || (await askLink(id, kind, state));
    if (more) setSongs((await patientApi<{ songs: FindSong[] }>('/dance/finds', {}, () => on.current, setAway)).songs);
    // Another one passed over after this is looked for anew.
    return more && on.current;
  };
  /** D-225: another karaoke video for the song whose own was called none. */
  const changeKaraoke = async (id: string): Promise<string | null> => {
    notKaraoke.current = null;
    await sending.current.catch(() => undefined);
    const { swapped, busy: used } = await patientApi<{ swapped: string | null; busy: boolean }>(`/dance/finds/songs/${id}/not-karaoke`, { method: 'POST', body: {} }, () => on.current, setAway);
    if (!swapped && on.current) await askLink(id, 'karaoke', used ? 'busy' : 'none');
    setSongs((await patientApi<{ songs: FindSong[] }>('/dance/finds', {}, () => on.current, setAway)).songs);
    return swapped;
  };

  /** Shares this tab (asked on the operator's press). */
  const shareTab = async (): Promise<Message | null> =>
    tool().shared || (await tool().share()) ? null : { tone: 'warning', text: tx(...notShared()) };

  const noSound: [string, string] = ['공유한 탭에 소리가 없습니다. 이 화면을 새로고침한 뒤 다시 누르고, 공유 창에서 "탭 오디오도 공유"를 켜 주세요.', 'The shared tab has no sound. Reload this page, press again and tick "Also share tab audio".'];
  /** The start of one video found from its sound; a sure one is shown to visitors at once (D-139). */
  const timeOne = async ({ song: target, find: video }: Task, sound: SongSound): Promise<'sure' | 'unsure' | 'kept' | 'unplayable' | 'song_unplayable' | 'no_sound' | 'stopped'> => {
    setMachine(video.kind === 'mv' ? 'mv' : 'timing');
    const heard = await hearTiming(tool(), { danceVideoId: video.danceVideoId, songVideoId: target.songVideoId, danceSeconds: video.durationSec ?? target.durationSec ?? 180, songSeconds: target.durationSec }, (stage) => {
      const now = choosing.current;
      if (now) setChoice({ ...now, hears: stage === 'rough' ? 'song' : 'dance' });
    }, sound);
    // D-190: passed over meanwhile: what was heard changes nothing.
    if (heard.kind === 'stopped' || cutOff(target.songVideoId, video.danceVideoId)) return 'stopped';
    if (heard.kind === 'unplayable' && heard.song) {
      if (heard.song.code && isVideoRefused(heard.song.code)) await songRefused(target.songVideoId, heard.song.code);
      return 'song_unplayable';
    }
    if (heard.kind === 'no_sound' || heard.kind === 'unplayable') return heard.kind;
    let sure = heard.kind === 'found' && heard.sure;
    let found = heard.kind === 'found' ? { offsetSec: heard.offsetSec, drifts: heard.drifts } : null;
    // D-237: a dance that goes on long after the song may be another arrangement; its end has to be heard too.
    const long = video.kind === 'dance' && found !== null && goesOn(video.durationSec ?? 0, target.durationSec ?? Number.POSITIVE_INFINITY, found.offsetSec);
    if (!sure || long) {
      sure = false;
      // D-216: twenty seconds did not tell: both are heard from beginning to end, once for each video.
      setRunning({ kind: 'sound', name: target.title, text: `${tx('짧게 들어서는 확실하지 않아 처음부터 끝까지 듣는 중 (약 3분)', 'A short stretch did not settle it: hearing both from beginning to end (about 3 min)')} · ${video.title || video.danceVideoId}` });
      const whole = await hearWhole(tool(), { videoId: video.danceVideoId, videoSeconds: video.durationSec ?? target.durationSec ?? 180, songSeconds: target.durationSec ?? 200, kind: video.kind, guessSec: found?.offsetSec }, sound);
      if (whole.kind === 'stopped' || cutOff(target.songVideoId, video.danceVideoId)) return 'stopped';
      if (whole.kind === 'no_sound') return whole.kind;
      if (whole.kind === 'found') {
        sure = true;
        found = { offsetSec: whole.offsetSec, drifts: false };
      } else if (whole.kind === 'drifts' && found) found.drifts = true;
    }
    // D-156: visitors go on with the start they have; only a sure answer replaces it.
    const shown = latest.current.find((item) => item.songVideoId === target.songVideoId)?.finds.find((item) => item.danceVideoId === video.danceVideoId) ?? video;
    if (!sure && shown.verdict === 'use') return 'kept';
    await save(
      target.songVideoId,
      video.danceVideoId,
      found ? { offsetSec: found.offsetSec, sections: [], sound: sure ? 'sure' : found.drifts ? 'drift' : 'guess', ...(sure && isOpen(video) ? { verdict: 'use', byProgram: true } : {}) } : { sound: 'none' },
    );
    return sure ? 'sure' : 'unsure';
  };

  /** D-147: minutes the two videos take to be heard as a whole. */
  const sectionMinutes = ({ song: target, find: video }: Task): number => Math.max(1, Math.round(((target.durationSec ?? 200) + (video.durationSec ?? 200)) / SECTION_RATE / 60));
  /**
   * D-147 — a music video that has no single start: matched section by section, for a person to
   * confirm with O. True when sections were found, false when not, or why it stopped.
   */
  const partsOne = async (task: Task, sound: SongSound): Promise<boolean | 'no_sound' | 'unplayable' | 'stopped'> => {
    const { song: target, find: video } = task;
    setMachine('mv');
    setRunning({ kind: 'sound', text: `${tx(`뮤직비디오를 끝까지 듣고 구간마다 맞추는 중 (약 ${sectionMinutes(task)}분)`, `Hearing the whole music video to match it part by part (about ${sectionMinutes(task)} min)`)} · ${video.title || video.danceVideoId}` });
    const heard = await hearSections(tool(), { videoId: video.danceVideoId, videoSeconds: video.durationSec ?? 240, songSeconds: target.durationSec ?? 240 }, sound);
    if (heard.kind === 'stopped' || cutOff(target.songVideoId, video.danceVideoId)) return 'stopped';
    if (heard.kind === 'no_sound' || heard.kind === 'unplayable') return heard.kind;
    if (heard.kind !== 'found') return false;
    await save(target.songVideoId, video.danceVideoId, { offsetSec: heard.offsetSec, sections: heard.sections, sound: 'parts' });
    return true;
  };
  const partsText = (answer: boolean | string): Message | null =>
    answer === true
      ? { tone: 'success', text: tx('뮤직비디오를 구간마다 맞췄습니다. "같이 재생"과 "둘 다 소리 듣기"로 들어 볼 수 있습니다.', 'Matched part by part. "Play both" and "Hear both" let you check it.') }
      : answer === 'no_sound'
        ? { tone: 'warning', text: tx(...noSound) }
        : answer === 'unplayable'
          ? { tone: 'warning', text: tx('영상을 재생하지 못했습니다.', 'A video did not play.') }
          : answer === 'stopped'
            ? null
            : { tone: 'info', text: tx('끝까지 들어 봤지만 노래방 영상과 많이 달라 맞추지 못했습니다. X를 누르거나 다른 뮤직비디오 링크를 넣어 주세요.', 'It is too different from the karaoke video to be matched. Press X or paste another music video.') };

  /** Six short stretches looked at, jumping through the video: one person, several, nobody? */
  const lookOne = async ({ song: target, find: video }: Task): Promise<boolean> => {
    setMachine('dance');
    const probe = await tool().probeVideo(video.danceVideoId, (soFar, share) => {
      const now = choosing.current;
      if (now?.step === 'look' && soFar.checks) setChoice({ ...now, seen: { look: soFar.reason ?? '', checks: soFar.checks, share } });
    });
    if (probe === 'stopped' || cutOff(target.songVideoId, video.danceVideoId)) return false;
    // Of a group by its title nothing at all was seen: not looked at over and over.
    await save(target.songVideoId, video.danceVideoId, probe && (probe.checks || (!video.group && probe.reason === 'no_dancer')) ? { look: probe.reason ?? '', checks: probe.checks ?? null } : { look: 'unread', checks: null });
    return true;
  };
  const noEngine = (): Message => ({ tone: 'danger', text: tx('동작을 읽는 프로그램을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.', 'The motion reader could not be loaded. Check the connection and try again.') });

  /**
   * D-141 — song by song, the quick look first, so that only what is worth it is timed; then the
   * dances of one person that were timed go to the motion review. A song is finished before the
   * next, so stopping loses nothing.
   */
  const songsStep = async (ids: string[]): Promise<Message> => {
    if (!(await tool().loadEngine())) return noEngine();
    let looked = 0;
    let sure = 0;
    let sent = 0;
    let done = 0;
    const songNow = (id: string) => latest.current.find((item) => item.songVideoId === id) ?? null;
    const say = (kind: 'look' | 'sound', index: number, task: Task) => {
      open(task.song.songVideoId, task.find.danceVideoId, task.find.kind);
      setChoice({ songVideoId: task.song.songVideoId, danceVideoId: task.find.danceVideoId, step: kind === 'look' ? 'look' : 'time' });
      const counts = tx(`노래 ${index + 1}/${ids.length} · 맞춘 것 ${sure}개`, `song ${index + 1}/${ids.length} · ${sure} timed`);
      setRunning({ kind, text: `${kind === 'look' ? tx('2단계 빠르게 훑어보는 중', 'Step 2, quick look') : tx('3단계 시간 맞추는 중', 'Step 3, timing')} · ${counts} · ${task.find.title || task.find.danceVideoId}` });
    };
    const send = async (id: string) => {
      const target = songNow(id);
      for (const task of target ? unsentOf([target]) : []) {
        await save(id, task.find.danceVideoId, { solo: true });
        sent += 1;
      }
    };
    for (const [index, id] of ids.entries()) {
      const sound = new SongSound(tool(), id);
      const skip = new Set<string>();
      // The long match is tried on one music video of a song.
      let parted = false;
      while (on.current) {
        const target = songNow(id);
        const find = target && nextToLook(target);
        if (!target || !find) break;
        say('look', index, { song: target, find });
        if (await lookOne({ song: target, find })) looked += 1;
      }
      if (on.current) await send(id);
      while (on.current) {
        const target = songNow(id);
        const find = target && nextToTime(target, skip);
        if (!target || !find) break;
        say('sound', index, { song: target, find });
        const answer = await timeOne({ song: target, find }, sound);
        if (on.current && notKaraoke.current === id) {
          const other = await changeKaraoke(id);
          if (other) ids.splice(index + 1, 0, other);
          break;
        }
        if (answer === 'no_sound') return { tone: 'warning', text: tx(...noSound) };
        if (answer === 'sure') sure += 1;
        if (answer === 'unplayable') skip.add(find.danceVideoId);
        if (answer === 'unsure' && find.kind === 'mv' && !parted) {
          parted = true;
          if ((await partsOne({ song: target, find }, sound)) === 'no_sound') return { tone: 'warning', text: tx(...noSound) };
        }
        // Its karaoke video does not play: on to the next song.
        if (answer === 'song_unplayable') break;
      }
      if (!on.current) break;
      await send(id);
      done += 1;
    }
    return { tone: sure > 0 ? 'success' : 'info', text: tx(`노래 ${done}곡을 마쳤습니다. 영상 ${looked}개를 훑어보고 ${sure}개의 시간을 맞춰 손님에게 보이게 했고, 혼자 추는 ${sent}개를 댄스모션검수로 보냈습니다.`, `${done} songs done: ${looked} videos looked at, ${sure} timed and shown to visitors, ${sent} of one person sent to the motion review.`) };
  };

  /** D-170: a call of the work that runs by itself: made again while the server is away. */
  const steady = <T,>(path: string, options: { method?: 'POST'; body?: unknown } = {}) => patientApi<T>(path, options, () => on.current, setAway);

  /** What was scanned, and the work list, as the server has them now. */
  const readAll = async () => {
    const [learned, links, attempts, board] = await Promise.all([
      steady<{ learned: LearnedSummary[] }>('/dance/learned'),
      steady<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links'),
      steady<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
      steady<{ work: WorkBoard }>('/dance/work'),
    ]);
    return { learned: learned.learned, links: links.links, attempts: attempts.attempts, work: board.work };
  };

  /** D-200: what the shared judgement gives this window to do for the song now. */
  const dutyNow = async (id: string): Promise<Duty | null> => {
    const song = latest.current.find((item) => item.songVideoId === id);
    if (!song) return null;
    const { learned, links, attempts } = await readAll();
    const duty = dutiesOf(song, itemsOf(motionItems(latest.current, learned, links, attempts), id)).find((one) => one.who === 'laptop') ?? null;
    // D-201: said before the work: a video is laid aside only after somebody worked at it.
    if (duty) await adminApi('/dance/duties/begun', { method: 'POST', body: { songVideoId: id, step: duty.step, videoId: duty.videoId } }).catch(() => undefined);
    return duty;
  };
  /** It was worked at. If nothing came of it, the server lays the video aside (true), so that it is not tried over and over. */
  const triedDuty = async (id: string, duty: Duty | null): Promise<boolean> => {
    if (!duty || !on.current) return false;
    const { aside } = await steady<{ aside: boolean }>('/dance/duties/tried', { method: 'POST', body: { songVideoId: id, step: duty.step, videoId: duty.videoId } }).catch(() => ({ aside: false }));
    if (aside) setSongs((await steady<{ songs: FindSong[] }>('/dance/finds')).songs);
    return aside;
  };

  /**
   * D-165 — one song as far as the program can take it: one dance of one person, one music video,
   * then the scan of that dance. What does not do gives way to the next video, two scans at most.
   */
  const wholeSong = async (id: string, say: (step: StepId, task: Task) => void, through: boolean, /** D-189: other songs wait: one scan of this one, then theirs. */ more: boolean): Promise<Whole> => {
    const songNow = () => latest.current.find((item) => item.songVideoId === id) ?? null;
    const itemsNow = async (): Promise<MotionItem[]> => {
      const { learned, links, attempts } = await readAll();
      return motionItems(latest.current, learned, links, attempts).filter((item) => item.song.songVideoId === id);
    };
    const sound = new SongSound(tool(), id);
    const skip = new Set<string>();
    // D-193: the music video comes after the dance is finished (`musicVideos`).
    const nextDance = () => {
      const target = songNow();
      const next = target && nextForOne(target, skip);
      return next?.find.kind === 'dance' ? next : null;
    };
    const before = await itemsNow();
    // Finished before and taken up again: another dance is looked for, to make its moves surer.
    const finished = before.some(motionDone);
    // D-236: only when it was pressed for, or a link was given for it. The work goes by `dutiesOf`, and a finished song has no other dance to do.
    if (finished && through && !givenLeft(songNow())) return { kind: 'finished' };
    if (finished) for (const item of before) if (item.learned) skip.add(item.find.danceVideoId);
    let scans = 0;
    let failed: AttemptReason | null = null;
    let last: number | null = null;
    while (on.current) {
      if (more && scans > 0 && (nextDance() || guessToScan(songNow(), skip) || crowdToScan(songNow(), skip))) return { kind: 'later', score: last };
      for (let next = nextDance(); next && on.current; next = nextDance()) {
        const task = { song: songNow()!, find: next.find };
        say('dance', task);
        setChoice({ songVideoId: id, danceVideoId: next.find.danceVideoId, step: next.step });
        if (next.step === 'look') {
          await lookOne(task);
          continue;
        }
        const answer = await timeOne(task, sound);
        if (on.current && notKaraoke.current === id) {
          await changeKaraoke(id);
          return on.current ? { kind: 'song_changed' } : { kind: 'stopped' };
        }
        if (answer === 'no_sound') return { kind: 'message', message: { tone: 'warning', text: tx(...noSound) } };
        if (answer === 'song_unplayable') return { kind: 'song_unplayable' };
        if (answer === 'unplayable') skip.add(next.find.danceVideoId);
      }
      if (!on.current) break;
      const target = songNow();
      for (const task of target ? unsentOf([target]) : []) await save(id, task.find.danceVideoId, { solo: true });
      await sending.current.catch(() => undefined);

      // D-167: no start is sure: the best guess is scanned, and heard at the end together with its moves.
      // D-218: nobody dances alone in any of them: one dancer of several is scanned.
      const guess = guessToScan(songNow(), skip) ?? crowdToScan(songNow(), skip);
      if (guess && guess.solo === null) await save(id, guess.danceVideoId, { solo: true });
      const items = (await itemsNow()).filter((item) => !skip.has(item.find.danceVideoId) && (item.find.verdict !== '' || !startGuessed(item) || item.find.danceVideoId === guess?.danceVideoId));
      const ready = toFinish(items) ?? items.find((item) => motionNext(item) === 'finish' && !item.find.aside);
      if (ready) return { kind: 'ready', item: ready };
      // Scanned before, not well enough: another video, unless scans have got better since. Pressed for this song: one that gave nothing is tried once more.
      const poor = items.filter((item) => through ? poorScan(item) : motionNext(item) === 'rescan' && stoppedAt(item.find.danceVideoId) === null && item.link?.review !== 'scan' && !learnedOutdated(item.learned?.quality));
      const open = items.filter((item) => !poor.includes(item) && !item.find.aside && item.sent && (item.find.verdict === 'use' || item.find.danceVideoId === guess?.danceVideoId) && ['scan', 'rescan'].includes(motionNext(item))).sort((a, b) => Number(isAlone(b.find)) - Number(isAlone(a.find)));
      // D-189: one that was stopped half way goes on first.
      const toScan = open.find((item) => stoppedAt(item.find.danceVideoId) !== null) ?? open[0];
      if (!toScan) {
        if (poor.length === 0 && (await moreOf(id, 'dance'))) continue;
        if (!on.current) break;
        if (poor.length === 0) return finished ? { kind: 'finished' } : { kind: 'blocked', scan: failed };
        for (const item of poor) skip.add(item.find.danceVideoId);
        failed ??= poor[0]!.attempt?.reason ?? 'low_score';
        continue;
      }
      if (more && scans > 0) return { kind: 'later', score: last };
      if (scans >= SCANS_MAX) return finished ? { kind: 'finished' } : { kind: 'blocked', scan: failed ?? 'low_score' };
      scans += 1;
      const task = { song: toScan.song, find: toScan.find };
      say('scan', task);
      setChoice({ songVideoId: id, danceVideoId: toScan.find.danceVideoId, step: 'scan' });
      const passed = () => dropped(id, toScan.find.danceVideoId);
      setMachine('scan');
      setScan({ progress: null, seconds: toScan.find.durationSec });
      runLog.pass(1, null);
      try {
        const result = await scanItem(tool(), toScan, {}, {
          isOn: () => on.current && !passed(),
          passed,
          progress: (progress) => setScan({ progress, seconds: toScan.find.durationSec }),
          pose: (pose, feet) => drawPose(figure.current, pose, feet),
          again: (_rate, pass, score) => runLog.pass(pass, score),
          away: setAway,
        });
        // D-190: passed over by the operator: the next video of the song, and it was no try.
        if (on.current && passed()) {
          scans -= 1;
          continue;
        }
        if (result.kind === 'stopped') break;
        if (result.kind === 'merged') return { kind: 'finished' };
        if (result.kind === 'failed') failed = result.reason;
        last = result.kind === 'failed' ? null : result.score;
        // Good enough or not is told by the list, which is read again; one that is not is passed over.
        if (result.kind === 'failed' || result.kind === 'worse' || result.score < PUBLISH_SCORE) skip.add(toScan.find.danceVideoId);
      } finally {
        setScan(null);
      }
    }
    return { kind: 'stopped' };
  };

  /**
   * D-193 — the music video of a song that has its dance: timed by its sound, the long match tried
   * on one of them. When none is sure the best guess is taken, and the song waits in the review store.
   * D-216: then what is still a guess is settled.
   */
  const musicVideo = async (id: string, say: (task: Task) => void): Promise<'done' | 'none' | 'no_sound' | 'stopped' | 'song_changed'> => {
    const songNow = () => latest.current.find((item) => item.songVideoId === id) ?? null;
    const sound = new SongSound(tool(), id);
    let parted = false;
    const changed = async () => {
      await changeKaraoke(id);
      return on.current ? ('song_changed' as const) : ('stopped' as const);
    };
    for (;;) {
    for (let song = songNow(), next = song && nextVideo(song); song && next && on.current; song = songNow(), next = song && nextVideo(song)) {
      const task = { song, find: next.find };
      say(task);
      setChoice({ songVideoId: id, danceVideoId: next.find.danceVideoId, step: next.step });
      // D-231: of an unknown uploader: is it a film at all?
      if (next.step === 'look') {
        await lookOne(task);
        if (on.current && notKaraoke.current === id) return changed();
        continue;
      }
      const answer = await timeOne(task, sound);
      if (on.current && notKaraoke.current === id) return changed();
      if (answer === 'no_sound') return answer;
      if (answer === 'song_unplayable') return 'none';
      // It will not play the next time either. That says nothing of its sound (D-233): the reason is kept as it is.
      if (answer === 'unplayable') await save(id, next.find.danceVideoId, { verdict: 'drop', reasons: ['unplayable'] });
      if (answer === 'unsure' && !parted) {
        parted = true;
        const parts = await partsOne(task, sound);
        if (on.current && notKaraoke.current === id) return changed();
        if (parts === 'no_sound') return parts;
        if (parts === true) await save(id, next.find.danceVideoId, { verdict: 'use', byProgram: true });
      }
    }
    if (!on.current) return 'stopped';
    if (await moreOf(id, 'mv')) continue;
    if (!on.current) return 'stopped';
    let passed = false;
    const guess = guessedVideo(songNow());
    if (guess) await save(id, guess.danceVideoId, { verdict: 'use', byProgram: true });
    // D-216: what is still a guess, of the dance or the music video, is settled by hearing all of them against each other.
    for (let song = songNow(), pair = song && toSettle(song); song && pair && on.current; song = songNow(), pair = song && toSettle(song)) {
      const { dance, film } = pair;
      const shown = song;
      say({ song, find: dance });
      setMachine('timing');
      const beheld = film && isGuessedStart(film) ? film : dance;
      setChoice({ songVideoId: id, danceVideoId: beheld.danceVideoId, step: 'time', fixed: beheld === dance });
      const beside = (find: DanceFind) => ({ videoId: find.danceVideoId, seconds: find.durationSec ?? shown.durationSec ?? 200, offsetSec: find.offsetSec, sections: find.sections, sure: !isGuessedStart(find) });
      const settled = await settleTogether(tool(), { songSeconds: song.durationSec ?? 200, dance: beside(dance), film: film && beside(film) }, sound);
      if (on.current && notKaraoke.current === id) return changed();
      // The music video was passed over: another one, and then the dance has its turn again.
      if (on.current && film && dropped(id, film.danceVideoId)) {
        passed = true;
        break;
      }
      if (settled === 'no_sound' || settled === 'stopped') return settled;
      const result = settled === 'unplayable' ? { dance: null, film: null } : settled;
      if (isGuessedStart(dance)) {
        // D-237: another arrangement goes, and the next dance has its turn. One that a person gave is left to them.
        if (result.dance === 'other' && !dance.given) await save(id, dance.danceVideoId, { verdict: 'drop', reasons: ['other'], note: tx('노래와 편곡이 달라 프로그램이 뺌', 'taken off by the program: another arrangement'), sound: 'drift', heardWhole: true });
        else await save(id, dance.danceVideoId, { heardWhole: true, ...(result.dance === 'other' ? {} : (result.dance ?? {})) });
      }
      if (film && isGuessedStart(film)) {
        // Another recording of the song: it goes, and the next one of the list has its turn.
        if (result.film === 'other') await save(id, film.danceVideoId, { verdict: 'drop', reasons: ['other'], note: tx('노래와 다른 녹음이라 프로그램이 뺌', 'taken off by the program: another recording'), sound: 'none', heardWhole: true });
        else await save(id, film.danceVideoId, { heardWhole: true, ...(result.film ?? {}) });
      }
    }
    if (passed) continue;
    await sending.current.catch(() => undefined);
    return songNow()?.finds.some((find) => find.kind === 'mv' && find.verdict === 'use') ? 'done' : 'none';
    }
  };

  /** D-193: between two songs the live board is shown for a moment: what is done rides on, and a whole set is packed. */
  const showBoard = async (name: string) => {
    setView('work');
    setMachine('pack');
    setRunning({ kind: 'look', name, text: tx(`${name ? `"${name}" ` : ''}끝난 작업을 창고로 보내는 중 · 곧 저절로 이어서 합니다`, `${name ? `"${name}": ` : ''}the finished work goes to its store · the work goes on by itself in a moment`) });
    setParade(true);
    await new Promise((next) => setTimeout(next, 800));
    await rereadMap();
    for (let ms = 0; ms < PARADE_MS && on.current; ms += 200) await new Promise((next) => setTimeout(next, 200));
    setParade(false);
  };

  /**
   * D-144, D-165 — the song pressed, from its links or name to moves that wait for a person's
   * look. One that cannot be taken further is put on hold with the reason, and the next song the
   * operator put on the list is taken up. D-168, D-170: so it is after one that is scanned, and after the
   * operator's songs every song of the list that can be taken further; a song that fails does not end
   * the run. At the end the scanned dances are opened to be looked at.
   */
  const workOn = (first: () => Promise<number | 'channel' | undefined>, /** D-188: the run of 댄스모션검수 goes on. */ goesOn = false) =>
    run('find', tx('곡을 준비하는 중', 'Getting the song ready'), async () => {
      if (!goesOn) runLog.begin();
      const refused = await shareTab();
      if (refused) return refused;
      if (!(await tool().loadEngine())) return noEngine();
      const taken = new Set<number>();
      const passed: string[] = [];
      // The songs on hold are on the list with their reasons: many are only counted here.
      const told = () => (passed.length > 2 ? tx(`보류·건너뜀 ${passed.length}곡`, `${passed.length} on hold or passed over`) : passed.join(' · '));
      const pressed = await first();
      let id = pressed === 'channel' ? undefined : pressed;
      // What was pressed for is tried once more also when it gave nothing before; what follows by itself is not.
      let through = pressed === undefined;
      let retried = false;
      const ready: Array<{ name: string; item: MotionItem; why: string }> = [];
      /** D-181: scanned well: finished without a press, to be looked at later. */
      const finished: string[] = [];
      const finishedText = () => (finished.length > 1 ? tx(`${finished.length}곡을 저절로 완료했습니다`, `${finished.length} songs finished by themselves`) : tx(`"${finished[0]}" 저절로 완료했습니다`, `"${finished[0]}" finished by itself`));
      /** Songs that ended in an error since the last that did not. */
      const failures = new Set<string>();
      /** D-201: once more after an error, which may have been the network. */
      const again = new Set<string>();
      const gone = new Set<string>();
      /** Songs that waited for searches, until when they are left alone. */
      const later = new Map<number, number>();
      /** D-191, D-194: the play test of the karaoke videos, only while there is no dance song to work on. */
      const karaoke = new KaraokeTurns({
        isOn: () => on.current,
        call: steady,
        country: deviceCountry(),
        tryPlay: (videoId) => tool().tryPlay(videoId),
        say: (video) => {
          setMachine('review');
          setJob(null);
          setChoice(null);
          setView('check');
          setRunning({ kind: 'play', name: video.title, text: `${tx('댄스 스캔 아님 · 노래방 영상 재생 검사', 'Not a dance scan · play test of karaoke videos')}${video.chartRank ? tx(` · 차트 ${video.chartRank}위`, ` · no. ${video.chartRank}`) : ''} · ${video.title}` });
        },
      });
      testRun.current = karaoke;
      const karaokeText = () => (karaoke.checked > 0 ? tx(`노래방 영상 ${karaoke.checked}개 검사(재생 안 됨 ${karaoke.refused}개)`, `${karaoke.checked} karaoke videos tested (${karaoke.refused} do not play)`) : '');
      /** The next stuck song of the list, put on the work list without a search. */
      const nextListed = async (): Promise<number | undefined> => {
        for (const songId of leftToDo(latest.current, await readAll())) {
          if (gone.has(songId)) continue;
          gone.add(songId);
          const taken = await steady<{ id: number }>('/dance/work/listed', { method: 'POST', body: { songVideoId: songId } }).catch(() => null);
          if (taken) return taken.id;
        }
        return undefined;
      };
      /** The tab has no sound: no music video can be timed, but the rest goes on. */
      let mute: Message | null = null;
      const filmed = new Set<string>();
      /** The music videos of songs that have their dance. True: one song at least was gone through. */
      const musicVideos = async (): Promise<boolean> => {
        let any = false;
        for (const target of videosLeft(latest.current, await readAll())) {
          if (!on.current || mute || (await newerVersion())) break;
          // D-222: a song another window is at is left to it.
          if (filmed.has(target.songVideoId) || !(await claimSong(target.songVideoId))) continue;
          filmed.add(target.songVideoId);
          any = true;
          setView('check');
          const duty = await dutyNow(target.songVideoId);
          const answer = await musicVideo(target.songVideoId, (task) => {
            const { kind } = task.find;
            open(task.song.songVideoId, task.find.danceVideoId, kind);
            setRunning({ kind: 'sound', name: task.song.title, text: `${soFar()}"${task.song.title || task.song.songVideoId}" ${kind === 'mv' ? tx(...DOING.mv) : tx('춤 시작 시간을 처음부터 끝까지 다시 듣는 중', 'hearing its dance from beginning to end to be sure of the start')} · ${task.find.title || task.find.danceVideoId}` });
          });
          if (answer === 'no_sound') mute = { tone: 'warning', text: tx(...noSound) };
          // The next one of the song has its turn at once.
          if ((answer === 'done' || answer === 'none') && (await triedDuty(target.songVideoId, duty))) filmed.delete(target.songVideoId);
          setChoice(null);
          // D-225: the same song with its new karaoke video.
          if (answer === 'song_changed') return (await musicVideos()) || on.current;
          if (answer === 'done') await showBoard(all.find((song) => song.songVideoId === target.songVideoId)?.title ?? '');
        }
        return any && mute === null && on.current;
      };
      const renewed = new Set<string>();
      /**
       * D-214: one dance that visitors have, scanned an earlier way, is scanned once more; one at a
       * time, as a new song goes before the next. Visitors keep the earlier moves unless the new ones do.
       */
      const renewOne = async (): Promise<boolean> => {
        let next: ReturnType<typeof renewalsLeft>[number] | undefined;
        // D-222: one that another window is at is left to it.
        for (const one of renewalsLeft(latest.current, await readAll())) {
          if (renewed.has(one.item.find.danceVideoId) || !(await claimSong(one.item.song.songVideoId))) continue;
          next = one;
          break;
        }
        if (!next || !on.current) return false;
        const { song, find } = next.item;
        const name = song.title || song.songVideoId;
        renewed.add(find.danceVideoId);
        await adminApi('/dance/duties/begun', { method: 'POST', body: { songVideoId: song.songVideoId, step: 'renew', videoId: find.danceVideoId } }).catch(() => undefined);
        setView('check');
        setJob(null);
        setChoice(null);
        setMachine('scan');
        open(song.songVideoId, find.danceVideoId, find.kind);
        setRunning({ kind: 'scan', name, text: `${soFar()}"${name}" ${tx('완성된 춤을 더 나아진 방식으로 다시 스캔하는 중', 'its finished dance is scanned again the better way')} · ${find.title || find.danceVideoId}` });
        setScan({ progress: null, seconds: find.durationSec });
        runLog.pass(1, null);
        try {
          const result = await scanItem(tool(), next.item, {}, {
            isOn: () => on.current,
            progress: (progress) => setScan({ progress, seconds: find.durationSec }),
            pose: (pose, feet) => drawPose(figure.current, pose, feet),
            again: (_rate, pass, score) => runLog.pass(pass, score),
            away: setAway,
          });
          // No better this time: the server leaves it alone for a while.
          if (result.kind === 'failed' || result.kind === 'worse') await triedDuty(song.songVideoId, next.duty);
        } catch (error) {
          // Signed out; anything else is this video's, and the others have their turn.
          if (isAppError(error) && error.status === 401) throw error;
        } finally {
          setScan(null);
        }
        return on.current;
      };
      /**
       * D-187: nothing is left now, but the server still looks for videos: the shared screen waits for
       * them, so that nobody has to press again. Undefined: nothing more will come, or it was stopped.
       */
      const nextFound = async (): Promise<number | undefined> => {
        while (on.current) {
          if (await newerVersion()) return undefined;
          if (await musicVideos()) continue;
          await claimSong('');
          const { looking } = await steady<StuckSongs>('/dance/stuck');
          const { work: board } = await steady<{ work: WorkBoard }>('/dance/work');
          setWork(board);
          const now = Date.now();
          for (const [item, until] of later) if (until <= now) later.delete(item);
          // What was held and waits again, the server has found something for.
          const fresh = nextWaiting(board, new Set(later.keys()));
          if (!fresh) setSongs((await steady<{ songs: FindSong[] }>('/dance/finds')).songs);
          if (fresh) {
            setSongs((await steady<{ songs: FindSong[] }>('/dance/finds')).songs);
            return fresh.id;
          }
          // One of the list that nobody put in, and that could not go on before.
          const listed = await nextListed();
          if (listed !== undefined) return listed;
          // D-217: nothing is left for the songs of the list: one of a registered channel, before the finished ones are scanned again.
          const { id: channelSong } = await steady<{ id: number | null }>('/dance/work/channel', { method: 'POST' });
          if (channelSong !== null) return channelSong;
          if (await renewOne()) continue;
          // D-191: meanwhile the karaoke videos are tested, and the dance songs looked for again in between.
          const tested = karaoke.checked;
          // Something may have come in while they played.
          if ((await karaoke.play(LOOK_AGAIN_SEC * 1000)) || karaoke.checked > tested) continue;
          if (!on.current || (looking === 0 && later.size === 0)) return undefined;
          // What was scanned so far is there to look at meanwhile.
          setView('work');
          setMachine('dance');
          const so = soFar().replace(/ · $/, '');
          setRunning({ kind: 'find', waits: true, text: `${tx(`서버가 ${looking + later.size}곡의 영상을 찾는 중 · 찾으면 저절로 이어서 스캔합니다`, `The server looks for videos of ${looking + later.size} songs · the scans go on by themselves`)}${so ? ` · ${so}` : ''}` });
          for (let sec = 0; sec < LOOK_AGAIN_SEC && on.current; sec += 1) await new Promise((next) => setTimeout(next, 1000));
        }
        return undefined;
      };
      const soFar = () => {
        const parts = [...(finished.length > 0 ? [tx(`완료 ${finished.length}곡`, `${finished.length} finished`)] : []), ...(ready.length > 0 ? [tx(`확인할 것 ${ready.length}곡`, `${ready.length} to check`)] : []), ...(passed.length > 0 ? [tx(`보류·건너뜀 ${passed.length}곡`, `${passed.length} on hold or passed over`)] : []), ...(karaoke.checked > 0 ? [karaokeText()] : [])];
        return parts.length > 0 ? `${parts.join(' · ')} · ` : '';
      };
      const allDone = (): Message | null => {
        const [one] = ready;
        const before = `${karaoke.checked > 0 ? `${karaokeText()} · ` : ''}${finished.length > 0 ? `${finishedText()} · ` : ''}${passed.length > 0 ? `${told()} · ` : ''}`;
        if (!one) setView('work');
        if (!one && finished.length > 0) return { tone: 'success', text: `${before}${tx('시간 날 때 "완성된 댄스곡"의 "검수할 것"에서 봐 주세요.', 'Look at them under "To review" in "Finished dance songs" when you have time.')}` };
        if (!one) return { tone: passed.length > 0 ? 'warning' : 'info', text: `${karaoke.checked > 0 ? `${karaokeText()} · ` : ''}${passed.length > 0 ? `${told()} · ` : ''}${tx('더 이어서 할 수 있는 곡이 없어 멈췄습니다.', 'No other song can be taken further, so the work stopped.')}` };
        const text: [string, string] =
          ready.length > 1
            ? [`${ready.length}곡은 스캔까지 끝났습니다. 확인할 것이 있어 기다립니다 (${ready.map((entry) => `"${entry.name}": ${entry.why}`).slice(0, 3).join(' / ')}${ready.length > 3 ? ' …' : ''}). 한 곡씩 보고 괜찮으면 "완료하기"를 눌러 주세요.`, `${ready.length} songs are scanned and have something to check (${ready.map((entry) => `"${entry.name}": ${entry.why}`).slice(0, 3).join(' / ')}${ready.length > 3 ? ' …' : ''}). Look at them one by one and press "Finish" if they are right.`]
            : startGuessed(one.item)
              ? [`"${one.name}" 스캔까지 끝났습니다. 이제 한 번만 확인하면 됩니다.`, `"${one.name}" is scanned. One check is left.`]
              : [`"${one.name}" 스캔까지 끝났습니다. 확인할 것: ${one.why}. 춤을 보고 괜찮으면 "완료하기"를 눌러 주세요.`, `"${one.name}" is scanned. To check: ${one.why}. Look at the dance and press "Finish" if it is right.`];
        handOver(`${before}${tx(...text)}`);
        if (factory) return { tone: 'info', text: `${before}${tx(...text)}` };
        window.location.hash = hashTo('dance', one.item.song.songVideoId, one.item.find.danceVideoId);
        return null;
      };
      /** Stopped by the operator, or the sharing ended: what is ready is not lost. */
      const halted = (): Message | null => {
        setView('work');
        if (ended.current === 'renewed') return { tone: 'info', text: tx('새 버전으로 바꾸고 이어서 일합니다.', 'Taking up the new version, then the work goes on.') };
        const waiting = ready.length > 0 ? tx(` 확인할 것이 있는 ${ready.length}곡은 댄스모션검수에서 "완료하기"를 누를 수 있습니다.`, ` ${ready.length} with something to check wait in the motion review for "Finish".`) : '';
        return { tone: 'info', text: `${tx(`멈췄습니다. ${factory ? '공장 전원을 다시' : '위의 버튼을'} 누르면 하던 스캔을 멈춘 자리부터 이어서 합니다(새로고침하면 그 영상만 처음부터). 지금까지 스캔한 결과는 아래에 있습니다.`, factory ? 'Stopped. The power switch goes on where the scan stopped (after a reload, that video starts anew).' : 'Stopped. The button above goes on where the scan stopped (after a reload, that video starts anew). What was scanned so far is below.')}${finished.length > 0 ? ` ${finishedText()}.` : ''}${karaoke.checked > 0 ? ` ${karaokeText()}.` : ''}${waiting}` };
      };
      const close = (): Message | null => {
        const said = allDone();
        return mute && said ? { ...mute, text: `${said.text} ${mute.text}` } : said;
      };
      if (through) {
        id = (await nextListed()) ?? (await nextFound());
        if (id === undefined) return on.current ? close() : halted();
      }
      // D-236: a window that took up a new version goes on with the list: nobody pressed for this song.
      through ||= goesOn;
      while (on.current) {
        setMachine('dance');
        setRunning({ kind: 'find', text: `${soFar()}${tx('다음 곡의 노래방 영상과 안무 영상을 찾는 중', 'Looking for the karaoke and dance videos')}` });
        const answer = await steady<{ step: WorkStep; work: WorkBoard; songs: FindSong[] }>('/dance/work/step', { method: 'POST', body: id ? { id } : {} });
        setSongs(answer.songs);
        setWork(answer.work);
        const { item, state } = answer.step;
        if (!item) return { tone: 'info', text: tx('작업할 곡이 없습니다.', 'No song to work on.') };
        taken.add(item.id);
        gone.add(item.songVideoId);
        const name = item.name || item.songVideoId || item.sourceVideoId;
        let board = answer.work;
        // D-222: another window took it a moment ago. Not a word of it: that window tells what becomes of it.
        if (answer.step.elsewhere) {
          later.set(item.id, Date.now() + ELSEWHERE_AGAIN_MS);
          through = true;
          id = nextWaiting(board, taken)?.id ?? (await nextListed()) ?? (await nextFound());
          if (id === undefined) return on.current ? close() : halted();
          continue;
        }
        gotSong(item.songVideoId);
        // D-188: which song of how many this is, and what follows, for the panel beside the video.
        const listedNext = leftToDo(latest.current, await readAll()).filter((songId) => !gone.has(songId));
        const waitingNext = board.items.filter((one) => one.status === 'waiting' && !taken.has(one.id));
        const after = [...waitingNext.map((one) => one.name || one.songVideoId), ...listedNext.filter((songId) => !waitingNext.some((one) => one.songVideoId === songId)).map((songId) => latest.current.find((one) => one.songVideoId === songId)?.title || songId)];
        runLog.song({ name, next: after[0] ?? '', after: after.length });
        const ended = (end: 'done' | 'held' | 'passed', text: string) => runLog.end({ name, end, text });
        // D-168: no searches are left today, but other songs need none.
        if (state === 'busy') later.set(item.id, Date.now() + SEARCHES_AGAIN_MS);
        if (state === 'busy') ended('passed', tx('오늘 검색 한도가 끝나 다음에', 'Waits for tomorrow’s searches'));
        else if (state === 'held') ended('held', tx(...HELD[item.reason]));
        if (state === 'busy') passed.push(`"${name}" ${tx('오늘 검색 한도가 끝나 다음에', 'waits for tomorrow’s searches')}`);
        else if (state === 'held') passed.push(`"${name}" ${tx('보류', 'on hold')}: ${tx(...HELD[item.reason])}`);
        else {
          setView('check');
          open(item.songVideoId);
          const duty = await dutyNow(item.songVideoId);
          const whole: Whole | { kind: 'failed'; error: unknown } = await wholeSong(item.songVideoId, (step, task) => {
            open(task.song.songVideoId, task.find.danceVideoId, task.find.kind);
            setJob({ id: item.id, step });
            setRunning({ kind: step === 'scan' ? 'scan' : 'look', text: `${soFar()}"${name}" ${tx(...DOING[step])} · ${task.find.title || task.find.danceVideoId}` });
          }, through, after.length > 0).catch((error: unknown) => ({ kind: 'failed' as const, error }));
          setScan(null);
          if (!on.current || whole.kind === 'stopped') return halted();
          if (whole.kind === 'message') return whole.message;
          if (whole.kind === 'failed') {
            // Signed out, or three songs in a row: it is not the song.
            failures.add(item.songVideoId);
            if (failures.size >= 3 || (isAppError(whole.error) && whole.error.status === 401)) throw whole.error;
            ended('passed', tx('오류가 나서 건너뜀', 'Passed over after an error'));
            passed.push(`"${name}" ${tx('오류로 건너뜀', 'passed over after an error')}`);
            if (!again.has(item.songVideoId)) {
              again.add(item.songVideoId);
              gone.delete(item.songVideoId);
            }
          } else failures.clear();
          if (whole.kind === 'song_changed') {
            setChoice(null);
            id = item.id;
            continue;
          }
          if (whole.kind === 'song_unplayable' && !retried) {
            // Its karaoke video was refused while timing: once more with another one.
            retried = true;
            id = item.id;
            continue;
          }
          // D-189: it stays on the list, and its next video is taken up after the other songs.
          if (whole.kind === 'later') {
            setWork((board = (await steady<{ work: WorkBoard }>('/dance/work')).work));
            ended('held', `${whole.score === null ? tx('못 읽음', 'Not read') : tx(`${whole.score}점 (${PUBLISH_SCORE}점 필요)`, `${whole.score} (${PUBLISH_SCORE} needed)`)}. ${tx('다른 곡을 먼저 하고, 이 곡은 다른 영상으로 다시 합니다.', 'Other songs first, then this one again with another video.')}`);
          } else if (whole.kind !== 'failed') {
            const end = await steady<{ item: WorkItem; work: WorkBoard }>(`/dance/work/${item.id}/finish`, { method: 'POST', body: whole.kind === 'blocked' && whole.scan ? { noMoves: true } : {} });
            board = end.work;
            if ((whole.kind === 'blocked' || whole.kind === 'finished') && (await triedDuty(item.songVideoId, duty))) board = (await steady<{ work: WorkBoard }>('/dance/work')).work;
            setWork(board);
            if (whole.kind === 'ready') {
              const why = await finishByItself(whole.item, steady);
              if (why === null) {
                finished.push(name);
                ended('done', whole.item.score === null ? '' : tx(`${whole.item.score}점`, `Scored ${whole.item.score}`));
                board = (await steady<{ work: WorkBoard }>('/dance/work')).work;
                setWork(board);
                setSongs((await steady<{ songs: FindSong[] }>('/dance/finds')).songs);
              } else {
                ended('held', waitText(tx, why));
                ready.push({ name, item: whole.item, why: waitText(tx, why) });
              }
            } else {
              if (whole.kind === 'finished') ended('done', tx('이미 완성된 곡', 'Finished already'));
              else ended('held', `${whole.kind === 'blocked' && whole.scan ? `${reasonText(tx, whole.scan)}. ` : ''}${tx(...HELD[end.item.reason])}`);
              passed.push(whole.kind === 'finished' ? `"${name}" ${tx('이미 완성된 곡입니다', 'is finished already')}` : `"${name}" ${tx('보류', 'on hold')}: ${tx(...HELD[end.item.reason])}${whole.kind === 'blocked' && whole.scan ? ` (${reasonText(tx, whole.scan)})` : ''}`);
            }
          }
        }
        retried = false;
        setJob(null);
        through = true;
        const last = runLog.read().ends.at(-1);
        if (last?.end === 'done' && on.current) await showBoard(last.name);
        await musicVideos();
        // D-219: between two songs, so that nothing is lost.
        await newerVersion();
        if (!on.current) return halted();
        id = nextWaiting(board, taken)?.id ?? (await nextListed()) ?? (await nextFound());
        if (id === undefined) return on.current ? close() : halted();
      }
      return halted();
    });
  useEffect(() => {
    goOnWith.current = async (stream, board) => {
      if (await tool().adopt(stream)) await workOn(() => Promise.resolve(nextWaiting(board, new Set())?.id), true);
    };
  });
  /** The song that is open, whatever comes next on the list: put first there, and looked for anew when it was on hold. */
  const workOnSong = (target: FindSong) =>
    workOn(async () => {
      const board = (await adminApi<{ work: WorkBoard }>('/dance/work', { method: 'POST', body: { text: target.songVideoId, song: true } })).work;
      const item = board.items.find((entry) => entry.songVideoId === target.songVideoId);
      if (item && work?.items.some((entry) => entry.id === item.id && entry.status === 'held')) await adminApi(`/dance/work/${item.id}`, { method: 'PUT', body: { status: 'waiting' } });
      return item?.id;
    });
  const changeWork = (id: number, change: { name?: string; status?: 'waiting' | 'held' } | null) =>
    void act(async () => setWork((await adminApi<{ work: WorkBoard }>(`/dance/work/${id}`, change ? { method: 'PUT', body: change } : { method: 'DELETE' })).work));
  const autoSongs = (tasks: FindSong[]) => run('look', tx('시작하는 중', 'Starting'), async () => (await shareTab()) ?? (await songsStep(tasks.map((item) => item.songVideoId))));
  /** One video, on the operator's press. */
  const autoTime = (task: Task) =>
    run('sound', tx('두 영상의 소리를 비교하는 중', 'Comparing the sound'), async () => {
      const refused = await shareTab();
      if (refused) return refused;
      const sound = new SongSound(tool(), task.song.songVideoId);
      const answer = await timeOne(task, sound);
      if (answer === 'unsure' && task.find.kind === 'mv') return partsText(await partsOne(task, sound));
      if (answer === 'kept') return { tone: 'info', text: tx('소리만으로는 확실하지 않아, 맞춰 둔 시간과 손님 공개를 그대로 두었습니다.', 'The sound alone is not sure, so the start you set stays and visitors still get it.') };
      if (answer === 'no_sound') return { tone: 'warning', text: tx(...noSound) };
      if (answer === 'sure') return { tone: 'success', text: tx('시간이 확실히 맞아 손님에게 보입니다.', 'Timed surely and shown to visitors.') };
      if (answer === 'song_unplayable') return { tone: 'warning', text: tx('노래방 영상이 재생되지 않아 맞출 수 없습니다.', 'The karaoke video did not play, so nothing can be timed.') };
      if (answer === 'unplayable') return { tone: 'warning', text: tx('영상을 재생하지 못했습니다.', 'The video did not play.') };
      return answer === 'stopped' ? null : { tone: 'info', text: tx('소리로 짐작한 시간을 넣어 두었습니다. O·X는 누르지 않아도 됩니다. 이 곡을 작업하면 스캔까지 이어집니다.', 'The start the sound suggests is set. No O or X is needed: working on the song goes on to its scan.') };
    });
  const autoParts = (task: Task) =>
    run('sound', tx('시작하는 중', 'Starting'), async () => (await shareTab()) ?? partsText(await partsOne(task, new SongSound(tool(), task.song.songVideoId))));
  const autoLook = (task: Task) =>
    run('look', tx('혼자 추는 영상인지 보는 중', 'Looking for one dancer'), async () => {
      const refused = await shareTab();
      if (refused) return refused;
      if (!(await tool().loadEngine())) return noEngine();
      if (!(await lookOne(task))) return null;
      const now = latest.current.filter((item) => item.songVideoId === task.song.songVideoId);
      if (!unsentOf(now).some((item) => item.find.danceVideoId === task.find.danceVideoId)) return null;
      await save(task.song.songVideoId, task.find.danceVideoId, { solo: true });
      return { tone: 'success', text: tx('혼자 추는 영상이라 댄스모션검수로 보냈습니다.', 'One person: sent to the motion review.') };
    });

  // ---- The operator's decision ---------------------------------------------------------------

  const decide = (target: DanceFind, change: Change, goOn?: string | null, /** D-192: asked already. */ sure = false): Promise<void> =>
    act(async () => {
      if (!song) return;
      if (!sure && target.kind === 'dance' && (change.verdict === 'drop' || change.solo === false)) {
        // As the server has it now: it may have been finished since this screen was read.
        const { links: linked } = await adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links');
        if (linked[target.danceVideoId]?.some((link) => link.timingConfirmed && (change.solo === false || link.songVideoId === song.songVideoId))) {
          setLeaving({ title: song.title || song.songVideoId, go: () => void decide(target, change, goOn, true) });
          return;
        }
      }
      const waits = change.verdict === 'use' || change.solo ? work?.items.find((item) => item.songVideoId === song.songVideoId && item.status === 'held') : undefined;
      // One person dances in it: with the O it is also the one to scan.
      await save(song.songVideoId, target.danceVideoId, waits && change.verdict === 'use' && target.kind === 'dance' && target.solo === null && isAlone(target) ? { ...change, solo: true } : change);
      setDropping(false);
      if (change.verdict === 'use') setMessage({ tone: 'success', text: tx('확인했습니다. 이제 손님이 이 노래에서 이 영상을 고를 수 있습니다.', 'Done: visitors can now choose this video beside the song.') });
      if (change.solo) setMessage({ tone: 'success', text: tx('댄스모션검수로 보냈습니다. 왼쪽 메뉴 "댄스모션검수"에서 동작을 읽습니다.', 'Sent on: its moves are read in "Dance motion review".') });
      // A song on hold goes on by itself once a dance of one person is confirmed.
      if (waits) {
        setWork((await adminApi<{ work: WorkBoard }>(`/dance/work/${waits.id}/finish`, { method: 'POST', body: {} })).work);
        setMessage({ tone: 'success', text: tx('확인했습니다. 위의 "이 곡 작업"을 누르면 모션 스캔까지 이어서 합니다.', 'Done. Press "Work on this song" above to go on to its scan.') });
      }
      const next = goOn !== undefined ? goOn : change.verdict === 'drop' ? nextOpen(ofKind, target.danceVideoId, song?.durationSec ?? null) : null;
      if (next) setVideoId(next);
    });
  const sendAll = () =>
    act(async () => {
      for (const task of suggested) await save(task.song.songVideoId, task.find.danceVideoId, { solo: true });
      setMessage({ tone: 'success', text: tx(`${suggested.length}개를 댄스모션검수로 보냈습니다.`, `${suggested.length} sent to the dance motion review.`) });
    });
  const shift = (target: DanceFind, by: number) => {
    if (!song) return;
    const offsetSec = Math.round(Math.max(-120, Math.min(120, target.offsetSec + by)) * 100) / 100;
    save(song.songVideoId, target.danceVideoId, { offsetSec }).catch((error: unknown) => setMessage({ tone: 'danger', text: failure(tx, error) }));
  };

  const box = 'rounded-skin-md border border-line bg-surface p-3';
  const input = 'gk-focusable min-h-11 min-w-0 flex-1 rounded-skin-sm border border-line bg-canvas px-3 text-fg';
  const badge = (item: DanceFind) =>
    item.verdict === 'use' ? (
      <Badge tone="success">{item.byProgram ? tx('자동 O', 'Auto O') : tx('O 손님에게 보임', 'O Shown')}</Badge>
    ) : item.verdict === 'drop' ? (
      <Badge tone="danger">{tx('X 제외', 'X Out')}</Badge>
    ) : isUnfit(item) ? (
      <Badge tone="neutral">{tx(...whyApart(item))}</Badge>
    ) : item.sound === 'parts' ? (
      <Badge tone="primary">{tx('구간마다 맞춤', 'Matched in parts')}</Badge>
    ) : item.sound === 'sure' ? (
      <Badge tone="primary">{tx('소리 맞음', 'Sound matches')}</Badge>
    ) : item.sound === 'drift' ? (
      <Badge tone="warning">{tx('중간부터 어긋남', 'Drifts apart')}</Badge>
    ) : item.sound === 'none' ? (
      <Badge tone="warning">{tx('소리 안 맞음', 'Sound differs')}</Badge>
    ) : item.sound === 'guess' ? (
      <Badge tone="warning">{tx('시간 불확실', 'Timing not sure')}</Badge>
    ) : (
      <Badge tone="neutral">{tx('확인 전', 'To check')}</Badge>
    );
  const card = (item: DanceFind) => (
    <li key={item.danceVideoId} className="w-52 shrink-0">
      <button
        type="button"
        disabled={running !== null}
        aria-pressed={item === find}
        onClick={() => {
          setVideoId(item.danceVideoId);
          setDropping(false);
        }}
        className={cn('gk-focusable flex h-full w-full flex-col justify-between gap-1 rounded-skin-sm border p-2 text-start text-sm', item === find ? 'border-primary bg-surface-alt' : 'border-line bg-surface hover:bg-surface-alt')}
        data-testid="match-video"
        data-video-id={item.danceVideoId}
        data-verdict={item.verdict}
        data-fit={item.fit}
        data-sound={item.sound}
        data-solo={item.solo === null ? '' : item.solo}
        data-program={item.byProgram}
      >
        <span className="line-clamp-2 font-semibold" translate="no">
          {item.title || item.danceVideoId}
        </span>
        <span className="flex flex-wrap items-center gap-1">
          {refusedDances.has(item.danceVideoId) && item.verdict !== 'drop' ? <Badge tone="danger">{tx('재생 안 됨', 'Does not play')}</Badge> : badge(item)}
          <span className="text-muted">{minutes(item.durationSec)}</span>
          {item.solo ? <Badge tone="primary">{tx('댄스모션', 'Motion')}</Badge> : item.kind === 'dance' && item.look === null && item.single ? <Badge tone="primary">{tx('제목에 1인', 'Solo by title')}</Badge> : null}
          {item.mirrored ? <Badge tone="neutral">{tx('거울', 'Mirror')}</Badge> : null}
        </span>
      </button>
    </li>
  );
  const songRow = (item: FindSong) => {
    const use = item.finds.filter((entry) => entry.verdict === 'use').length;
    const left = item.finds.filter(isOpen).length;
    // Something to dance to is shown already: the others are spare, nobody has to look at them.
    const spare = item.finds.some((entry) => entry.kind === 'dance' && entry.verdict === 'use');
    return (
      <li key={item.songVideoId}>
        <button type="button" disabled={running !== null} aria-pressed={item === song} onClick={() => open(item.songVideoId)} className={cn('gk-focusable flex w-full flex-col rounded-skin-sm border px-2 py-2 text-start text-sm', item === song ? 'border-primary bg-surface-alt' : 'border-transparent hover:bg-surface-alt')} data-testid="match-song" data-video-id={item.songVideoId}>
          <span className="line-clamp-2 font-semibold" translate="no">
            {item.title || item.songVideoId}
          </span>
          <span className="text-xs">
            <span className={use > 0 ? 'text-success' : 'text-muted'}>{tx(`보임 ${use}`, `shown ${use}`)}</span>
            <span className={left > 0 && !spare ? 'text-warning' : 'text-muted'}>{spare ? tx(` · 예비 ${left}`, ` · spare ${left}`) : tx(` · 확인할 것 ${left}`, ` · to check ${left}`)}</span>
          </span>
        </button>
      </li>
    );
  };
  const advice = find ? adviceOf(find) : null;

  const runningLine = running ? (
    <p className={cn('shrink-0 rounded-skin-sm border border-primary break-words px-3 text-sm font-semibold', factory ? 'truncate py-1' : 'py-2')} role="status" data-testid="match-running" data-kind={running.kind}>
      {away ? tx('서버 연결을 기다리는 중 (자동으로 이어집니다) · ', 'Waiting for the server (it goes on by itself) · ') : ''}
      {running.text}
      {running.kind === 'find' ? '' : tx(' · 다른 탭으로 옮기거나 화면을 내리지 마세요', ' · do not switch tabs or scroll')}
    </p>
  ) : null;
  const offerBox = offer ? (
    <OfferBox
      offer={offer}
      onType={() => {
        if (offered.current) offered.current.left = OFFER_SEC;
      }}
      onGive={(link) => {
        if (offered.current) offered.current.link = link;
      }}
      onSkip={() => {
        if (offered.current) offered.current.skip = true;
      }}
    />
  ) : undefined;
  const playerSide = scan && choice?.step !== 'next' ? (
    <ScanSide figure={figure} progress={scan.progress} seconds={scan.seconds} session={session.current} top={choice ? <NextVideoButton onNext={passOver} /> : undefined}>
      {jobItem ? <SongSteps item={jobItem} song={song} now="scan" tight /> : null}
    </ScanSide>
  ) : choice && song && running && running.kind !== 'find' ? (
    <ChoicePanel song={song} choice={choice} before={viewed} clock={playerClock} onNext={passOver} onPass={(id) => tell(id, { solo: true, said: true })} onBack={(id) => tell(id, { verdict: '', reasons: [], note: '' })} onOtherKaraoke={otherKaraoke} offer={offerBox} />
  ) : testing ? (
    <aside className="flex min-w-0 flex-col gap-2 rounded-skin-md border border-line bg-surface p-3 text-sm" aria-label={tx('노래방 영상 검사', 'Karaoke video test')} data-testid="karaoke-test">
      <p className="font-bold break-words" translate="no">{running?.name}</p>
      <OtherKaraokeButton next onOther={testRefused} />
    </aside>
  ) : null;

  if (factory) {
    // No video is read now: the whole drawing. What this window does is known here at once.
    const drawn = running !== null && (running.kind === 'find' || parade);
    const board = sources && running ? { ...sources, running: [{ step: machine, name: running.name ?? song?.title ?? '' }] } : null;
    const beside = board && !drawn && opened !== machine ? opened : null;
    return (
      <div className={cn('flex flex-col gap-2', running && !drawn && 'fixed inset-0 z-40 overflow-y-auto bg-canvas p-3')} data-testid="dance-match" data-factory data-wide={scan !== null}>
        {board && (!drawn || opened) ? <FactoryStrip sources={board} opened={opened} onStop={() => stop()} /> : null}
        {runningLine}
        {board && drawn && opened ? <MachinePanel key={opened} step={opened} sources={board} /> : null}
        {board && drawn && !opened ? <Factory sources={board} onStop={() => stop()} /> : null}
        {!running && message ? (
          <Notice tone={message.tone} testId="match-message">
            {message.text}
          </Notice>
        ) : null}
        {!running && loadError ? <Notice tone="danger">{failure(tx, loadError)}</Notice> : null}
        {(!running || drawn) && !opened ? <RunResults /> : null}
        {board && drawn && !opened ? <Stores sources={board} /> : null}
        {/* Always at this place: the player lives in it. */}
        <div className={cn('grid items-start gap-3', scan ? 'lg:grid-cols-[minmax(0,1fr)_14rem]' : 'lg:grid-cols-[minmax(0,1fr)_18rem]', (!running || drawn) && 'hidden')}>
          <div ref={playerBox} className="aspect-video min-h-[200px] min-w-[200px] justify-self-end overflow-hidden rounded-skin-sm bg-black" style={{ width: SCAN_PLAYER_WIDTH, outline: `3px solid ${INK.success}`, outlineOffset: 1 }} data-testid="match-tool-player" />
          {/* Scrolled by itself: the player must not move. */}
          <div className="min-w-0 lg:max-h-[calc(100vh-9rem)] lg:overflow-y-auto">
            {/* Another machine is looked at beside the video: the work, and what it draws, goes on behind it. */}
            {beside ? <MachinePanel key={beside} step={beside} sources={board!} beside /> : null}
            <div className={beside ? 'hidden' : undefined}>{playerSide}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    // D-165: while scanning it fills the window, as in 댄스모션검수.
    <div className={cn('flex flex-col gap-3', scan && 'fixed inset-0 z-40 overflow-y-auto bg-canvas p-3')} data-testid="dance-match" data-wide={scan !== null}>
      <Dialog
        open={leaving !== null}
        onClose={() => setLeaving(null)}
        title={tx('손님 화면에서 빠집니다', 'Visitors will no longer have it')}
        closeLabel={tx('닫기', 'Close')}
        size="sm"
        testId="leave-visitors"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                leaving?.go();
                setLeaving(null);
              }}
              data-testid="leave-visitors-yes"
            >
              {tx('그래도 빼기', 'Take it out')}
            </Button>
            <Button variant="primary" onClick={() => setLeaving(null)} data-testid="leave-visitors-no">
              {tx('그대로 두기', 'Leave as it is')}
            </Button>
          </>
        }
      >
        <p>
          {tx(`스캔까지 끝난 안무입니다. 빼면 손님이 "${leaving?.title ?? ''}"에서 이 춤을 출 수 없습니다. 읽은 동작은 지우지 않습니다.`, `This dance is finished. Taken out, visitors cannot dance it to "${leaving?.title ?? ''}" any more. The moves read are kept.`)}
        </p>
      </Dialog>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-xl font-bold">{tx('안무영상검수', 'Dance video review')}</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label={tx('보기', 'View')}>
          {([
            ['work', tx('한 곡씩 작업', 'One song at a time')],
            ['find', stuck && stuck.songs.length > 0 ? tx(`찾아 줄 곡 ${stuck.songs.length}`, `To find ${stuck.songs.length}`) : tx('찾아 줄 곡', 'To find')],
            ['check', tx('영상 확인', 'Videos')],
          ] as const).map(([id, label]) => (
            <Button key={id} size="sm" variant={view === id ? 'primary' : 'secondary'} aria-pressed={view === id} disabled={running !== null} onClick={() => setView(id)} data-testid={`match-view-${id}`}>
              {label}
            </Button>
          ))}
        </div>
        <span className="flex-1" />
        {running ? (
          <Button variant="secondary" onClick={() => stop()} data-testid="match-stop">
            {tx('■ 멈추기', '■ Stop')}
          </Button>
        ) : (
          <>
            {scans && left > 0 && view === 'work' && !nextUp ? (
              <Button variant="primary" disabled={locked} onClick={() => void workOn(() => Promise.resolve(undefined))} data-testid="work-through" data-count={left}>
                {left > again ? tx(`막힌 곡 이어서 고치기 (${left - again}곡)`, `Go through all stuck songs (${left - again})`) : tx(`완성된 춤 다시 스캔 (${again}곡)`, `Scan finished dances again (${again})`)}
              </Button>
            ) : null}
            {start ? (
              <Button variant={left > 0 && view === 'work' && !nextUp ? 'secondary' : 'primary'} disabled={locked || !work} onClick={() => void start.go()} data-testid="work-start" data-song={start.song} data-count={left}>
                <span className="max-w-72 truncate">
                  {start.label}: <span translate="no">{start.name}</span>
                </span>
                {nextUp && view === 'work' && left > 1 ? <span className="shrink-0">{tx(`외 ${left - 1}곡`, `and ${left - 1} more`)}</span> : null}
              </Button>
            ) : null}
            {/* D-191: no dance song is ready, but the karaoke videos can be tested and what the server finds taken up. */}
            {scans && work && view === 'work' && left === 0 && !nextUp ? (
              <Button variant="primary" disabled={locked} onClick={() => void workOn(() => Promise.resolve(undefined))} data-testid="work-karaoke">
                {tx('작업 시작: 노래방 영상 검사', 'Start: test karaoke videos')}
              </Button>
            ) : null}
          </>
        )}
      </div>
      {/* Not beside a video that is read: nothing may move there. */}
      {!running || running.kind === 'find' ? <OldWindow /> : null}
      {runningLine}
      {scans && view === 'work' && !running ? (
        <p className="text-sm text-muted" data-testid="match-all-in-one">
          {tx('한 번 누르면 이 창에서 차례로 다 합니다: 안무 고르기, 시간 맞추기, 스캔, 완료. 할 댄스곡이 모두 끝나면 노래방에서 부를 노래의 영상이 재생되는지도 검사합니다.', 'One press does it all in this window, in turn: choosing, timing, scanning and finishing. Once no dance song is left, it tests that the karaoke videos people sing to play.')}
        </p>
      ) : null}
      {!scans && view === 'work' ? (
        <Notice quiet testId="match-no-scan">
          {tx('스캔은 노트북이나 PC에서 "작업 시작"을 눌러야 합니다. 휴대폰에서는 "찾아 줄 곡"에 링크를 넣거나 완성된 댄스곡을 검수할 수 있습니다.', 'Scans are started on a computer. On a phone, add links under "To find" or review the finished dance songs.')}
        </Notice>
      ) : null}
      {jobItem && !scan && view !== 'find' ? <SongSteps item={jobItem} song={song} now={job?.step ?? null} /> : null}
      {message && view !== 'find' ? (
        <Notice tone={message.tone} testId="match-message">
          {message.text}
        </Notice>
      ) : null}
      {/* D-190: under "영상 확인" the videos and what was checked come first; the results stay under the work. */}
      {!scan && (view === 'work' || (view === 'check' && running)) ? <RunResults /> : null}
      {loadError ? <Notice tone="danger">{failure(tx, loadError)}</Notice> : null}
      {awaited && !running && view !== 'find' ? (
        <Notice
          tone={awaited.verdict === 'use' ? 'success' : 'info'}
          testId="match-awaited"
          actionPlacement="end"
          title={awaited.verdict === 'use' ? tx('시간 맞추기 완료', 'Timing done') : tx('시간 맞추기: 노래와 춤이 맞는지 들어 봐 주세요', 'Timing: hear whether song and dance fit')}
          action={
            <Button variant={awaited.verdict === 'use' ? 'primary' : 'secondary'} disabled={locked} onClick={() => (window.location.hash = hashTo('dance', focus[1]!, awaited.danceVideoId))} data-testid="match-to-motion">
              {awaited.verdict === 'use' ? tx('다음: 댄스모션검수에서 완료하기', 'Next: finish in the motion review') : tx('댄스모션검수로 돌아가기', 'Back to the motion review')}
            </Button>
          }
        >
          {awaited.verdict === 'use' ? null : tx('"같이 재생"과 "둘 다 소리 듣기"를 누르고, 맞으면 "O 맞아요"를 누르세요.', 'Press "Play both" and "Hear both", then "O It fits" if they do.')}
        </Notice>
      ) : null}

      {done && !running && view !== 'find' ? (
        <AgainSongs
          data={done}
          disabled={locked}
          onAnswered={(now) => {
            setDone(now);
            void load().catch(() => undefined);
          }}
        />
      ) : null}
      {view === 'work' && parade && sources ? <Factory sources={sources} /> : null}
      {view === 'work' && !parade ? (
        <>
          <WorkPaste onAdded={setWork} disabled={locked} />
          {work ? (
            <WorkBoardView
              work={work}
              songs={all}
              locked={locked}
              waits={running?.waits === true}
              running={running !== null}
              initial={focus[0] === 'held' ? 'held' : null}
              onWork={scans ? (id) => void workOn(() => Promise.resolve(id)) : null}
              onOpen={(id) => {
                open(id);
                setView('check');
              }}
              onChange={changeWork}
              finished={done?.songs.length ?? null}
            />
          ) : loadError ? null : (
            <p className="text-muted">{tx('불러오는 중…', 'Loading…')}</p>
          )}
          <ScanHistory songs={all} stamp={running ? work : null} />
        </>
      ) : null}

      {view === 'find' && !scan ? (
        <StuckList
          data={stuck}
          locked={locked}
          onChanged={(now) => {
            setStuck(now);
            load();
          }}
          onOpen={(id) => {
            open(id);
            setView('check');
          }}
        />
      ) : null}

      {/* D-194: a ballad on this screen looks like a dance scan gone wrong: said plainly what it is. */}
      {testing ? (
        <Notice tone="info" title={tx('지금은 댄스 스캔이 아닙니다', 'This is not a dance scan')} testId="match-play-test">
          {tx('할 댄스곡이 없어서, 노래방에서 부를 노래의 영상이 재생되는지 확인하고 있습니다. 발라드도 나옵니다. 새 댄스곡이 준비되면 그 곡부터 합니다.', 'No dance song is left to work on, so the videos people sing to are being tested: ballads too. A new dance song goes first as soon as it is ready.')}
        </Notice>
      ) : null}
      <div className={cn('grid items-start gap-3', !scan && !testing && 'lg:grid-cols-[12rem_minmax(0,1fr)]', view !== 'check' && 'hidden')}>
        <section className={cn(box, 'flex flex-col gap-2', (scan || testing) && 'hidden')} aria-label={tx('노래', 'Songs')}>
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              findSongs();
            }}
          >
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tx('가수와 곡명', 'Singer and song')} aria-label={tx('가수와 곡명 또는 노래방 영상 링크', 'Singer and song, or a karaoke video link')} className={cn(input, 'w-full')} data-testid="match-song-query" />
            <Button type="submit" size="sm" variant="secondary" disabled={locked || !query.trim()} data-testid="match-song-add">
              {tx('이 노래 추가', 'Add this song')}
            </Button>
          </form>
          {matches ? (
            <ul className="flex flex-col gap-1 rounded-skin-sm border border-primary p-1 text-sm" data-testid="match-song-found">
              {matches.length === 0 ? <li className="p-2 text-muted">{tx('찾지 못했습니다. 노래방 영상 링크를 넣어도 됩니다.', 'Not found. A karaoke video link works too.')}</li> : null}
              {matches.flatMap((match) => {
                const video = match.videos[0];
                return video
                  ? [
                      <li key={video.videoId}>
                        <button type="button" className="gk-focusable min-h-11 w-full rounded-skin-sm px-2 py-1 text-start hover:bg-surface-alt" disabled={locked} onClick={() => void addSong(video.videoId)} data-testid="match-song-pick" data-video-id={video.videoId} translate="no">
                          {match.songTitle} <span className="text-muted">{match.artist}</span>
                        </button>
                      </li>,
                    ]
                  : [];
              })}
            </ul>
          ) : null}
          <p className="text-xs text-muted" data-testid="match-summary" data-songs={all.length} data-shown={shown.length}>
            {tx(`노래 ${all.length}곡 · 손님에게 보이는 영상 ${shown.length}개`, `${all.length} songs · ${shown.length} videos shown`)}
          </p>
          <ul className="flex max-h-[30rem] flex-col gap-1 overflow-y-auto">
            {listed.filter(inWork).map(songRow)}
          </ul>
          {older.length > 0 ? (
            <details data-testid="match-older" data-count={older.length} open={song !== null && older.includes(song) ? true : undefined}>
              <summary className="gk-focusable cursor-pointer text-sm text-muted">{tx(`작업 목록에 없는 예전 노래 ${older.length}곡`, `${older.length} earlier songs, not on the work list`)}</summary>
              <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto pt-1">{older.map(songRow)}</ul>
            </details>
          ) : null}
          {without.length > 0 ? (
            <details data-testid="match-without" data-count={without.length} open={song !== null && without.includes(song) ? true : undefined}>
              <summary className="gk-focusable cursor-pointer text-sm text-muted">{tx(`안무 영상을 못 찾은 노래 ${without.length}곡`, `${without.length} songs without a dance video`)}</summary>
              <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto pt-1">{without.map(songRow)}</ul>
            </details>
          ) : null}
          {silent.length > 0 ? (
            <details data-testid="match-silent-songs" data-count={silent.length} open={song !== null && silent.includes(song) ? true : undefined}>
              <summary className="gk-focusable cursor-pointer text-sm text-muted">{tx(`노래방 영상을 바꿀 노래 ${silent.length}곡`, `${silent.length} songs to get another karaoke video`)}</summary>
              <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto pt-1">{silent.map(songRow)}</ul>
            </details>
          ) : null}
          <Button size="sm" variant="ghost" disabled={locked || waiting.length === 0} onClick={() => void autoSongs(waiting)} data-testid="match-auto-time">
            {tx(`찾아 둔 ${waiting.length}곡 한꺼번에 맞추기`, `Time all ${waiting.length} found songs`)}
          </Button>
        </section>

        <section className="flex min-w-0 flex-col gap-3" aria-label={tx('안무 영상 확인', 'Check dance videos')} data-testid="match-main">
          {songs === null ? <p className="text-muted">{tx('불러오는 중…', 'Loading…')}</p> : null}
          {songs && !song && !loadError && !testing ? (
            <p className={cn(box, 'py-10 text-center text-muted')} data-testid="match-empty">
              {tx('아직 노래가 없습니다. "한 곡씩 작업"에서 링크나 곡명을 넣고 "작업 시작"을 누르세요.', 'No songs yet. Under "One song at a time" put in links or names and press "Start".')}
            </p>
          ) : null}
          {/* The steps of the song take this room while it is worked on: the whole player has to stay on screen. */}
          {song && !job && !testing ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label={tx('영상 종류', 'Kind of video')}>
              {([
                ['dance', tx('안무 영상', 'Dance videos')],
                ['mv', tx('뮤직비디오', 'Music videos')],
              ] as const).map(([id, label]) => (
                <Button key={id} size="sm" variant={kind === id ? 'primary' : 'secondary'} aria-pressed={kind === id} disabled={running !== null} onClick={() => open(song.songVideoId, null, id)} data-testid={`match-kind-${id}`}>
                  {label} {song.finds.filter((item) => item.kind === id && !isUnfit(item)).length}
                </Button>
              ))}
              {suggested.length > 0 ? (
                <Button size="sm" variant="secondary" className="ms-auto" disabled={locked} onClick={() => void sendAll()} data-testid="match-motion-all" data-count={suggested.length}>
                  {tx(`혼자 추는 영상 ${suggested.length}개 모두 댄스모션으로 보내기`, `Send all ${suggested.length} of one person to motion`)}
                </Button>
              ) : null}
            </div>
          ) : null}
          {song && !canGoOn(song) && !testing ? (
            <div className="flex flex-col gap-2 rounded-skin-md border border-warning p-3" data-testid="match-silent">
              <p className="text-sm font-bold">{song.karaoke?.state === 'refused' ? tx('노래방 영상이 아니라고 한 영상입니다. 같은 노래의 진짜 노래방 영상으로 바뀔 때까지 이 곡은 작업하지 않습니다.', 'This was said to be no karaoke video. The song is not worked on until it has a real one.') : song.karaoke?.state === 'unseen' ? tx('노래방 회사 채널의 영상이 아니어서 진짜 노래방 영상인지 확인되지 않았습니다. 확인된 영상으로 바뀔 때까지 이 곡은 작업하지 않습니다. 직접 보셨고 맞으면 이대로 쓸 수 있습니다.', 'It is not from a karaoke company, so nothing says that it is a real karaoke video. The song is not worked on until it has a sure one, or until you say that this one is right.') : song.playable ? tx('이 노래방 영상은 일반 반주가 아닙니다(멜로디 제거, 코러스, 키 변경). 일반 반주로 바뀔 때까지 이 곡은 작업하지 않습니다.', 'This karaoke video is not the ordinary backing track (no melody, chorus or another key). The song is not worked on until it has the ordinary one.') : tx('이 노래방 영상은 우리 앱에서 재생되지 않습니다(영상 주인이 막음). 재생되는 노래방 영상으로 바꿔 주세요.', 'This karaoke video does not play in our app (its owner does not allow it). Change it to one that plays.')}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" disabled={locked} onClick={() => void swap(song.songVideoId)} data-testid="match-swap">
                  {tx('재생되는 일반 반주 찾아 바꾸기', 'Find an ordinary one that plays')}
                </Button>
                {song.karaoke?.state === 'unseen' ? (
                  <Button variant="secondary" disabled={locked} onClick={() => void act(async () => setSongs((await adminApi<{ songs: FindSong[] }>(`/dance/finds/songs/${song.songVideoId}/karaoke-ok`, { method: 'POST' })).songs))} data-testid="match-karaoke-ok">
                    {tx('노래방 영상 맞음, 이대로 쓰기', 'It is one: keep it')}
                  </Button>
                ) : null}
                <input value={otherLink} onChange={(event) => setOtherLink(event.target.value)} placeholder={tx('또는 다른 노래방 영상 링크', 'or another karaoke video link')} aria-label={tx('다른 노래방 영상 링크', 'Another karaoke video link')} className={cn(input, 'min-w-60')} data-testid="match-swap-link" />
                <Button variant="secondary" disabled={locked || !otherLink.trim()} onClick={() => void swap(song.songVideoId, otherLink)} data-testid="match-swap-link-save">
                  {tx('이 영상으로 바꾸기', 'Use this one')}
                </Button>
              </div>
            </div>
          ) : null}
          {song && !job && !testing ? (
            <ul className="flex items-stretch gap-2 overflow-x-auto pb-1" aria-label={tx('이 노래의 영상', 'Videos of this song')} data-testid="match-videos">
              {finds.map(card)}
              {finds.length === 0 ? (
                <li className="p-2 text-sm text-muted" data-testid="match-none">
                  {kind === 'dance'
                    ? tx('길이가 맞는 영상이 아직 없습니다. 아래 칸에 링크를 붙여 넣을 수 있습니다.', 'No video of the right length yet. Paste links below.')
                    : song.mvLooked
                      ? tx('이 노래의 공식 뮤직비디오를 찾지 못했습니다. 아래 칸에 링크를 붙여 넣을 수 있습니다.', 'No official music video was found. Paste a link below.')
                      : tx('아직 찾지 않았습니다. 아래 "이 노래 다시 찾기"를 누르면 바로 찾습니다. 자동으로는 하루에 12곡씩 찾습니다.', 'Not looked for yet. Press "Look again for this song" below; by itself 12 songs a day are looked for.')}
                </li>
              ) : null}
            </ul>
          ) : null}

          {/* The program's own player: always in the page, seen only while it listens or looks. */}
          <div className={cn(scan ? 'grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_14rem]' : choice && 'grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]')}>
            <div ref={playerBox} className={cn('aspect-video min-h-[200px] overflow-hidden rounded-skin-sm bg-black', scan ? 'min-w-[200px] justify-self-end' : 'mx-auto w-full max-w-3xl', (!running || running.kind === 'find') && 'hidden')} style={scan ? { width: SCAN_PLAYER_WIDTH } : undefined} data-testid="match-tool-player" />
            {playerSide}
          </div>

          {song && find ? (
            <div className={cn('flex flex-col gap-2', running && running.kind !== 'find' && 'hidden')}>
              {find.kind === 'dance' ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="match-judged">
                  <VerdictBadge judged={judge(find)} />
                  <CoverText songSec={song.durationSec} danceSec={find.durationSec} offsetSec={find.offsetSec} timed={find.verdict === 'use' || find.sound === 'sure'} partial={find.partial} />
                  {find.checks && find.checks.pictures > 0 ? <ChecksLine checks={find.checks} /> : <span className="text-muted">{tx('아직 훑어보지 않아 인원과 각도를 모릅니다.', 'Not looked at yet: people and facing are not known.')}</span>}
                </div>
              ) : null}
              <PairPlayer songVideoId={song.songVideoId} danceVideoId={find.danceVideoId} offsetSec={find.offsetSec} sections={find.sections} quiet={running !== null} music={find.kind === 'mv'} songSec={song.durationSec} danceSec={find.durationSec}
                onSongRefused={(id, code) => void songRefused(id, code)}
                onDanceRefused={(id) => setRefusedDances((before) => (before.has(id) ? before : new Set([...before, id])))}
                refusedHelp={
                  find.verdict === 'drop' ? null : (
                    <>
                      <Button variant="primary" disabled={locked} onClick={() => void decide(find, { verdict: 'drop', reasons: ['unplayable'], note: '' }, instead?.danceVideoId ?? null)} data-testid="match-refused-next">
                        {instead ? tx('이 영상 빼고 다음 영상 보기', 'Leave it out, see the next one') : tx('이 영상 빼기', 'Leave it out')}
                      </Button>
                      {instead ? null : (
                        <Button variant="secondary" disabled={locked} onClick={() => void act(() => search(song.songVideoId))} data-testid="match-refused-search">
                          {tx('이 노래 다시 찾기', 'Look again for this song')}
                        </Button>
                      )}
                    </>
                  )
                }
              >
                <div className="flex min-w-64 flex-1 flex-wrap gap-2" role="group" aria-label={tx('이 영상을 어떻게 할까요?', 'What about this video?')}>
                  {/* Taken back by a person: not timed and shown by the program again (sound: guess). */}
                  <Button className="flex-1 whitespace-nowrap" variant={find.verdict === 'use' ? 'primary' : 'secondary'} aria-pressed={find.verdict === 'use'} disabled={locked || (broken && find.verdict !== 'use')} onClick={() => void decide(find, find.verdict === 'use' ? { verdict: '', sound: 'guess' } : { verdict: 'use' })} data-testid="match-use">
                    {find.verdict === 'use' ? tx('O 손님에게 보임', 'O Shown') : tx('O 맞아요', 'O It fits')}
                  </Button>
                  <Button className="flex-1 whitespace-nowrap" variant={find.verdict === 'drop' ? 'primary' : 'secondary'} aria-pressed={find.verdict === 'drop'} aria-expanded={dropping} disabled={locked} onClick={() => (find.verdict === 'drop' ? void decide(find, { verdict: '' }) : setDropping(!dropping))} data-testid="match-drop">
                    {find.verdict === 'drop' ? tx('X 제외 취소', 'X Undo') : tx('X 제외', 'X Leave out')}
                  </Button>
                  {find.kind === 'dance' ? (
                    <Button className="flex-1 whitespace-nowrap" variant={find.solo ? 'primary' : 'secondary'} aria-pressed={find.solo === true} disabled={locked || find.verdict === 'drop'} onClick={() => void decide(find, find.solo ? { solo: false } : { solo: true, said: true })} data-testid="match-motion">
                      {find.solo ? tx('댄스모션으로 보냄', 'Sent to motion') : tx('댄스모션으로 보내기', 'Send to motion')}
                    </Button>
                  ) : null}
                </div>
              </PairPlayer>
              {dropping ? (
                <div className={cn(box, 'flex flex-wrap items-center gap-2')} data-testid="match-reasons">
                  <span className="text-sm font-bold">{tx('이유를 누르면 제외됩니다', 'Press the reason to leave it out')}</span>
                  {FIND_REASONS.filter((reason) => reason !== 'other').map((reason) => (
                    <Button key={reason} size="sm" variant="secondary" disabled={locked} onClick={() => void decide(find, { verdict: 'drop', reasons: [reason], note: '' })} data-testid={`match-reason-${reason}`}>
                      {tx(...REASONS[reason])}
                    </Button>
                  ))}
                  <form
                    className="flex min-w-64 flex-1 gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (note.trim()) void decide(find, { verdict: 'drop', reasons: ['other'], note: note.trim() }).then(() => setNote(''));
                    }}
                  >
                    <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder={tx('기타: 이유를 직접 쓰세요', 'Other: write the reason')} aria-label={tx('제외 이유 직접 쓰기', 'Reason in your own words')} className={input} data-testid="match-reason-note" />
                    <Button type="submit" size="sm" variant="secondary" disabled={locked || !note.trim()} data-testid="match-reason-other">
                      {tx('이 이유로 제외', 'Leave out')}
                    </Button>
                  </form>
                </div>
              ) : null}
              <div className={cn(box, 'flex py-2 flex-wrap items-center gap-2')} role="group" aria-label={tx('영상 시작 시간', 'Start of the video')}>
                <span className="text-sm font-bold">{find.kind === 'mv' ? tx('뮤비가', 'It is') : tx('안무가', 'The dance is')}</span>
                {([
                  [1, tx('1초 늦어요', 'late by 1 s'), 'later-1'],
                  [0.1, tx('0.1초 늦어요', 'late by 0.1 s'), 'later'],
                  [-0.1, tx('0.1초 빨라요', 'early by 0.1 s'), 'earlier'],
                  [-1, tx('1초 빨라요', 'early by 1 s'), 'earlier-1'],
                ] as const).map(([by, label, id]) => (
                  <Button key={id} size="sm" variant="secondary" disabled={running !== null} onClick={() => shift(find, by)} data-testid={`match-${id}`}>
                    {label}
                  </Button>
                ))}
                <span className="text-sm tabular-nums text-muted" data-testid="match-offset" data-offset={find.offsetSec}>
                  {find.verdict !== 'use' && find.sound !== 'sure'
                    ? tx(`아직 확정 전 (${find.offsetSec > 0 ? '+' : ''}${find.offsetSec}초)`, `not settled yet (${find.offsetSec > 0 ? '+' : ''}${find.offsetSec} s)`)
                    : tx(`맞춘 값 ${find.offsetSec > 0 ? '+' : ''}${find.offsetSec}초`, `set to ${find.offsetSec > 0 ? '+' : ''}${find.offsetSec} s`)}
                </span>
                <Button size="sm" variant="ghost" disabled={locked} onClick={() => void autoTime({ song, find })} data-testid="match-time-one">
                  {tx('소리로 맞추기', 'Time from the sound')}
                </Button>
                {find.kind === 'mv' ? (
                  <Button size="sm" variant="ghost" disabled={locked} onClick={() => void autoParts({ song, find })} data-testid="match-parts">
                    {tx(`구간마다 맞추기 (약 ${sectionMinutes({ song, find })}분)`, `Match part by part (about ${sectionMinutes({ song, find })} min)`)}
                  </Button>
                ) : null}
                {find.sections.length > 0 ? (
                  <span className="text-sm text-success" data-testid="match-sections" data-count={find.sections.length}>
                    {tx(`${find.sections.length}개 구간으로 나눠 맞춤`, `matched in ${find.sections.length} parts`)}
                  </span>
                ) : null}
              </div>
              <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
                <span data-testid="match-length">{tx(`길이: 노래방 ${minutes(song.durationSec)} · 이 영상 ${minutes(find.durationSec)}`, `Length: karaoke ${minutes(song.durationSec)} · this video ${minutes(find.durationSec)}`)}</span>
                {isUnfit(find) ? <b className="text-warning">{tx(...whyApart(find))}</b> : null}
                {find.reasons.length > 0 ? <span>{find.reasons.map((reason) => (reason === 'other' && find.note ? find.note : tx(...REASONS[reason]))).join(', ')}</span> : null}
                <a href={youtubeUrl(find.danceVideoId)} target="_blank" rel="noopener noreferrer" className="gk-focusable underline">
                  {tx('유튜브에서 보기', 'Open on YouTube')}
                </a>
              </p>

              {find.kind === 'dance' ? (
              <section className={cn(box, 'flex flex-col gap-2')} data-testid="match-solo" data-advice={advice ?? ''}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold">{tx('혼자 추는 영상인가요?', 'One person dancing?')}</h3>
                  {find.group ? <Badge tone="warning">{tx('제목에 여러 명', 'Group by title')}</Badge> : null}
                  {advice ? <Badge tone={ADVICE[advice].tone}>{tx(ADVICE[advice].ko, ADVICE[advice].en)}</Badge> : null}
                  <span className="flex-1" />
                  <Button size="sm" variant="ghost" disabled={locked} onClick={() => void autoLook({ song, find })} data-testid="match-look">
                    {find.look === null ? tx('이 영상 훑어보기', 'Look at this one') : tx('이 영상 다시 보기', 'Look again')}
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  {tx('한 명만 추는 영상은 자동으로 댄스모션검수에 보냅니다. 잘못 보냈으면 위의 "댄스모션으로 보냄"을 다시 눌러 취소하고, 빠진 것은 눌러서 보내 주세요. 여러 명이 추는 영상은 보내지 않아도 손님에게 보이고, 동작을 읽으려면 보낸 뒤 "사람 골라 스캔"을 누르면 됩니다.', 'Dances of one person are sent to the motion review by themselves. Press "Sent to motion" again to take one back, or send one that was missed. Groups are shown to visitors all the same; to read one, send it on and press "Pick a person and scan".')}
                </p>
                {find.look ? <p className="text-sm">{tx(...LOOKS[find.look])}</p> : null}
                {find.checks ? <ChecksTable checks={find.checks} live testId="match-checks" /> : null}
              </section>
              ) : null}
            </div>
          ) : null}

          {song && !job && !testing ? (
            <div className={cn(box, 'flex flex-col gap-2')}>
              <div className="flex flex-wrap items-center gap-2">
                <input value={links} onChange={(event) => setLinks(event.target.value)} placeholder={kind === 'mv' ? tx('이 노래의 뮤직비디오 링크 붙여넣기', 'Paste a music video link of this song') : tx('이 노래의 안무 영상 링크 붙여넣기 (여러 개 가능)', 'Paste dance video links of this song (several is fine)')} aria-label={tx('영상 링크', 'Video links')} className={input} data-testid="match-links" />
                <Button variant="secondary" disabled={locked || !links.trim()} onClick={() => void paste(song.songVideoId)} data-testid="match-links-add">
                  {tx('넣기', 'Add')}
                </Button>
                <Button variant="secondary" disabled={locked} onClick={() => void act(() => search(song.songVideoId))} data-testid="match-search">
                  {tx('이 노래 다시 찾기', 'Look again for this song')}
                </Button>
                {work && !work.items.some((item) => item.songVideoId === song.songVideoId) ? (
                  <Button variant="secondary" disabled={locked} onClick={() => void act(async () => setWork((await adminApi<{ work: WorkBoard }>('/dance/work', { method: 'POST', body: { text: song.songVideoId, song: true } })).work))} data-testid="match-to-work">
                    {tx('이 곡 1순위로 작업', 'Work on this song first')}
                  </Button>
                ) : null}
                <ConfirmButton
                  key={song.songVideoId}
                  label={tx('노래 숨기기', 'Hide this song')}
                  confirmLabel={tx('정말 숨기기', 'Really hide')}
                  onConfirm={() =>
                    void act(async () => {
                      setSongs((await adminApi<{ songs: FindSong[] }>(`/dance/finds/songs/${song.songVideoId}`, { method: 'DELETE' })).songs);
                      setSongId(null);
                      setVideoId(null);
                    })
                  }
                  disabled={locked}
                  testId="match-song-remove"
                />
              </div>
              {unfit.length > 0 ? (
                <details data-testid="match-unfit" data-count={unfit.length}>
                  <summary className="gk-focusable cursor-pointer text-sm text-muted">{tx(`자동으로 뺀 영상 ${unfit.length}개 (같은 영상·쇼츠·1절·앵글·다른 버전·길이 안 맞음·사람 없음)`, `${unfit.length} set apart (same video, shorts, first verse, angles, length, nobody in it)`)}</summary>
                  <ul className="flex gap-2 overflow-x-auto pt-2">{unfit.map(card)}</ul>
                </details>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
      {/* D-154: kept out of the menu (D-142). */}
      <a href="#/dance-inbox" className="gk-focusable inline-flex min-h-11 items-center self-start text-sm text-muted underline" data-testid="dance-inbox-link">
        {tx('채널·링크로 모은 영상 보기', 'Videos collected from channels and links')}
      </a>
    </div>
  );
}
