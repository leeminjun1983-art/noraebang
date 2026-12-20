'use client';

import { useEffect, useRef, useState } from 'react';
import { CutDetector, DanceRecorder, DIFFICULTIES, LEARNED_FPS, LEARNED_LIMITS, LEARNED_QUALITY_LIMITS, cleanLearned, decodeLearned, encodeLearned, learnedCoverage, learnedPose, learnedQualityOk, solvePose, type Difficulty, type Joint, type LearnedDance, type LearnedQuality, type Pose } from '@gk/dance-coach';
import { isAppError, parseYouTubeVideoId } from '@gk/shared-types';
import { createPlayerController, type PlayerController } from '@gk/youtube-player';
import { Badge, Button, Notice, Panel } from '@gk/ui';
import { ConfirmButton, TextInput } from '@/components/fields';
import { API_BASE, adminApi } from '@/lib/api';
import { cameraRank } from '@gk/search';
import { cropTo, loadMultiPoseEngine, shareThisTab, type MultiPoseEngine } from '@/lib/learn-capture';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { useSetting } from '@/lib/useSetting';

/** Same shape as the server's learned summary (apps/server/src/services/dance.ts). */
/** D-105 — why the visitors' list shows a learned song's ordinary backing track or not. */
interface ListingCheck {
  songVideoId: string;
  version: string | null;
  standardVideoId: string | null;
  reason: string;
}
const LISTING_REASONS: Record<string, [string, string]> = {
  standard_shown: ['일반 반주가 목록에 나옴', 'Ordinary track listed'],
  not_in_catalogue: ['이 노래방 영상이 검수 목록에 없음 (목록에 안 나옴)', 'Not in the review catalogue (not listed)'],
  no_standard: ['검수 목록에 일반 반주가 없음', 'No ordinary track in the review catalogue'],
  standard_other_song: ['일반 반주가 다른 곡으로 묶여 있음', 'Ordinary track grouped as another song'],
  standard_gone: ['일반 반주가 삭제됨으로 기록됨', 'Ordinary track recorded as removed'],
  standard_not_embeddable: ['일반 반주가 퍼가기 금지로 기록됨', 'Ordinary track recorded as not embeddable'],
  standard_live: ['일반 반주가 라이브 영상으로 기록됨', 'Ordinary track recorded as live'],
  standard_blocked: ['일반 반주가 댄스 코치에서 꺼져 있음', 'Ordinary track switched off for Dance Coach'],
};
const VERSION_NAMES: Record<string, [string, string]> = {
  standard: ['일반 반주', 'ordinary'],
  no_melody: ['멜로디제거', 'melody removed'],
  male_key: ['남자키', 'male key'],
  female_key: ['여자키', 'female key'],
  chorus: ['코러스', 'chorus'],
};

interface LearnedSummary {
  /** The dance video it was learned from (D-101: every noraebang video that finds it uses it). */
  danceVideoId: string;
  title: string;
  seconds: number;
  coverage: number;
  learnedAt: string;
  /** D-105: how steady the learning was (null: learned before it was measured). */
  quality: LearnedQuality | null;
}

/** D-110 — a noraebang song the dance video's title names (GET /api/admin/dance/song-match). */
interface SongMatch {
  songTitle: string;
  artist: string;
  score: number;
  artistFound: boolean;
  videos: Array<{ videoId: string; title: string; channelTitle: string }>;
}

interface Candidate {
  videoId: string;
  title: string;
  channelTitle: string;
}

type Phase = 'idle' | 'learning' | 'learned' | 'saved';

/** Same shapes as the server's (apps/server/src/services/dance.ts, D-102). */
interface LearnQueueItem {
  songVideoId: string;
  danceVideoId: string;
  title: string;
  plays: number;
  priority: boolean;
  /** D-107: every dance video of the song not tried yet, this one first. */
  candidates?: Array<{ videoId: string; title: string; solo: boolean }>;
}
interface LearnQueue {
  items: LearnQueueItem[];
  notLookedUp: string[];
}
type AttemptReason = 'low_coverage' | 'unsteady' | 'camera_cuts' | 'no_dancer' | 'unplayable' | 'too_long' | 'operator';
interface LearnAttempt {
  danceVideoId: string;
  songVideoId: string;
  title: string;
  status: 'review' | 'skipped';
  reason: AttemptReason;
  coverage: number;
  triedAt: string;
}

/** How one dance video went. */
type LearnOutcome = { kind: 'done'; dance: LearnedDance | null } | { kind: 'unplayable' } | { kind: 'too_long' } | { kind: 'stopped' };

/** Automatic learning keeps what saw the dancer at least this much of the time; the rest waits for the operator. */
export const AUTO_KEEP_COVERAGE = 0.8;
/** Speeds the official player offers that learning may use, fastest first. */
const LEARN_RATES = [1, 0.75, 0.5, 0.25] as const;

/**
 * The fastest speed at which every tenth of a second of the video can still be read, given how
 * long one reading takes (with a tenth to spare).
 */
export function learnRate(readMs: number): number {
  const allowed = 1000 / LEARNED_FPS / (readMs * 1.1);
  return LEARN_RATES.find((rate) => rate <= allowed) ?? LEARN_RATES[LEARN_RATES.length - 1]!;
}

/** A dance video that does not start playing within this time is passed over. */
const START_TIMEOUT_MS = 20_000;
/** D-107: where and how long each dance video is looked at to count its dancers. */
const COUNT_FROM_SEC = 20;
const COUNT_SAMPLES = 10;
const MAX_COUNTED = 4;

/** People seen clearly enough to count (the estimator also returns faint guesses). */
/**
 * D-107, D-109: which dance video to learn. A camera that cuts between angles (a music video, a
 * stage) only when nothing else plays; then the fewest dancers; then a fixed camera (a practice
 * video); then one person dancing.
 */
function better(a: { title: string; solo: boolean }, aCount: number, b: { title: string; solo: boolean }, bCount: number): boolean {
  const moving = (option: { title: string }) => cameraRank(option.title) === 2;
  if (moving(a) !== moving(b)) return !moving(a);
  if (aCount !== bCount) return aCount < bCount;
  const rank = cameraRank(a.title) - cameraRank(b.title);
  if (rank !== 0) return rank < 0;
  return a.solo && !b.solo;
}

/** D-109: the size of the copy of each picture compared for camera cuts. */
const CUT_PICTURE = { width: 64, height: 36 } as const;
let cutCanvas: HTMLCanvasElement | null = null;

/** A small copy of a picture (RGBA), or null where the browser does not give one. */
function smallPicture(source: HTMLCanvasElement): Uint8ClampedArray | null {
  cutCanvas ??= document.createElement('canvas');
  cutCanvas.width = CUT_PICTURE.width;
  cutCanvas.height = CUT_PICTURE.height;
  const context = cutCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, CUT_PICTURE.width, CUT_PICTURE.height);
  try {
    return context.getImageData(0, 0, CUT_PICTURE.width, CUT_PICTURE.height).data;
  } catch {
    return null;
  }
}

