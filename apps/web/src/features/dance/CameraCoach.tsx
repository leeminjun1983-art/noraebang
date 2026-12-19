'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DANCE_ERRORS, PoseScorer, type DanceErrorCode, type PracticeScore, type Pose } from '@gk/dance-coach';
import { Badge, Button, Dialog, Notice, Spinner } from '@gk/ui';
import type { MessageKey } from '@gk/i18n';
import { useT } from '@/i18n/I18nProvider';
import { reportError } from '@/lib/report-error';
import { useConfig } from '@/state/config';
import { loadPoseEngine, type PoseEngine } from './pose-engine';

type CameraState = 'off' | 'asking' | 'starting' | 'on';

const ANALYSE_EVERY_MS = 100;
const SCORE_EVERY_MS = 500;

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
  playing: boolean;
}

/**
 * §16 — optional, experimental: compare the dancer in front of the camera with the coach.
 * The camera is asked for only after the dancer agreed in the dialog (every time; the answer is
 * not remembered). The picture is analysed on this device and neither stored nor sent anywhere;
 * the numbers are a hint. When anything fails, the dance coach itself goes on as before.
 */
export function CameraCoach({ poseAt, beat, beatsPerSecond, playing }: CameraCoachProps) {
  const t = useT();
  const modelPath = useConfig((state) => state.config.dance.cameraModelPath);
  const [state, setState] = useState<CameraState>('off');
  const [error, setError] = useState<DanceErrorCode | null>(null);
  const [score, setScore] = useState<PracticeScore | null>(null);
  const [frames, setFrames] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const engine = useRef<PoseEngine | null>(null);
  const run = useRef(0);
  const live = useRef({ poseAt, beat, beatsPerSecond, playing });
  live.current = { poseAt, beat, beatsPerSecond, playing };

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
    setFrames(0);
  }, []);

  useEffect(() => stop, [stop]);

  const fail = (code: DanceErrorCode, cause?: unknown) => {
    stop();
    setError(code);
    if (code === DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE) reportError(cause instanceof Error ? cause : new Error('pose engine failed'), { module: 'M12', code, level: 'warn' });
  };

  const start = async () => {
    setError(null);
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
    setState('on');

    const scorer = new PoseScorer({ poseAt: (at) => live.current.poseAt(at) });
    let analysed = 0;
    let lastScore = 0;
    let broken = 0;
    const timer = setInterval(() => {
      if (run.current !== id) {
        clearInterval(timer);
        return;
      }
      const now = performance.now();
      // Only while the song plays: a paused coach has nothing to compare with.
      if (live.current.playing && element.readyState >= 2 && element.videoWidth > 0 && !document.hidden) {
        try {
          scorer.setAspect(element.videoWidth / element.videoHeight);
          const landmarks = engine.current?.detect(element, now) ?? null;
          scorer.push({ atMs: now, beat: live.current.beat(), beatsPerSecond: live.current.beatsPerSecond(), landmarks });
          analysed += 1;
          broken = 0;
        } catch (cause) {
          broken += 1;
          if (broken >= 10) {
            clearInterval(timer);
            fail(DANCE_ERRORS.DANCE_ANALYSIS_UNAVAILABLE, cause);
            return;
          }
        }
      }
      if (now - lastScore >= SCORE_EVERY_MS) {
        lastScore = now;
        setScore(live.current.playing ? scorer.score() : null);
        setFrames(analysed);
      }
    }, ANALYSE_EVERY_MS);
  };

  const timing = (ms: number | null): string => {
    if (ms === null) return '–';
    if (Math.abs(ms) < 100) return t('dance.camera.timing.good');
    const seconds = (Math.abs(ms) / 1000).toFixed(1);
    return ms > 0 ? t('dance.camera.timing.late', { seconds }) : t('dance.camera.timing.early', { seconds });
  };

  return (
    <section className="flex flex-col gap-2" aria-label={t('dance.camera.title')} data-testid="dance-camera" data-state={state} data-frames={frames} data-score={score?.score ?? ''} data-person={score ? score.personVisible : ''}>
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
      {state === 'starting' ? <Spinner label={t('dance.camera.starting')} /> : null}

      {/* Mirrored by CSS only, like a mirror on the wall; the analysed frame is the camera's own. */}
      <div className={state === 'on' ? 'gk-dance-camera' : 'hidden'}>
        <video ref={video} muted playsInline className="gk-dance-camera-video" data-testid="dance-camera-video" aria-label={t('dance.camera.preview')} />
      </div>
      {state === 'on' ? (
        <div className="flex flex-col gap-1.5" data-testid="dance-camera-result">
          {!playing ? (
            <p className="text-sm text-muted">{t('dance.camera.paused')}</p>
          ) : score && !score.personVisible ? (
            <p className="text-sm text-muted" data-testid="dance-camera-nobody">
              {t('dance.camera.noPerson')}
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <dt className="font-semibold">{t('dance.camera.score')}</dt>
              <dd className="text-end font-display text-xl font-bold tabular-nums" data-testid="dance-camera-score">
                {score?.score ?? '–'}
              </dd>
              <dt className="text-muted">{t('dance.camera.arms')}</dt>
              <dd className="text-end tabular-nums">{percent(score?.armSimilarity ?? null)}</dd>
              <dt className="text-muted">{t('dance.camera.direction')}</dt>
              <dd className="text-end tabular-nums">{percent(score?.direction ?? null)}</dd>
              <dt className="text-muted">{t('dance.camera.timing')}</dt>
              <dd className="text-end">{timing(score?.timingMs ?? null)}</dd>
            </dl>
          )}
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
