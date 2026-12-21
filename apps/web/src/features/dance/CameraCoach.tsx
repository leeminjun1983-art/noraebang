'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DANCE_ERRORS,
  PoseScorer,
  SongExam,
  captureDecision,
  captureSlot,
  captureStride,
  examIndexOf,
  lowerTier,
  phoneTier,
  timingGrade,
  trialTime,
  type DanceErrorCode,
  type ExamResult,
  type PhoneTier,
  type PracticeScore,
  type Pose,
  type TimingGrade,
} from '@gk/dance-coach';
import { Badge, Button, Dialog, Notice, Spinner } from '@gk/ui';
import type { MessageKey } from '@gk/i18n';
import { useT } from '@/i18n/I18nProvider';
import { reportError } from '@/lib/report-error';
import { useConfig } from '@/state/config';
import { loadPoseEngine, type PoseEngine } from './pose-engine';

type CameraState = 'off' | 'asking' | 'starting' | 'on';

const SCORE_EVERY_MS = 500;
/** D-136: how often the song's place is looked at when the browser cannot say that a new camera picture arrived. */
const LOOK_EVERY_MS = 33;
/** Trial readings before the song, to sort the phone into fast, medium or slow. */
const TRIAL_READINGS = 4;
const TRIAL_WAIT_MS = 2000;
/** In-between pictures are taken only while fewer than this wait to be read. */
const HINT_QUEUE = 3;
/** Test pictures are never left out; with this many waiting (12 s of song) the phone cannot do it. */
const EXAM_QUEUE = 24;
/** After stepping a tier down, wait this long before stepping down again. */
const TIER_REST_MS = 3000;

const TIMING_TEXT: Record<TimingGrade, MessageKey> = {
  unsure: 'dance.camera.timing.unsure',
  onBeat: 'dance.camera.timing.good',
  slightlyLate: 'dance.camera.timing.slightlyLate',
  slightlyEarly: 'dance.camera.timing.slightlyEarly',
  veryLate: 'dance.camera.timing.veryLate',
  veryEarly: 'dance.camera.timing.veryEarly',
};