const clearPeople = (people: ReadonlyArray<ReadonlyArray<{ visibility: number }>>): number =>
  people.filter((points) => {
    const body = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((index) => points[index]?.visibility ?? 0);
    return body.reduce((sum, value) => sum + value, 0) / body.length >= 0.5;
  }).length;

/** Lines of the stick figure drawn from the coach's own body (what the coach would dance). */
const BONES: ReadonlyArray<readonly [Joint, Joint]> = [
  ['pelvis', 'chest'], ['chest', 'neck'], ['neck', 'head'],
  ['shoulderL', 'shoulderR'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
  ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['hipR', 'kneeR'], ['kneeR', 'ankleR'],
];

function drawPose(canvas: HTMLCanvasElement | null, pose: Pose | null): void {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  const style = getComputedStyle(canvas);
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!pose) return;
  const joints = solvePose(pose).joints;
  const scale = canvas.height * 0.85;
  // Seen from the front: the coach's left is on the viewer's right.
  const at = (joint: Joint): [number, number] => [canvas.width / 2 + joints[joint][0] * scale, canvas.height * 0.95 - joints[joint][1] * scale];
  context.strokeStyle = style.color;
  context.lineWidth = 4;
  context.lineCap = 'round';
  for (const [a, b] of BONES) {
    const [x1, y1] = at(a);
    const [x2, y2] = at(b);
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  }
  const [hx, hy] = at('head');
  context.beginPath();
  context.arc(hx, hy, scale * 0.05, 0, Math.PI * 2);
  context.stroke();
}

/**
 * D-100 (trial) — the coach learns a song's choreography from its dance video on this screen:
 * the video plays in the official player, this tab is shared with the operator's permission and
 * the dancer in the centre of the formation is followed. The result is stored for the noraebang
 * video, so every visitor's coach can dance it later.
 */
