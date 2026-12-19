'use client';

import { useEffect, useRef, useState } from 'react';
import { DanceRecorder, DIFFICULTIES, decodeLearned, encodeLearned, learnedCoverage, learnedPose, solvePose, type Difficulty, type Joint, type LearnedDance, type Pose } from '@gk/dance-coach';
import { isAppError, parseYouTubeVideoId } from '@gk/shared-types';
import { createPlayerController, type PlayerController } from '@gk/youtube-player';
import { Badge, Button, Notice, Panel } from '@gk/ui';
import { ConfirmButton, TextInput } from '@/components/fields';
import { API_BASE, adminApi } from '@/lib/api';
import { cropTo, loadMultiPoseEngine, shareThisTab, type MultiPoseEngine } from '@/lib/learn-capture';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

/** Same shape as the server's learned summary (apps/server/src/services/dance.ts). */
interface LearnedSummary {
  /** The dance video it was learned from (D-101: every noraebang video that finds it uses it). */
  danceVideoId: string;
  title: string;
  seconds: number;
  coverage: number;
  learnedAt: string;
}

interface Candidate {
  videoId: string;
  title: string;
  channelTitle: string;
}

type Phase = 'idle' | 'learning' | 'learned' | 'saved';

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
  const [message, setMessage] = useState<{ tone: 'info' | 'warning' | 'danger' | 'success'; text: string } | null>(null);
  const [shared, setShared] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState({ seconds: 0, frames: 0, people: 0, rate: 1 });
  const [result, setResult] = useState<LearnedDance | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('hard');
  const [list, setList] = useState<LearnedSummary[] | null>(null);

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
  };

  useEffect(() => {
    void reloadList();
    return () => {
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

  const findDanceVideo = async () => {
    if (!songVideoId) return;
    setMessage(null);
    try {
      const response = await fetch(`${API_BASE}/api/dance/video?videoId=${encodeURIComponent(songVideoId)}`, { credentials: API_BASE ? 'include' : 'same-origin', cache: 'no-store' });
      const answer = (await response.json()) as { candidates?: Candidate[]; reason?: string | null };
      const found = answer.candidates ?? [];
      setCandidates(found);
      if (found[0]) setDanceInput(found[0].videoId);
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
        stopLearning(false);
      });
      setShared(true);
    } catch {
      setMessage({ tone: 'warning', text: tx('화면 공유가 허락되지 않았습니다. 공유 창에서 "이 탭"을 골라 주세요.', 'Screen sharing was not allowed. Pick "this tab" in the sharing window.') });
    }
  };

  const stopLearning = (keep: boolean) => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    player.current?.pause();
    player.current?.setPlaybackRate(1);
    if (!keep || !recorder.current || !danceId) {
      if (phase === 'learning') setPhase('idle');
      return;
    }
    const learned = recorder.current.finish(danceId);
    recorder.current = null;
    if (!learned) {
      setPhase('idle');
      setMessage({ tone: 'warning', text: tx('댄서를 한 번도 찾지 못했습니다. 플레이어가 화면에 다 보이는지 확인해 주세요.', 'No dancer was found. Check that the whole player is on screen.') });
      return;
    }
    setResult(learned);
    setPhase('learned');
  };

  const startLearning = async () => {
    if (!danceId || !video.current) return;
    setMessage(null);
    setResult(null);
    try {
      engine.current ??= await loadMultiPoseEngine();
    } catch {
      setMessage({ tone: 'danger', text: tx('동작 분석 프로그램을 불러오지 못했습니다.', 'The motion analysis could not be loaded.') });
      return;
    }
    const controller = ensurePlayer();
    if (!controller) return;
    controller.load(danceId, { startSeconds: 0 });
    recorder.current = new DanceRecorder();
    setProgress({ seconds: 0, frames: 0, people: 0, rate: 1 });
    setPhase('learning');
    let lastTime = -1;
    // The exact model can take longer than a tenth of a second per picture on a slow computer:
    // then the video plays slower (the official player's own speed setting), so no move is missed.
    let rate = 1;
    let spent = 0;
    let measured = 0;
    timer.current = setInterval(() => {
      const state = controller.getState();
      if (state.status === 'ended') {
        stopLearning(true);
        return;
      }
      if (state.status !== 'playing' || !video.current || !crop.current || !playerBox.current || !engine.current || !recorder.current) return;
      const time = controller.getCurrentTime();
      if (time === lastTime) return;
      lastTime = time;
      if (!cropTo(video.current, playerBox.current, crop.current)) return;
      const began = performance.now();
      const people = engine.current.detect(crop.current, began);
      spent += performance.now() - began;
      measured += 1;
      if (measured === 10) {
        const average = spent / measured;
        const slower = average > 140 ? 0.25 : average > 70 ? 0.5 : 1;
        if (slower < rate) {
          rate = slower;
          controller.setPlaybackRate(rate);
        }
        spent = 0;
        measured = 0;
      }
      const pose = recorder.current.add(time, people, crop.current.width / crop.current.height);
      drawPose(preview.current, pose);
      setProgress({ seconds: Math.floor(time), frames: recorder.current.frameCount, people: people.length, rate });
    }, 100);
  };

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
    const title = candidates.find((candidate) => candidate.videoId === result.sourceVideoId)?.title ?? '';
    try {
      await adminApi(`/dance/learned/${result.sourceVideoId}`, { method: 'PUT', body: { document: encodeLearned(result), title } });
      setPhase('saved');
      setMessage({
        tone: 'success',
        text: tx(
          '저장했습니다. 이 안무 영상을 찾는 노래방 영상(같은 노래의 다른 채널·버전 포함)의 댄스 코치가 이 안무를 씁니다.',
          'Saved. The dance coach of every noraebang video that finds this dance video (other channels and versions of the song too) uses these moves.',
        ),
      });
      await reloadList();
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
      setResult(dance);
      setPhase('saved');
      ensurePlayer()?.load(dance.sourceVideoId, { startSeconds: dance.startSec });
    } catch {
      setMessage({ tone: 'danger', text: tx('불러오지 못했습니다.', 'Could not load it.') });
    }
  };

  const coverage = result ? Math.round(learnedCoverage(result) * 100) : 0;

  return (
    <Panel title={tx('안무 익히기 (시험)', 'Learn choreography (trial)')} testId="dance-learn">
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-muted">
          {tx(
            '노래방 영상의 안무 영상을 이 화면에서 재생하고, 이 탭을 화면 공유하면 가운데(센터) 댄서의 동작을 읽어 저장합니다. 영상은 공식 플레이어로만 재생하고 내려받지 않습니다. 플레이어가 화면에 다 보이게 두세요.',
            'Plays the dance video of a song here; with this tab shared, the moves of the dancer in the centre are read and stored. The video plays only in the official player and is not downloaded. Keep the whole player on screen.',
          )}
        </p>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <TextInput label={tx('노래방 영상 ID 또는 링크', 'Noraebang video id or link')} value={songInput} onChange={setSongInput} mono testId="learn-song" />
            <Button variant="secondary" disabled={!songVideoId} onClick={() => void findDanceVideo()} data-testid="learn-find">
              {tx('안무 영상 찾기', 'Find the dance video')}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <TextInput label={tx('안무 영상 ID 또는 링크', 'Dance video id or link')} value={danceInput} onChange={setDanceInput} mono testId="learn-dance" />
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
          {phase === 'learning' ? (
            <Button variant="secondary" onClick={() => stopLearning(true)} data-testid="learn-stop">
              {tx('여기까지 익히기', 'Stop here')}
            </Button>
          ) : (
            <Button variant="primary" disabled={!shared || !danceId} onClick={() => void startLearning()} data-testid="learn-start">
              {tx('2. 익히기 시작', '2. Start learning')}
            </Button>
          )}
          <Button variant="primary" disabled={phase !== 'learned'} onClick={() => void save()} data-testid="learn-save">
            {tx('3. 저장', '3. Save')}
          </Button>
          {phase === 'learning' ? (
            <span className="text-sm text-muted" role="status" data-testid="learn-progress" data-frames={progress.frames} data-rate={progress.rate}>
              {tx(`${progress.seconds}초 · 읽은 장면 ${progress.frames} · 지금 보이는 댄서 ${progress.people}명`, `${progress.seconds} s · ${progress.frames} frames read · ${progress.people} dancers in view`)}
              {progress.rate < 1 ? tx(` · 정확히 읽으려고 ${progress.rate}배 속도로 재생 중`, ` · playing at ${progress.rate}× to read every move`) : null}
            </span>
          ) : null}
          {result ? (
            <span className="text-sm" data-testid="learn-result" data-coverage={coverage}>
              {tx(`${Math.round(result.frames.length / result.fps)}초 분량, 댄서가 보인 비율 ${coverage}%`, `${Math.round(result.frames.length / result.fps)} s, dancer seen ${coverage}% of the time`)}
            </span>
          ) : null}
        </div>

        <section className="flex flex-col gap-2" data-testid="learn-list">
          <h3 className="font-display text-lg font-bold">{tx('익힌 안무 영상', 'Dance videos learned')}</h3>
          {list && list.length === 0 ? <p className="text-sm text-muted">{tx('아직 없습니다.', 'None yet.')}</p> : null}
          <ul className="flex flex-col gap-1">
            {(list ?? []).map((item) => (
              <li key={item.danceVideoId} className="flex flex-wrap items-center gap-2 text-sm" data-testid="learn-item" data-video-id={item.danceVideoId}>
                {item.title ? <span>{item.title}</span> : null}
                <span className="font-mono text-muted">{item.danceVideoId}</span>
                <Badge tone={item.coverage >= 0.8 ? 'success' : 'warning'}>{Math.round(item.coverage * 100)}%</Badge>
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
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Panel>
  );
}