/** A picture taken from the camera, waiting to be read. */
interface Taken {
  picture: HTMLCanvasElement;
  atMs: number;
  /** The place of the song at the instant the picture was taken. */
  cue: number;
  cuesPerSecond: number;
  /** The test moment it belongs to; null for an in-between picture. */
  exam: number | null;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const ERROR_TEXT: Partial<Record<DanceErrorCode, MessageKey>> = {
  [DANCE_ERRORS.DANCE_CAMERA_UNAVAILABLE]: 'dance.camera.unsupported',
  [DANCE_ERRORS.DANCE_CAMERA_DENIED]: 'dance.camera.denied',
  [DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE]: 'dance.camera.modelFailed',
};

const percent = (value: number | null): string => (value === null ? '–' : `${Math.round(value * 100)}%`);

export interface CameraCoachProps {
  /** The coach's pose at a cue (a beat of the song, or a second of the learned dance video). */
  poseAt: (cue: number) => Pose;
  /** The cue now. */
  beat: () => number;
  /** Cues per second at the current playback speed. */
  beatsPerSecond: () => number;
  /** Cues in one second of the song at normal speed. */
  cuesPerSongSecond: () => number;
  /** Changes when another song (or another dance for it) is on: the score starts over. */
  songKey: string;
  playing: boolean;
}

/**
 * §16 — optional, experimental: compare the dancer in front of the camera with the coach.
 * The camera is asked for only after the dancer agreed in the dialog (every time; the answer is
 * not remembered). The picture is analysed on this device and neither stored nor sent anywhere;
 * the numbers are a hint. When anything fails, the dance coach itself goes on as before.
 *
 * D-136: pictures are taken at fixed moments of the song and carry the place of the song at the
 * instant they were taken; they are read one after the other, none left out. The score counts
 * the test moments only (two per second of the song, the same on every phone); a faster phone
 * reads more pictures in between for the live hints. A picture is kept in memory only until it
 * is read — a moment later — and is neither stored nor sent.
 */
export function CameraCoach({ poseAt, beat, beatsPerSecond, cuesPerSongSecond, songKey, playing }: CameraCoachProps) {
  const t = useT();
  const modelPath = useConfig((state) => state.config.dance.cameraModelPath);
  const [state, setState] = useState<CameraState>('off');
  const [error, setError] = useState<DanceErrorCode | null>(null);
  const [score, setScore] = useState<PracticeScore | null>(null);
  const [exam, setExam] = useState<ExamResult | null>(null);
  const [frames, setFrames] = useState(0);
  const [waiting, setWaiting] = useState(0);
  const [tier, setTier] = useState<PhoneTier | null>(null);
  const [delegate, setDelegate] = useState('');
  const [tooSlow, setTooSlow] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const engine = useRef<PoseEngine | null>(null);
  const run = useRef(0);
  const live = useRef({ poseAt, beat, beatsPerSecond, cuesPerSongSecond, songKey, playing });
  live.current = { poseAt, beat, beatsPerSecond, cuesPerSongSecond, songKey, playing };

  const stop = useCallback(() => {
    run.current += 1;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    try {
      engine.current?.close();
    } catch {
      // Already gone.
    }
    engine.current = null;
    if (video.current) video.current.srcObject = null;
    setState('off');
    setScore(null);
    setExam(null);
    setFrames(0);
    setWaiting(0);
    setTier(null);
    setDelegate('');
  }, []);

  useEffect(() => stop, [stop]);

  const fail = (code: DanceErrorCode, cause?: unknown) => {
    stop();
    setError(code);
    if (code === DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE) reportError(cause instanceof Error ? cause : new Error('pose engine failed'), { module: 'M12', code, level: 'warn' });
  };

  const start = async () => {
    setError(null);
    setTooSlow(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('off');
      setError(DANCE_ERRORS.DANCE_CAMERA_UNAVAILABLE);
      return;
    }
    const id = (run.current += 1);
    setState('starting');
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    } catch (cause) {
      if (run.current !== id) return;
      const name = cause instanceof DOMException ? cause.name : '';
      fail(name === 'NotAllowedError' || name === 'SecurityError' ? DANCE_ERRORS.DANCE_CAMERA_DENIED : DANCE_ERRORS.DANCE_CAMERA_UNAVAILABLE);
      return;
    }
    if (run.current !== id) {
      media.getTracks().forEach((track) => track.stop());
      return;
    }
    stream.current = media;
    try {
      const loaded = await loadPoseEngine(modelPath);
      if (run.current !== id) {
        loaded.close();
        return;
      }
      engine.current = loaded;
    } catch (cause) {
      if (run.current === id) fail(DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE, cause);
      return;
    }
    const element = video.current;
    if (!element) return;
    element.srcObject = media;
    try {
      await element.play();
    } catch {
      // The preview may need a tap on some browsers; frames are still analysed once it runs.
    }
    if (run.current !== id) return;
    const reader = engine.current;
    if (!reader) return;
    setDelegate(reader.delegate);

    // How fast is this phone? A few trial readings of the camera picture before anything is scored.
    let stamp = 0;
    /** Timestamps handed to the estimator must rise. */
    const stampOf = (atMs: number) => (stamp = Math.max(stamp + 1, atMs));
    const trials: number[] = [];
    const trialEnd = performance.now() + TRIAL_WAIT_MS;
    while (trials.length < TRIAL_READINGS && performance.now() < trialEnd && run.current === id) {
      if (element.readyState >= 2 && element.videoWidth > 0) {
        const from = performance.now();
        try {
          reader.detect(element, stampOf(from));
          trials.push(performance.now() - from);
        } catch (cause) {
          fail(DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE, cause);
          return;
        }
      }
      await wait(30);
    }
    if (run.current !== id) return;
    // No picture in two seconds: start in the middle; the queue below steps down when that is too much.
    let phone: PhoneTier = trials.length > 0 ? phoneTier(trialTime(trials)) : 'medium';
    setTier(phone);
    setTooSlow(false);
    setState('on');

    const scorer = new PoseScorer({ poseAt: (at) => live.current.poseAt(at) });
    const song = new SongExam({ poseAt: (at) => live.current.poseAt(at) });
    let songKeyNow = live.current.songKey;
    const queue: Taken[] = [];
    const spare: HTMLCanvasElement[] = [];
    let previous: number | null = null;
    let analysed = 0;
    let broken = 0;
    let steppedAt = 0;

    /** Take a picture when the song has reached the next moment. Taking is quick; reading comes later, in turn. */
    const look = () => {
      if (run.current !== id) return;
      const now = performance.now();
      if (live.current.songKey !== songKeyNow) {
        // Another song: its score starts from nothing.
        songKeyNow = live.current.songKey;
        song.reset();
        scorer.reset();
        previous = null;
        for (const taken of queue.splice(0)) spare.push(taken.picture);
      }
      if (!live.current.playing || element.readyState < 2 || element.videoWidth === 0 || document.hidden) {
        previous = null;
        return;
      }
      const cue = live.current.beat();
      const perSongSecond = live.current.cuesPerSongSecond();
      const cuesPerSecond = live.current.beatsPerSecond();
      if (!Number.isFinite(cue) || !(perSongSecond > 0)) return;
      const slot = captureSlot(cue, perSongSecond);
      const decision = captureDecision(previous, slot, captureStride(phone, cuesPerSecond / perSongSecond));
      previous = slot;
      if (!decision.take) return;
      if (!decision.exam && queue.length >= HINT_QUEUE) {
        // Reading does not keep up with the in-between pictures: read fewer of them.
        if (now - steppedAt > TIER_REST_MS && phone !== 'slow') {
          steppedAt = now;
          phone = lowerTier(phone);
          setTier(phone);
        }
        return;
      }
      if (decision.exam && queue.length >= EXAM_QUEUE) {
        // Even two pictures a second are too many for this phone: no score rather than a wrong one.
        stop();
        setTooSlow(true);
        return;
      }
      const picture = spare.pop() ?? document.createElement('canvas');
      if (picture.width !== element.videoWidth || picture.height !== element.videoHeight) {
        picture.width = element.videoWidth;
        picture.height = element.videoHeight;
      }
      const context = picture.getContext('2d');
      if (!context) return;
      context.drawImage(element, 0, 0);
      queue.push({ picture, atMs: now, cue, cuesPerSecond, exam: decision.exam ? examIndexOf(slot) : null });
    };

    /** Read the pictures one after the other, in the order they were taken. */
    const read = async () => {
      while (run.current === id) {
        const taken = queue.shift();
        if (!taken) {
          await wait(15);
          continue;
        }
        try {
          const aspect = taken.picture.width / taken.picture.height;
          scorer.setAspect(aspect);
          song.setAspect(aspect);
          const landmarks = engine.current?.detect(taken.picture, stampOf(taken.atMs)) ?? null;
          const sample = { atMs: taken.atMs, beat: taken.cue, beatsPerSecond: taken.cuesPerSecond, landmarks };
          scorer.push(sample);
          if (taken.exam !== null) song.add(taken.exam, sample);
          analysed += 1;
          broken = 0;
        } catch (cause) {
          broken += 1;
          if (broken >= 10) {
            fail(DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE, cause);
            return;
          }
        }
        spare.push(taken.picture);
        // Let the song's video and the screen have their turn.
        await wait(0);
      }
    };
    void read();

    // A new camera picture is the moment to look; where the browser does not tell, a short timer does.
    type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (callback: () => void) => number };
    const framed = element as FrameVideo;
    if (typeof framed.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        if (run.current !== id) return;
        look();
        framed.requestVideoFrameCallback!(onFrame);
      };
      framed.requestVideoFrameCallback(onFrame);
    }
    // The timer also runs beside the frame callback: a camera that stalls must not stop the test moments.
    const looker = setInterval(() => {
      if (run.current !== id) {
        clearInterval(looker);
        return;
      }
      look();
    }, LOOK_EVERY_MS);

    const shower = setInterval(() => {
      if (run.current !== id) {
        clearInterval(shower);
        return;
      }
      setScore(live.current.playing ? scorer.score() : null);
      const result = song.result();
      setExam(result.pictures > 0 ? result : null);
      setFrames(analysed);
      setWaiting(queue.length);
    }, SCORE_EVERY_MS);
  };

  return (
    <section className="flex flex-col gap-2" aria-label={t('dance.camera.title')} data-testid="dance-camera" data-state={state} data-frames={frames} data-score={exam?.score ?? ''} data-person={score ? score.personVisible : ''} data-tier={tier ?? ''} data-delegate={delegate} data-exam={exam?.pictures ?? 0} data-waiting={waiting}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{t('dance.camera.title')}</h3>
        <Badge tone="warning">{t('common.experimental')}</Badge>
      </div>
      <p className="text-sm text-muted">{t('dance.camera.intro')}</p>
      {error ? (
        <Notice tone="warning" quiet testId="dance-camera-error">
          <span data-code={error}>{t(ERROR_TEXT[error] ?? 'dance.camera.unsupported')}</span>
        </Notice>
      ) : null}
      {tooSlow ? (
        <Notice tone="warning" quiet testId="dance-camera-too-slow">
          {t('dance.camera.tooSlow')}
        </Notice>
      ) : null}
      {state === 'starting' ? <Spinner label={t('dance.camera.starting')} /> : null}

      {/* Mirrored by CSS only, like a mirror on the wall; the analysed frame is the camera's own. */}
      <div className={state === 'on' ? 'gk-dance-camera' : 'hidden'}>
        <video ref={video} muted playsInline className="gk-dance-camera-video" data-testid="dance-camera-video" aria-label={t('dance.camera.preview')} />
      </div>
      {state === 'on' ? (
        <div className="flex flex-col gap-1.5" data-testid="dance-camera-result">
          {!playing && !exam ? (
            <p className="text-sm text-muted">{t('dance.camera.paused')}</p>
          ) : playing && score && !score.personVisible ? (
            <p className="text-sm text-muted" data-testid="dance-camera-nobody">
              {t('dance.camera.noPerson')}
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <dt className="font-semibold">{t('dance.camera.score')}</dt>
              <dd className="text-end font-display text-xl font-bold tabular-nums" data-testid="dance-camera-score">
                {exam?.score ?? '–'}
              </dd>
              <dt className="text-muted">{t('dance.camera.arms')}</dt>
              <dd className="text-end tabular-nums">{percent((playing ? score?.armSimilarity : exam?.armSimilarity) ?? null)}</dd>
              <dt className="text-muted">{t('dance.camera.direction')}</dt>
              <dd className="text-end tabular-nums">{percent((playing ? score?.direction : exam?.direction) ?? null)}</dd>
              <dt className="text-muted">{t('dance.camera.timing')}</dt>
              <dd className="text-end" data-testid="dance-camera-timing" data-grade={timingGrade(score?.timingMs ?? null)}>
                {playing ? t(TIMING_TEXT[timingGrade(score?.timingMs ?? null)]) : '–'}
              </dd>
            </dl>
          )}
          {!playing && waiting > 0 ? (
            <p className="text-sm text-muted" data-testid="dance-camera-grading">
              {t('dance.camera.grading')}
            </p>
          ) : null}
          <p className="text-xs text-muted" data-testid="dance-camera-sound">
            {t('dance.camera.sound')}
          </p>
          <p className="text-xs text-muted" data-testid="dance-camera-reference">
            {t('dance.camera.reference')}
          </p>
        </div>
      ) : null}

      <div>
        {state === 'off' ? (
          <Button icon="camera" data-testid="dance-camera-start" onClick={() => setState('asking')}>
            {t('dance.camera.enable')}
          </Button>
        ) : state === 'on' || state === 'starting' ? (
          <Button icon="close" data-testid="dance-camera-stop" onClick={stop}>
            {t('dance.camera.disable')}
          </Button>
        ) : null}
      </div>

      <Dialog
        open={state === 'asking'}
        onClose={() => setState('off')}
        title={t('dance.camera.consent.title')}
        closeLabel={t('common.close')}
        size="sm"
        testId="dance-camera-consent"
        footer={
          <>
            <Button data-testid="dance-camera-decline" onClick={() => setState('off')}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" icon="camera" data-testid="dance-camera-agree" onClick={() => void start()}>
              {t('dance.camera.consent.agree')}
            </Button>
          </>
        }
      >
        <ul className="ms-5 flex list-disc flex-col gap-1.5 text-sm">
          <li>{t('dance.camera.consent.onDevice')}</li>
          <li>{t('dance.camera.consent.notStored')}</li>
          <li>{t('dance.camera.consent.reference')}</li>
          <li>{t('dance.camera.consent.stop')}</li>
        </ul>
      </Dialog>
    </section>
  );
}