export function DanceLearn() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [songInput, setSongInput] = useState('');
  const [danceInput, setDanceInput] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [songMatch, setSongMatch] = useState<{ danceVideoId: string; state: 'loading' | 'done' | 'failed'; title: string; songs: SongMatch[] } | null>(null);
  const [chosenSong, setChosenSong] = useState<SongMatch | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning' | 'danger' | 'success'; text: string } | null>(null);
  const [shared, setShared] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState({ seconds: 0, frames: 0, people: 0, rate: 1, hidden: false });
  const [result, setResult] = useState<LearnedDance | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('hard');
  const [list, setList] = useState<LearnedSummary[] | null>(null);
  const [listing, setListing] = useState<Record<string, ListingCheck[]> | null>(null);
  const [links, setLinks] = useState<Record<string, Array<{ songVideoId: string; auto: boolean; title: string; offsetSec?: number }>>>({});
  const [queue, setQueue] = useState<LearnQueue | null>(null);
  const [attempts, setAttempts] = useState<LearnAttempt[] | null>(null);
  const [auto, setAuto] = useState({ running: false, kept: 0, review: 0, current: '', note: '', dancers: null as number | null });
  const autoOn = useRef(false);
  const artists = useSetting('dance.learn');
  const [artistText, setArtistText] = useState<string | null>(null);
  const artistDraft = artistText ?? (artists.meta?.value.priorityArtists ?? []).join(', ');
  // Names written in more than one script, one group a line ("빅뱅 = BIGBANG"): a dance video titled in Latin letters finds a Hangul noraebang song.
  const [aliasText, setAliasText] = useState<string | null>(null);
  const aliasDraft = aliasText ?? (artists.meta?.value.nameAliases ?? []).join('\n');
  const finish = useRef<((keep: boolean) => void) | null>(null);

  const playerBox = useRef<HTMLDivElement | null>(null);
  const preview = useRef<HTMLCanvasElement | null>(null);
  const player = useRef<PlayerController | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const crop = useRef<HTMLCanvasElement | null>(null);
  const engine = useRef<MultiPoseEngine | null>(null);
  const recorder = useRef<DanceRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const difficultyRef = useRef(difficulty);
  difficultyRef.current = difficulty;

  const songVideoId = parseYouTubeVideoId(songInput.trim());
  const danceId = parseYouTubeVideoId(danceInput.trim());

  const reloadList = async () => {
    try {
      setList((await adminApi<{ learned: LearnedSummary[] }>('/dance/learned')).learned);
    } catch {
      setList([]);
    }
    try {
      setListing((await adminApi<{ listing: Record<string, ListingCheck[]> }>('/dance/learned-listing')).listing);
    } catch {
      setListing(null);
    }
    try {
      setLinks((await adminApi<{ links: Record<string, Array<{ songVideoId: string; auto: boolean; title: string }>> }>('/dance/learned-links')).links);
    } catch {
      setLinks({});
    }
  };

  useEffect(() => {
    void reloadList();
    void reloadAuto();
    return () => {
      autoOn.current = false;
      if (timer.current) clearInterval(timer.current);
      stream.current?.getTracks().forEach((track) => track.stop());
      engine.current?.close();
      player.current?.destroy();
    };
  }, []);

  const ensurePlayer = (): PlayerController | null => {
    if (player.current) return player.current;
    if (!playerBox.current) return null;
    player.current = createPlayerController({ container: playerBox.current, locale: lang, muted: true, autoplay: true });
    return player.current;
  };

  // D-110: the dance video names its song: its title is read and matched with the noraebang catalogue.
  useEffect(() => {
    setChosenSong(null);
    if (!danceId) {
      setSongMatch(null);
      return;
    }
    let live = true;
    setSongMatch({ danceVideoId: danceId, state: 'loading', title: '', songs: [] });
    adminApi<{ title: string; songs: SongMatch[] }>(`/dance/song-match?danceVideoId=${encodeURIComponent(danceId)}`)
      .then((answer) => {
        if (live) setSongMatch({ danceVideoId: danceId, state: 'done', title: answer.title, songs: answer.songs });
      })
      .catch(() => {
        if (live) setSongMatch({ danceVideoId: danceId, state: 'failed', title: '', songs: [] });
      });
    return () => {
      live = false;
    };
  }, [danceId]);

  const chooseSong = (song: SongMatch) => {
    setChosenSong(song);
    if (song.videos[0]) setSongInput(song.videos[0].videoId);
  };

  const findDanceVideo = async () => {
    if (!songVideoId) return;
    setMessage(null);
    try {
      const response = await fetch(`${API_BASE}/api/dance/video?videoId=${encodeURIComponent(songVideoId)}`, { credentials: API_BASE ? 'include' : 'same-origin', cache: 'no-store' });
      const answer = (await response.json()) as { candidates?: Candidate[]; reason?: string | null };
      const found = answer.candidates ?? [];
      setCandidates(found);
      // A dance video the operator entered is kept: what was found is offered in the list below it.
      if (found[0] && !danceId) setDanceInput(found[0].videoId);
      else if (found[0]) setMessage({ tone: 'info', text: tx('넣어 둔 안무 영상은 그대로 두었습니다. 찾은 영상으로 바꾸려면 아래 목록에서 고르세요.', 'The dance video you entered is kept. Pick one from the list below to use a found one instead.') });
      else setMessage({ tone: 'warning', text: tx('이 노래의 안무 영상을 찾지 못했습니다. 안무 영상 ID를 직접 넣을 수 있습니다.', 'No dance video was found for this song. You can enter a dance video id yourself.') });
    } catch {
      setMessage({ tone: 'danger', text: tx('안무 영상 찾기에 실패했습니다.', 'Looking for the dance video failed.') });
    }
  };

  const share = async () => {
    setMessage(null);
    try {
      const media = await shareThisTab();
      stream.current = media;
      const element = document.createElement('video');
      element.muted = true;
      element.playsInline = true;
      element.srcObject = media;
      await element.play();
      video.current = element;
      crop.current = document.createElement('canvas');
      media.getVideoTracks()[0]?.addEventListener('ended', () => {
        setShared(false);
        video.current = null;
        autoOn.current = false;
        finish.current?.(false);
      });
      setShared(true);
    } catch {
      setMessage({ tone: 'warning', text: tx('화면 공유가 허락되지 않았습니다. 공유 창에서 "이 탭"을 골라 주세요.', 'Screen sharing was not allowed. Pick "this tab" in the sharing window.') });
    }
  };

  /**
   * Plays one dance video from the start and reads the centre dancer until it ends (or the
   * operator stops). Shared by learning one song and the automatic learning.
   */
  const learnVideo = (danceVideoId: string): Promise<LearnOutcome> =>
    new Promise((resolve) => {
      const controller = ensurePlayer();
      if (!controller) {
        resolve({ kind: 'unplayable' });
        return;
      }
      // The shared picture is the visible part of this tab: the player has to be in it.
      playerBox.current?.scrollIntoView({ block: 'center' });
      controller.load(danceVideoId, { startSeconds: 0 });
      const rec = new DanceRecorder();
      recorder.current = rec;
      // D-109: camera cuts, told from a small copy of each picture read.
      const cuts = new CutDetector(CUT_PICTURE.width);
      setProgress({ seconds: 0, frames: 0, people: 0, rate: 1, hidden: false });
      const startedAt = Date.now();
      let played = false;
      let lastSlot = -1;
      // The exact model can take longer than a tenth of a second per picture on a slow computer:
      // then the video plays slower (the official player's own speed setting), so no move is
      // missed. Only one picture per tenth of a second of the video is read.
      let rate = 1;
      let spent = 0;
      let measured = 0;
      const end = (outcome: LearnOutcome) => {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        finish.current = null;
        recorder.current = null;
        controller.pause();
        controller.setPlaybackRate(1);
        resolve(outcome);
      };
      finish.current = (keep) => end(keep ? { kind: 'done', dance: rec.finish(danceVideoId) } : { kind: 'stopped' });
      timer.current = setInterval(() => {
        const state = controller.getState();
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'ended' && played) {
          end({ kind: 'done', dance: rec.finish(danceVideoId) });
          return;
        }
        if (state.status === 'error' || (!played && Date.now() - startedAt > START_TIMEOUT_MS)) {
          end({ kind: 'unplayable' });
          return;
        }
        if (state.status !== 'playing' || !video.current || !crop.current || !playerBox.current || !engine.current) return;
        played = true;
        const time = controller.getCurrentTime();
        if (time > LEARNED_LIMITS.maxSeconds) {
          end({ kind: 'too_long' });
          return;
        }
        const slot = Math.round(time * LEARNED_FPS);
        if (slot === lastSlot) return;
        lastSlot = slot;
        if (!cropTo(video.current, playerBox.current, crop.current)) {
          playerBox.current.scrollIntoView({ block: 'center' });
          setProgress((current) => ({ ...current, hidden: true }));
          // Unseen for a while: the next picture is not compared with an old one.
          cuts.reset();
          return;
        }
        const began = performance.now();
        const people = engine.current.detect(crop.current, began);
        const small = smallPicture(crop.current);
        const cut = small ? cuts.feed(small, time) : false;
        const pose = rec.add(time, people, crop.current.width / crop.current.height, cut);
        drawPose(preview.current, pose);
        spent += performance.now() - began;
        measured += 1;
        if (measured === 10) {
          const next = learnRate(spent / measured);
          if (next !== rate) {
            rate = next;
            controller.setPlaybackRate(rate);
          }
          spent = 0;
          measured = 0;
        }
        setProgress({ seconds: Math.floor(time), frames: rec.frameCount, people: people.length, rate, hidden: false });
      }, 100);
    });

  /**
   * D-107: plays a dance video for a moment and counts the dancers in it (the middle count of a
   * few pictures), or null when it does not play. The automatic learning learns the one with
   * the fewest: one dancer is learned more surely than a group.
   */
  const countDancers = (danceVideoId: string): Promise<number | null | 'stopped'> =>
    new Promise((resolve) => {
      const controller = ensurePlayer();
      if (!controller) {
        resolve(null);
        return;
      }
      playerBox.current?.scrollIntoView({ block: 'center' });
      controller.load(danceVideoId, { startSeconds: COUNT_FROM_SEC });
      const counts: number[] = [];
      const startedAt = Date.now();
      let played = false;
      let lastTime = -1;
      // A video shorter than the place counted from: counted from its start instead.
      let fromStart = false;
      const end = (answer: number | null | 'stopped') => {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        finish.current = null;
        controller.pause();
        resolve(answer);
      };
      finish.current = () => end('stopped');
      timer.current = setInterval(() => {
        const state = controller.getState();
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'error' || (!played && Date.now() - startedAt > START_TIMEOUT_MS)) {
          end(null);
          return;
        }
        if (state.status === 'ended' && counts.length === 0 && !fromStart) {
          fromStart = true;
          lastTime = -1;
          controller.load(danceVideoId, { startSeconds: 0 });
          return;
        }
        if (state.status === 'ended' && played) {
          end(counts.length ? [...counts].sort((a, b) => a - b)[counts.length >> 1]! : null);
          return;
        }
        if (state.status !== 'playing' || !video.current || !crop.current || !playerBox.current || !engine.current) return;
        played = true;
        const time = controller.getCurrentTime();
        if (time - lastTime < 0.3) return;
        lastTime = time;
        if (!cropTo(video.current, playerBox.current, crop.current)) {
          playerBox.current.scrollIntoView({ block: 'center' });
          return;
        }
        counts.push(clearPeople(engine.current.detect(crop.current, performance.now())));
        if (counts.length >= COUNT_SAMPLES) end([...counts].sort((a, b) => a - b)[counts.length >> 1]!);
      }, 100);
    });

  const loadEngine = async (): Promise<boolean> => {
    try {
      engine.current ??= await loadMultiPoseEngine();
      return true;
    } catch {
      setMessage({ tone: 'danger', text: tx('동작 분석 프로그램을 불러오지 못했습니다.', 'The motion analysis could not be loaded.') });
      return false;
    }
  };

  const startLearning = async () => {
    if (!danceId || !video.current) return;
    setMessage(null);
    setResult(null);
    if (!(await loadEngine())) return;
    setPhase('learning');
    const outcome = await learnVideo(danceId);
    if (outcome.kind === 'done' && outcome.dance) {
      setResult(outcome.dance);
      setPhase('learned');
      return;
    }
    setPhase('idle');
    if (outcome.kind === 'done') setMessage({ tone: 'warning', text: tx('댄서를 한 번도 찾지 못했습니다. 플레이어가 화면에 다 보이는지 확인해 주세요.', 'No dancer was found. Check that the whole player is on screen.') });
    if (outcome.kind === 'unplayable') setMessage({ tone: 'warning', text: tx('이 안무 영상이 재생되지 않았습니다.', 'This dance video did not play.') });
    if (outcome.kind === 'too_long') setMessage({ tone: 'warning', text: tx('15분보다 긴 영상은 익히지 않습니다.', 'Videos longer than 15 minutes are not learned.') });
  };

  // ---- Automatic learning (D-102) ----------------------------------------------------------

  const reloadAuto = async () => {
    try {
      const [nextUp, tried] = await Promise.all([adminApi<LearnQueue>('/dance/learn-queue?limit=10'), adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts')]);
      setQueue(nextUp);
      setAttempts(tried.attempts);
    } catch {
      setQueue({ items: [], notLookedUp: [] });
      setAttempts([]);
    }
  };

  /** The next song to learn; looks up dance videos of sung songs when none is ready (search quota, at most 20 a day). */
  const nextToLearn = async (): Promise<LearnQueueItem | 'busy' | null> => {
    for (let round = 0; round < 20; round += 1) {
      const nextUp = await adminApi<LearnQueue>('/dance/learn-queue?limit=1');
      if (nextUp.items[0]) return nextUp.items[0];
      if (nextUp.notLookedUp.length === 0) return null;
      const looked = await adminApi<{ looked: number; found: number; busy: boolean; left: number }>('/dance/learn-queue/lookup', { method: 'POST', body: { count: 5 } });
      if (looked.busy) return 'busy';
      if (looked.looked === 0) return null;
    }
    return null;
  };

  const runAuto = async () => {
    setMessage(null);
    if (!video.current) await share();
    if (!video.current || !(await loadEngine())) return;
    autoOn.current = true;
    setAuto({ running: true, kept: 0, review: 0, current: '', note: '', dancers: null });
    let kept = 0;
    let review = 0;
    let note = '';
    while (autoOn.current) {
      let item: LearnQueueItem | 'busy' | null;
      try {
        item = await nextToLearn();
      } catch {
        note = tx('목록을 받지 못했습니다. 잠시 뒤 다시 시작해 주세요.', 'The list could not be loaded. Start again in a while.');
        break;
      }
      if (item === 'busy') {
        note = tx('오늘 안무 영상 찾기 한도를 다 썼습니다. 내일 다시 시작하면 이어서 합니다.', "Today's dance video searches are used up. Start again tomorrow to carry on.");
        break;
      }
      if (!item) {
        note = tx('지금 익힐 곡이 더 없습니다.', 'Nothing more to learn for now.');
        break;
      }
      let current = item;
      // D-107: the dance video with the fewest dancers is learned (one person first).
      const options = (item.candidates ?? []).slice(0, MAX_COUNTED);
      let dancers: number | null = null;
      if (options.length > 1) {
        let best: { option: (typeof options)[number]; count: number } | null = null;
        let stopped = false;
        for (const option of options) {
          setAuto({ running: true, kept, review, current: tx(`사람 수 세는 중: ${option.title || option.videoId}`, `Counting dancers: ${option.title || option.videoId}`), note: '', dancers: null });
          const count = await countDancers(option.videoId);
          if (count === 'stopped' || !autoOn.current) {
            stopped = true;
            break;
          }
          if (count === null) {
            try {
              await adminApi(`/dance/learn-attempts/${option.videoId}`, { method: 'PUT', body: { songVideoId: item.songVideoId, title: option.title, status: 'review', reason: 'unplayable', coverage: 0 } });
              review += 1;
            } catch {
              // Tried again next time.
            }
            continue;
          }
          // Nobody seen at that moment counts as many (a title card or an intro), not as one.
          const effective = count === 0 ? 99 : count;
          if (!best || better(option, effective, best.option, best.count)) best = { option, count: effective };
        }
        if (stopped) break;
        if (!best) {
          setAuto({ running: true, kept, review, current: '', note: '', dancers: null });
          await reloadAuto();
          continue;
        }
        current = { ...item, danceVideoId: best.option.videoId, title: best.option.title };
        dancers = best.count === 99 ? null : best.count;
      }
      setSongInput(current.songVideoId);
      setDanceInput(current.danceVideoId);
      setCandidates([]);
      setResult(null);
      setPhase('learning');
      setAuto({ running: true, kept, review, current: current.title || current.danceVideoId, note: '', dancers });
      const outcome = await learnVideo(current.danceVideoId);
      setPhase('idle');
      if (outcome.kind === 'stopped' || !autoOn.current) break;
      try {
        const coverage = outcome.kind === 'done' && outcome.dance ? learnedCoverage(outcome.dance) : 0;
        // D-105: kept only when the dancer was seen enough and the motion was steady.
        if (outcome.kind === 'done' && outcome.dance && coverage >= AUTO_KEEP_COVERAGE && learnedQualityOk(outcome.dance.quality)) {
          await adminApi(`/dance/learned/${current.danceVideoId}`, { method: 'PUT', body: { document: encodeLearned(outcome.dance), title: current.title, songVideoIds: current.songVideoId ? [current.songVideoId] : [], autoLinked: true } });
          kept += 1;
        } else {
          const cutsPerMin = outcome.kind === 'done' ? (outcome.dance?.quality?.cutsPerMin ?? 0) : 0;
          const reason: AttemptReason =
            outcome.kind === 'unplayable'
              ? 'unplayable'
              : outcome.kind === 'too_long'
                ? 'too_long'
                : outcome.kind === 'done' && outcome.dance
                  ? cutsPerMin > LEARNED_QUALITY_LIMITS.cutsPerMin
                    ? 'camera_cuts'
                    : coverage >= AUTO_KEEP_COVERAGE
                      ? 'unsteady'
                      : 'low_coverage'
                  : 'no_dancer';
          await adminApi(`/dance/learn-attempts/${current.danceVideoId}`, {
            method: 'PUT',
            body: { songVideoId: current.songVideoId, title: current.title, status: 'review', reason, coverage: Math.round(coverage * 1000) / 1000 },
          });
          review += 1;
        }
      } catch {
        note = tx('결과를 저장하지 못했습니다. 잠시 뒤 다시 시작해 주세요.', 'The result could not be saved. Start again in a while.');
        break;
      }
      setAuto({ running: true, kept, review, current: '', note: '', dancers: null });
      await Promise.all([reloadList(), reloadAuto()]);
    }
    autoOn.current = false;
    setAuto({ running: false, kept, review, current: '', note, dancers: null });
    await Promise.all([reloadList(), reloadAuto()]);
  };

  const stopAuto = () => {
    autoOn.current = false;
    finish.current?.(false);
  };

  const stopLearning = (keep: boolean) => {
    finish.current?.(keep);
  };

  const reasonText = (reason: AttemptReason): string =>
    reason === 'low_coverage'
      ? tx('댄서가 잘 안 보임', 'Dancer seen too little')
      : reason === 'unsteady'
        ? tx('동작이 불안정함', 'Motion unsteady')
      : reason === 'camera_cuts'
        ? tx('카메라 앵글이 자주 바뀜', 'Camera angle changes too often')
      : reason === 'no_dancer'
        ? tx('댄서를 못 찾음', 'No dancer found')
        : reason === 'unplayable'
          ? tx('재생 안 됨', 'Did not play')
          : reason === 'too_long'
            ? tx('15분보다 김', 'Longer than 15 minutes')
            : tx('운영자가 건너뜀', 'Skipped by the operator');

  // Watching the result: the stick figure dances the learned moves with the video.
  useEffect(() => {
    if (phase !== 'learned' && phase !== 'saved') return;
    const dance = result;
    if (!dance) return;
    const id = setInterval(() => {
      const time = player.current?.getCurrentTime() ?? 0;
      drawPose(preview.current, learnedPose(dance, time, difficultyRef.current));
    }, 50);
    return () => clearInterval(id);
  }, [phase, result]);

  const save = async () => {
    if (!result) return;
    const matched = songMatch?.danceVideoId === result.sourceVideoId ? songMatch : null;
    const title = candidates.find((candidate) => candidate.videoId === result.sourceVideoId)?.title || matched?.title || '';
    // D-110: the song the operator confirmed (one video per channel) and the noraebang video entered.
    const songVideoIds = [...new Set([...(matched && chosenSong ? chosenSong.videos.map((video) => video.videoId) : []), ...(songVideoId && songVideoId !== result.sourceVideoId ? [songVideoId] : [])])].slice(0, 10);
    try {
      await adminApi(`/dance/learned/${result.sourceVideoId}`, { method: 'PUT', body: { document: encodeLearned(result), title, songVideoIds } });
      setPhase('saved');
      const song = matched && chosenSong ? `${chosenSong.songTitle} - ${chosenSong.artist}` : '';
      setMessage({
        tone: 'success',
        text:
          songVideoIds.length > 0
            ? tx(
                `저장했습니다. ${song ? `'${song}' ` : ''}노래방 영상 ${songVideoIds.length}개(같은 곡의 다른 버전 포함)와 연결했습니다. 이 곡의 댄스 코치가 이 안무를 씁니다.`,
                `Saved and linked to ${songVideoIds.length} noraebang video(s)${song ? ` of '${song}'` : ''} (other versions of the song too). The dance coach of this song uses these moves.`,
              )
            : tx(
                '저장했습니다. 연결한 노래방 곡이 없어, 이 안무 영상을 자동 검색으로 찾은 노래방 영상만 이 안무를 씁니다. 곡을 고르거나 노래방 영상 링크를 넣고 다시 저장하면 연결됩니다.',
                'Saved. No noraebang song is linked, so only noraebang videos whose search found this dance video use it. Pick the song or enter a noraebang link and save again to link it.',
              ),
      });
      await Promise.all([reloadList(), reloadAuto()]);
    } catch (error) {
      setMessage({ tone: 'danger', text: `${tx('저장하지 못했습니다', 'Could not save')}: ${isAppError(error) ? error.message : String(error)}` });
    }
  };

  const showStored = async (item: LearnedSummary) => {
    try {
      const response = await fetch(`${API_BASE}/api/dance/learned?videoId=${encodeURIComponent(item.danceVideoId)}`, { cache: 'no-store' });
      const dance = decodeLearned(await response.json());
      if (!dance) return;
      setDanceInput(dance.sourceVideoId);
      // Played back cleaned, as the dance coach does (D-105).
      setResult(cleanLearned(dance));
      setPhase('saved');
      ensurePlayer()?.load(dance.sourceVideoId, { startSeconds: dance.startSec });
    } catch {
      setMessage({ tone: 'danger', text: tx('불러오지 못했습니다.', 'Could not load it.') });
    }
  };

  const coverage = result ? Math.round(learnedCoverage(result) * 100) : 0;
  // D-105: the quality figures, with their limits for automatic learning.
  const qualityText = (quality: LearnedQuality): string =>
    tx(
      `떨림 ${quality.jitter}°(기준 ${LEARNED_QUALITY_LIMITS.jitter}° 이하) · 다른 사람으로 바뀜 분당 ${quality.switchesPerMin}회 · 흐리게 보임 ${Math.round(quality.unclear * 100)}%`,
      `jitter ${quality.jitter}° (limit ${LEARNED_QUALITY_LIMITS.jitter}°) · dancer changed ${quality.switchesPerMin}×/min · unclear ${Math.round(quality.unclear * 100)}%`,
    ) +
    (quality.grouped === undefined
      ? ''
      : tx(
          ` · 여러 명으로 맞춤 ${Math.round(quality.grouped * 100)}% · 잘못 잡혀 버림 ${Math.round((quality.dropped ?? 0) * 100)}%`,
          ` · read from several dancers ${Math.round(quality.grouped * 100)}% · dropped as misread ${Math.round((quality.dropped ?? 0) * 100)}%`,
        )) +
    (quality.cutsPerMin === undefined
      ? ''
      : tx(
          ` · 카메라 앵글 바뀜 분당 ${quality.cutsPerMin}회(기준 ${LEARNED_QUALITY_LIMITS.cutsPerMin}회 이하)`,
          ` · camera cuts ${quality.cutsPerMin}×/min (limit ${LEARNED_QUALITY_LIMITS.cutsPerMin})`,
        ));

  return (
    <Panel title={tx('안무 익히기 (시험)', 'Learn choreography (trial)')} testId="dance-learn">
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-muted">
          {tx(
            '노래방 영상의 안무 영상을 이 화면에서 재생하고, 이 탭을 화면 공유하면 가운데(센터) 댄서의 동작을 읽어 저장합니다. 영상은 공식 플레이어로만 재생하고 내려받지 않습니다. 플레이어가 화면에 다 보이게 두세요.',
            'Plays the dance video of a song here; with this tab shared, the moves of the dancer in the centre are read and stored. The video plays only in the official player and is not downloaded. Keep the whole player on screen.',
          )}
        </p>

        <section className="flex flex-col gap-2 rounded-skin-md border border-line p-3" data-testid="learn-auto" aria-labelledby="learn-auto-title">
          <h3 id="learn-auto-title" className="font-display text-lg font-bold">{tx('자동 익히기', 'Automatic learning')}</h3>
          <p className="text-sm text-muted">
            {tx(
              `많이 부른 노래부터 안무 영상을 차례로 익힙니다. 댄서가 ${AUTO_KEEP_COVERAGE * 100}% 이상 보인 곡은 바로 저장하고, 나머지는 아래 "확인 필요"에 남깁니다. 노트북을 다시 켰다면 다시 시작을 누르면 이어서 합니다. 이 탭을 화면에 띄워 두세요.`,
              `Learns the dance videos of the most sung songs one after another. Songs where the dancer was seen at least ${AUTO_KEEP_COVERAGE * 100}% of the time are saved at once; the rest wait under "To check" below. After restarting the laptop, press start again to carry on. Keep this tab on screen.`,
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {auto.running ? (
              <Button variant="secondary" onClick={stopAuto} data-testid="learn-auto-stop">
                {tx('자동 익히기 멈추기', 'Stop automatic learning')}
              </Button>
            ) : (
              <Button variant="primary" disabled={phase === 'learning'} onClick={() => void runAuto()} data-testid="learn-auto-start">
                {tx('자동 익히기 시작', 'Start automatic learning')}
              </Button>
            )}
            <span className="text-sm" role="status" data-testid="learn-auto-status" data-running={auto.running} data-kept={auto.kept} data-review={auto.review} data-dancers={auto.dancers ?? ''}>
              {auto.running || auto.kept || auto.review ? tx(`저장 ${auto.kept}곡 · 확인 필요 ${auto.review}곡`, `${auto.kept} saved · ${auto.review} to check`) : null}
              {auto.current ? tx(` · 지금: ${auto.current}`, ` · now: ${auto.current}`) : null}
              {auto.dancers ? tx(` (${auto.dancers}명)`, ` (${auto.dancers} dancer${auto.dancers > 1 ? 's' : ''})`) : null}
              {auto.note ? ` · ${auto.note}` : null}
            </span>
          </div>
          <div className="flex flex-col gap-2" data-testid="learn-artists">
            <TextInput
              label={tx('먼저 익힐 가수 (쉼표로 구분, 한글·영문 표기 모두)', 'Singers learned first (comma separated, Korean and Latin spelling)')}
              value={artistDraft}
              onChange={setArtistText}
              multiline
              rows={3}
              testId="learn-artists-input"
            />
            <TextInput
              label={tx('같은 이름의 다른 표기 (한 줄에 한 묶음, = 로 구분. 예: 빅뱅 = BIGBANG)', 'The same name in other spellings (one group a line, separated by =; e.g. 빅뱅 = BIGBANG)')}
              hint={tx('영문 제목의 안무 영상이 한글 노래방 곡을 찾게 합니다. 가수와 곡 모두 쓸 수 있어요.', 'Lets a dance video titled in Latin letters find a Hangul noraebang song. Singers and songs both work.')}
              value={aliasDraft}
              onChange={setAliasText}
              multiline
              rows={4}
              testId="learn-aliases-input"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={(artistText === null && aliasText === null) || artists.saving}
                onClick={async () => {
                  const list = artistDraft
                    .split(/[,\n]/)
                    .map((name) => name.trim())
                    .filter(Boolean);
                  const aliases = aliasDraft
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean);
                  artists.setDraft({ priorityArtists: list, nameAliases: aliases });
                  const ok = await adminApi('/settings/dance.learn', { method: 'PUT', body: { value: { priorityArtists: list, nameAliases: aliases } } }).then(
                    () => true,
                    () => false,
                  );
                  if (ok) {
                    setArtistText(null);
                    setAliasText(null);
                    await artists.reload();
                    await reloadAuto();
                  } else {
                    setMessage({ tone: 'danger', text: tx('가수 목록을 저장하지 못했습니다. 이름은 2글자 이상이어야 합니다.', 'The singers could not be saved. Each name needs at least 2 letters.') });
                  }
                }}
                data-testid="learn-artists-save"
              >
                {tx('가수 목록 저장', 'Save the singers')}
              </Button>
            </div>
          </div>
          {queue ? (
            <div className="flex flex-col gap-1" data-testid="learn-queue">
              <h4 className="text-sm font-bold">{tx('다음에 익힐 곡', 'Next to learn')}</h4>
              {queue.items.length === 0 ? (
                <p className="text-sm text-muted">
                  {queue.notLookedUp.length > 0
                    ? tx(`안무 영상을 아직 찾지 않은 곡 ${queue.notLookedUp.length}곡이 있습니다. 자동 익히기가 하루 20곡까지 찾습니다.`, `${queue.notLookedUp.length} sung songs have no dance video looked up yet; automatic learning looks up to 20 a day.`)
                    : tx('지금은 없습니다. 사용자들이 노래를 부르면 채워집니다.', 'None right now. It fills up as people sing.')}
                </p>
              ) : (
                <ol className="flex list-decimal flex-col gap-0.5 ps-5 text-sm">
                  {queue.items.map((item) => (
                    <li key={item.danceVideoId} data-testid="learn-queue-item" data-video-id={item.danceVideoId} data-priority={item.priority}>
                      {item.priority ? (
                        <Badge tone="success">{tx('우선 가수', 'Singer first')}</Badge>
                      ) : null}{' '}
                      {item.title || item.danceVideoId} <span className="text-muted">· {tx(`${item.plays}회 재생`, `${item.plays} plays`)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ) : null}
        </section>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <TextInput label={tx('안무 영상 ID 또는 링크', 'Dance video id or link')} value={danceInput} onChange={setDanceInput} mono testId="learn-dance" />
            {songMatch ? (
              <div className="flex flex-col gap-1 text-sm" data-testid="learn-song-match" data-state={songMatch.state}>
                {songMatch.state === 'loading' ? (
                  <span className="text-muted" role="status">{tx('안무 영상 제목으로 곡을 찾는 중…', 'Finding the song from the dance video title…')}</span>
                ) : songMatch.state === 'failed' ? (
                  <span className="text-muted">{tx('곡을 찾지 못했습니다. 노래방 영상 링크를 직접 넣어 주세요.', 'Could not find the song. Enter the noraebang video link yourself.')}</span>
                ) : songMatch.songs.length === 0 ? (
                  <span className="text-muted">
                    {songMatch.title ? `${songMatch.title} — ` : ''}
                    {tx('노래방 목록에서 이 곡을 찾지 못했습니다. 노래방 영상 링크를 직접 넣어 주세요.', 'This song was not found in the noraebang catalogue. Enter the noraebang video link yourself.')}
                  </span>
                ) : (
                  <>
                    <span>
                      <span className="text-muted">{songMatch.title}</span> — {tx('이 곡이 맞나요?', 'Is it this song?')}
                    </span>
                    <ul className="flex flex-col gap-1" role="radiogroup" aria-label={tx('이 안무의 곡', 'Song of this dance')}>
                      {songMatch.songs.map((song) => {
                        const chosen = chosenSong === song;
                        return (
                          <li key={`${song.songTitle}|${song.artist}`}>
                            <Button size="sm" variant={chosen ? 'primary' : 'ghost'} role="radio" aria-checked={chosen} onClick={() => chooseSong(song)} data-testid="learn-song-option">
                              {song.songTitle} - {song.artist}
                              <span className={chosen ? '' : 'text-muted'}> · {tx(`노래방 ${song.videos.length}곳`, `${song.videos.length} channel(s)`)}{song.artistFound ? '' : ` · ${tx('가수 이름은 제목에 없음', 'singer not in the title')}`}</span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
            ) : null}
            {candidates.length > 0 ? (
              <ul className="flex flex-col gap-1 text-sm" data-testid="learn-candidates">
                {candidates.map((candidate) => (
                  <li key={candidate.videoId}>
                    <button type="button" className="gk-focusable text-start underline" onClick={() => setDanceInput(candidate.videoId)}>
                      {candidate.title} <span className="text-muted">· {candidate.channelTitle}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <TextInput label={tx('노래방 영상 ID 또는 링크', 'Noraebang video id or link')} value={songInput} onChange={setSongInput} mono testId="learn-song" />
            <Button variant="secondary" disabled={!songVideoId} onClick={() => void findDanceVideo()} data-testid="learn-find">
              {tx('안무 영상 자동 검색', 'Search for a dance video')}
            </Button>
          </div>
        </div>

        {message ? <Notice tone={message.tone} testId="learn-message">{message.text}</Notice> : null}

        <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div ref={playerBox} className="aspect-video w-full min-w-[200px] overflow-hidden rounded-skin-md bg-black" data-testid="learn-player" />
          <div className="flex flex-col items-center gap-2">
            <canvas ref={preview} width={240} height={320} className="w-full max-w-[240px] rounded-skin-md border border-line bg-surface-alt text-primary-text" data-testid="learn-preview" aria-label={tx('코치가 익힌 동작', 'Moves the coach learned')} />
            {phase === 'learned' || phase === 'saved' ? (
              <div className="flex flex-wrap justify-center gap-1" role="radiogroup" aria-label={tx('난이도', 'Difficulty')}>
                {DIFFICULTIES.map((level) => (
                  <Button key={level} size="sm" variant={difficulty === level ? 'primary' : 'ghost'} aria-pressed={difficulty === level} onClick={() => setDifficulty(level)} data-testid={`learn-difficulty-${level}`}>
                    {level === 'easy' ? tx('쉬움', 'Easy') : level === 'medium' ? tx('중간', 'Medium') : tx('고난이도', 'Hard')}
                  </Button>
                ))}
                {result ? (
                  <Button size="sm" variant="secondary" onClick={() => ensurePlayer()?.load(result.sourceVideoId, { startSeconds: result.startSec })} data-testid="learn-replay">
                    {tx('다시 보기', 'Watch again')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant={shared ? 'ghost' : 'primary'} disabled={shared} onClick={() => void share()} data-testid="learn-share">
            {shared ? tx('화면 공유 중', 'Sharing this tab') : tx('1. 이 탭 화면 공유', '1. Share this tab')}
          </Button>
          {phase === 'learning' && !auto.running ? (
            <Button variant="secondary" onClick={() => stopLearning(true)} data-testid="learn-stop">
              {tx('여기까지 익히기', 'Stop here')}
            </Button>
          ) : (
            <Button variant="primary" disabled={!shared || !danceId || auto.running} onClick={() => void startLearning()} data-testid="learn-start">
              {tx('2. 익히기 시작', '2. Start learning')}
            </Button>
          )}
          <Button variant="primary" disabled={phase !== 'learned'} onClick={() => void save()} data-testid="learn-save">
            {tx('3. 저장', '3. Save')}
          </Button>
          {phase === 'learning' ? (
            <span className="text-sm text-muted" role="status" data-testid="learn-progress" data-frames={progress.frames} data-rate={progress.rate}>
              {tx(`${progress.seconds}초 · 읽은 장면 ${progress.frames} · 지금 보이는 댄서 ${progress.people}명`, `${progress.seconds} s · ${progress.frames} frames read · ${progress.people} dancers in view`)}
              {progress.hidden ? tx(' · 플레이어가 화면에 다 보이지 않습니다. 창을 크게 하거나 화면을 움직이지 마세요', ' · the player is not fully on screen; make the window larger and do not scroll') : null}
              {progress.rate < 1 ? tx(` · 정확히 읽으려고 ${progress.rate}배 속도로 재생 중`, ` · playing at ${progress.rate}× to read every move`) : null}
              {engine.current?.delegate === 'CPU'
                ? tx(' · 그래픽카드를 쓰지 못해 처리장치(CPU)로 읽는 중(느림)', ' · reading on the processor, the graphics card could not be used (slow)')
                : engine.current?.delegate === 'GPU'
                  ? tx(' · 그래픽카드 사용', ' · on the graphics card')
                  : null}
            </span>
          ) : null}
          {result ? (
            <span className="text-sm" data-testid="learn-result" data-coverage={coverage}>
              {tx(`${Math.round(result.frames.length / result.fps)}초 분량, 댄서가 보인 비율 ${coverage}%`, `${Math.round(result.frames.length / result.fps)} s, dancer seen ${coverage}% of the time`)}
              {result.quality ? ` · ${qualityText(result.quality)}` : ''}
            </span>
          ) : null}
        </div>

        <section className="flex flex-col gap-2" data-testid="learn-review">
          <h3 className="font-display text-lg font-bold">{tx('확인 필요', 'To check')}</h3>
          {attempts && attempts.filter((item) => item.status === 'review').length === 0 ? <p className="text-sm text-muted">{tx('없습니다.', 'Nothing.')}</p> : null}
          <ul className="flex flex-col gap-1">
            {(attempts ?? [])
              .filter((item) => item.status === 'review')
              .map((item) => (
                <li key={item.danceVideoId} className="flex flex-wrap items-center gap-2 text-sm" data-testid="learn-review-item" data-video-id={item.danceVideoId} data-reason={item.reason}>
                  <span>{item.title || item.danceVideoId}</span>
                  <Badge tone="warning">{reasonText(item.reason)}</Badge>
                  {item.reason === 'low_coverage' ? <span className="text-muted">{Math.round(item.coverage * 100)}%</span> : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={auto.running}
                    onClick={() => {
                      setSongInput(item.songVideoId);
                      setDanceInput(item.danceVideoId);
                      setCandidates([]);
                      setResult(null);
                      setPhase('idle');
                    }}
                    data-testid="learn-review-manual"
                  >
                    {tx('직접 익히기', 'Learn it myself')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await adminApi(`/dance/learn-attempts/${item.danceVideoId}`, { method: 'DELETE' });
                      await reloadAuto();
                    }}
                    data-testid="learn-review-retry"
                  >
                    {tx('다시 자동으로', 'Back to the list')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await adminApi(`/dance/learn-attempts/${item.danceVideoId}`, {
                        method: 'PUT',
                        body: { songVideoId: item.songVideoId, title: item.title, status: 'skipped', reason: 'operator', coverage: item.coverage },
                      });
                      await reloadAuto();
                    }}
                    data-testid="learn-review-skip"
                  >
                    {tx('건너뛰기', 'Skip')}
                  </Button>
                </li>
              ))}
          </ul>
        </section>

        <section className="flex flex-col gap-2" data-testid="learn-list">
          <h3 className="font-display text-lg font-bold">{tx('익힌 안무 영상', 'Dance videos learned')}</h3>
          {list && list.length === 0 ? <p className="text-sm text-muted">{tx('아직 없습니다.', 'None yet.')}</p> : null}
          <ul className="flex flex-col gap-1">
            {(list ?? []).map((item) => (
              <li key={item.danceVideoId} className="flex flex-wrap items-center gap-2 text-sm" data-testid="learn-item" data-video-id={item.danceVideoId}>
                {item.title ? <span>{item.title}</span> : null}
                <span className="font-mono text-muted">{item.danceVideoId}</span>
                <Badge tone={item.coverage >= 0.8 ? 'success' : 'warning'}>{Math.round(item.coverage * 100)}%</Badge>
                <span data-testid="learn-item-quality" data-ok={item.quality ? learnedQualityOk(item.quality) : ''}>
                  <Badge tone={!item.quality ? 'neutral' : learnedQualityOk(item.quality) ? 'success' : 'warning'}>
                    {item.quality ? qualityText(item.quality) : tx('품질 측정 전(D-105 이전)', 'Quality not measured (before D-105)')}
                  </Badge>
                </span>
                <span className="text-muted">
                  {Math.round(item.seconds)}
                  {tx('초', ' s')} · {formatDateTime(item.learnedAt, lang)}
                </span>
                <Button size="sm" variant="ghost" onClick={() => void showStored(item)} data-testid="learn-show">
                  {tx('보기', 'Show')}
                </Button>
                <ConfirmButton
                  label={tx('지우기', 'Remove')}
                  confirmLabel={tx('정말 지우기', 'Really remove')}
                  onConfirm={async () => {
                    await adminApi(`/dance/learned/${item.danceVideoId}`, { method: 'DELETE' });
                    await reloadList();
                  }}
                  testId="learn-remove"
                />
                {(links[item.danceVideoId] ?? []).length > 0 ? (
                  <ul className="w-full ps-4 text-xs text-muted" data-testid="learn-item-links">
                    {links[item.danceVideoId]!.map((link) => (
                      <li key={link.songVideoId} className="flex flex-wrap items-center gap-2" data-testid="learn-link" data-video-id={link.songVideoId}>
                        <span>
                          {tx('연결된 노래방 영상', 'Linked noraebang video')}: <span className="font-mono">{link.songVideoId}</span>
                          {link.title ? ` · ${link.title}` : ''} · {link.auto ? tx('자동 익히기', 'automatic') : tx('운영자 확인', 'confirmed')}
                        </span>
                        <ConfirmButton
                          label={tx('연결 끊기', 'Unlink')}
                          confirmLabel={tx('정말 끊기', 'Really unlink')}
                          onConfirm={async () => {
                            await adminApi(`/dance/learned/${item.danceVideoId}/songs/${link.songVideoId}`, { method: 'DELETE' });
                            await reloadList();
                          }}
                          testId="learn-unlink"
                        />
                        <LinkOffset danceVideoId={item.danceVideoId} link={link} onSaved={reloadList} />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {listing ? (
                  <ul className="w-full ps-4 text-xs text-muted" data-testid="learn-item-listing">
                    {(listing[item.danceVideoId] ?? []).length === 0 ? (
                      <li>{tx('이 안무 영상을 찾은 노래방 영상이 없음 (목록에 안 나옴)', 'No noraebang video found this dance video (not listed)')}</li>
                    ) : (
                      listing[item.danceVideoId]!.map((check) => {
                        const reason = LISTING_REASONS[check.reason] ?? [check.reason, check.reason];
                        const version = check.version ? (VERSION_NAMES[check.version] ?? [check.version, check.version]) : null;
                        return (
                          <li key={check.songVideoId} data-testid="learn-listing-check" data-video-id={check.songVideoId} data-reason={check.reason}>
                            <span className="font-mono">{check.songVideoId}</span>
                            {version ? ` (${tx(version[0], version[1])})` : ''} · {tx('공개 목록', 'Public list')}:{' '}
                            <span className={check.reason === 'standard_shown' ? 'text-success' : 'font-semibold text-fg'}>{tx(reason[0], reason[1])}</span>
                            {check.standardVideoId && check.standardVideoId !== check.songVideoId ? (
                              <>
                                {' '}
                                · {tx('일반 반주', 'ordinary')} <span className="font-mono">{check.standardVideoId}</span>
                              </>
                            ) : null}
                          </li>
                        );
                      })
                    )}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Panel>
  );
}


/**
 * Where the learned moves start against one linked noraebang video, in seconds: the dance video
 * and the noraebang video usually differ at the start (an intro). Set once here; a visitor's own
 * ±shift on the phone is added to it.
 */
function LinkOffset({ danceVideoId, link, onSaved }: { danceVideoId: string; link: { songVideoId: string; offsetSec?: number }; onSaved: () => Promise<void> }) {
  const tx = useTx();
  const saved = link.offsetSec ?? 0;
  const [text, setText] = useState(String(saved));
  const value = Number(text);
  const valid = text.trim() !== '' && Number.isFinite(value) && Math.abs(value) <= 120;
  return (
    <span className="flex items-center gap-1">
      <label className="flex items-center gap-1">
        {tx('시간 맞춤(초)', 'Start shift (s)')}
        <input
          type="number"
          step={0.1}
          min={-120}
          max={120}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="w-20 rounded border border-border bg-surface px-1 text-fg"
          data-testid="learn-offset"
        />
      </label>
      <Button
        size="sm"
        variant="ghost"
        disabled={!valid || value === saved}
        onClick={async () => {
          await adminApi(`/dance/learned/${danceVideoId}/songs/${link.songVideoId}`, { method: 'PUT', body: { offsetSec: value } });
          await onSaved();
        }}
        data-testid="learn-offset-save"
      >
        {tx('저장', 'Save')}
      </Button>
    </span>
  );
}
