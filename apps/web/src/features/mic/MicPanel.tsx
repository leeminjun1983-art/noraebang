'use client';

import { useEffect, useState } from 'react';
import type { MicSenderError, MicSenderState } from '@gk/microphone';
import type { MessageKey } from '@gk/i18n';
import { Badge, Button, Dialog, Icon, Notice } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { measureMicDelay, readSenderState, setMicMuted, startMic, stopMic, useMic } from '@/state/microphone';
import { usePhoneSong } from '@/state/phone-song';
import { hasScreen, useRoom } from '@/state/room';
import { usePrefs } from '@/state/prefs';
import { useUi } from '@/state/ui';
import { MicSound } from '@/components/MicSound';

const PANEL_ID = 'gk-mic-panel';

/** Next to the playback controls of the remote: shows whether the microphone is on, and leads to its card. */
export function MicButton({ withLabel }: { withLabel?: boolean }) {
  const t = useT();
  const enabled = useFeature('microphone');
  const status = useMic((store) => store.sender.status);
  const muted = useMic((store) => store.sender.muted);
  const elsewhere = usePhoneSong((store) => store.status !== 'off');
  if (!enabled || elsewhere) return null;
  const on = status === 'connected' && !muted;
  const label = `${t('mic.title')}: ${status === 'connected' && muted ? t('mic.muted') : t(STATUS_TEXT[status])}`;
  return (
    <Button
      variant={withLabel ? 'secondary' : 'ghost'}
      icon={on ? 'mic' : 'micOff'}
      iconOnly={!withLabel}
      pressed={status === 'connected'}
      aria-label={label}
      title={label}
      data-testid="open-mic"
      data-status={status}
      onClick={() => {
        useUi.getState().show('queue');
        requestAnimationFrame(() => document.getElementById(PANEL_ID)?.scrollIntoView({ block: 'center' }));
      }}
    >
      {withLabel ? t('mic.title') : null}
    </Button>
  );
}

const ERROR_TEXT: Record<Exclude<MicSenderError, 'unsupported'>, MessageKey> = {
  denied: 'mic.permissionDenied',
  'no-device': 'mic.error.noDevice',
  device: 'mic.error.device',
  'no-screen': 'mic.noScreen',
  connection: 'mic.error.connection',
  timeout: 'mic.error.timeout',
  busy: 'mic.error.busy',
  ended: 'mic.error.ended',
};

const STATUS_TEXT: Record<MicSenderState['status'], MessageKey> = {
  idle: 'mic.status.idle',
  requesting: 'mic.status.requesting',
  connecting: 'mic.status.connecting',
  connected: 'mic.status.connected',
  failed: 'mic.status.failed',
};

/** Measured delay with its grade; a large delay is said in words, not only in a number (work order §11). */
function Latency({ state }: { state: MicSenderState }) {
  const t = useT();
  if (state.status !== 'connected') return null;
  if (state.latencyMs === null || state.grade === null) {
    return (
      <p className="text-sm text-muted" data-testid="mic-latency" data-grade="unknown">
        {t('mic.latency.measuring')}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm" data-testid="mic-latency" data-grade={state.grade} data-ms={state.latencyMs}>
        <span className="font-semibold">{t('mic.latency', { ms: state.latencyMs })}</span>
        {' · '}
        <span className={state.grade === 'good' ? 'text-success' : state.grade === 'fair' ? 'text-warning' : 'text-danger'}>{t(`mic.latency.${state.grade}`)}</span>
      </p>
      <p className="text-xs text-muted">{t('mic.latency.note')}</p>
      {state.grade === 'poor' ? (
        <Notice tone="warning" testId="mic-latency-poor">
          {t('mic.notRealtime')}
        </Notice>
      ) : null}
    </div>
  );
}

const inAndroidApp = () => 'NoraebangNative' in window;

/** D-252 — the delay as this phone hears it: one press, a few tones from the screen. */
function HeardDelay({ muted }: { muted: boolean }) {
  const t = useT();
  const heard = useMic((store) => store.heard);
  const running = heard.status === 'running';
  return (
    <div className="flex flex-col items-start gap-2" data-testid="mic-heard" data-status={heard.status} data-ms={heard.status === 'done' ? (heard.ms ?? '') : ''}>
      <Button icon="mic" disabled={muted || running} data-testid="mic-measure" onClick={() => void measureMicDelay()}>
        {running ? t('mic.measure.running') : t('mic.measure')}
      </Button>
      <p className="text-sm" role="status">
        {heard.status !== 'done' ? <span className="text-muted">{t('mic.measure.hint')}</span> : heard.ms === null ? <span className="text-warning">{t('mic.measure.failed')}</span> : <span className="font-semibold">{t('mic.measure.result', { ms: heard.ms })}</span>}
      </p>
      {heard.status === 'done' && heard.before !== null ? (
        <p className="text-sm text-muted" data-testid="mic-measure-before">
          {t('mic.measure.before', { ms: heard.before })}
        </p>
      ) : null}
    </div>
  );
}

/**
 * M09 — the phone's microphone card on the remote (work order §11): permission, on / off,
 * connection status, measured delay, the howling warning — and, when it cannot work, why, with
 * karaoke carrying on as before.
 */
export function MicPanel() {
  const t = useT();
  // Once the real delay was heard, the estimate beside it would only contradict it (D-252).
  const measured = useMic((store) => store.heard.status === 'done' && store.heard.ms !== null);
  const enabled = useFeature('microphone');
  const state = useMic((store) => store.sender);
  const inRoom = useRoom((store) => store.phase === 'active');
  const screenOn = useRoom((store) => hasScreen(store.snapshot));
  const online = useRoom((store) => store.connection === 'online');
  const [confirming, setConfirming] = useState(false);
  const [tuning, setTuning] = useState(false);
  const sound = usePrefs((store) => store.prefs.mic);
  // The voice goes over Bluetooth (D-262): this microphone rests.
  const elsewhere = usePhoneSong((store) => store.status !== 'off');

  // Whether this browser can do it at all is known only in the browser.
  useEffect(() => {
    if (enabled) readSenderState();
  }, [enabled]);

  if (!enabled || !inRoom || elsewhere) return null;

  const live = state.status === 'requesting' || state.status === 'connecting' || state.status === 'connected';
  const unsupported = state.error === 'unsupported';

  return (
    <section id={PANEL_ID} className="mb-2 flex flex-col gap-3 rounded-skin-lg border border-line bg-surface p-3 max-md:mx-3 max-md:mt-3" aria-labelledby="gk-mic-title" data-testid="mic-panel" data-status={state.status} data-error={state.error ?? ''}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name={live && !state.muted ? 'mic' : 'micOff'} className="shrink-0 text-primary-text" />
        <h2 id="gk-mic-title" className="font-display text-base font-bold">
          {t('mic.title')}
        </h2>
        <Badge tone="warning">{t('mic.experimental')}</Badge>
        <span className="ms-auto text-sm text-muted" role="status" data-testid="mic-status" data-status={state.status}>
          {state.status === 'connected' && state.muted ? t('mic.muted') : t(STATUS_TEXT[state.status])}
        </span>
      </div>

      {unsupported ? (
        // Work order §11: an environment that cannot do it is told so; nothing else on the remote changes.
        <Notice tone="info" quiet testId="mic-unsupported">
          <span data-reason={state.unsupported ?? ''}>{state.unsupported === 'insecure' ? t('mic.unsupported.insecure') : t('mic.unsupported')}</span>
        </Notice>
      ) : (
        <>
          {!live ? <p className="text-sm text-muted">{t('mic.intro')}</p> : null}

          {state.status === 'failed' && state.error ? (
            <Notice tone="warning" testId="mic-failed" title={t('mic.failedFallback')}>
              <span data-error={state.error}>{t(ERROR_TEXT[state.error as Exclude<MicSenderError, 'unsupported'>])}</span>
            </Notice>
          ) : state.status === 'idle' && state.error === 'ended' ? (
            <Notice tone="info" testId="mic-ended">
              {t('mic.error.ended')}
            </Notice>
          ) : null}

          {live ? (
            <>
              {/* Shown the whole time the microphone is on. */}
              <Notice tone="warning" quiet testId="mic-feedback-warning">
                {t('mic.feedbackWarning')}
              </Notice>
              {/* The Android app (D-256) shows its own, measured delay and its own button below the page. */}
              <div className={inAndroidApp() ? 'hidden' : 'flex flex-col gap-3'}>
                {measured ? null : <Latency state={state} />}
                {state.status === 'connected' ? <HeardDelay muted={state.muted} /> : null}
              </div>
            </>
          ) : null}

          {!screenOn || !online ? (
            <p className="text-sm text-muted" data-testid="mic-no-screen">
              {t('mic.noScreen')}
            </p>
          ) : null}

          <p className="text-sm text-muted" data-testid="mic-hold">
            {t('mic.hold')}
          </p>

          <div className="flex flex-wrap gap-2">
            {live ? (
              <>
                <Button variant="primary" icon="micOff" data-testid="mic-off" onClick={stopMic}>
                  {t('mic.disable')}
                </Button>
                <Button icon={state.muted ? 'mic' : 'micOff'} pressed={state.muted} data-testid="mic-mute" onClick={() => setMicMuted(!state.muted)}>
                  {state.muted ? t('mic.unmute') : t('mic.mute')}
                </Button>
              </>
            ) : (
              <Button variant="primary" icon="mic" disabled={!screenOn || !online} data-testid="mic-on" onClick={() => setConfirming(true)}>
                {t('mic.enable')}
              </Button>
            )}
            <Button icon="settings" data-testid="mic-sound-open" onClick={() => setTuning(true)}>
              {t('mic.sound.title')}
            </Button>
          </div>
          <p className="text-sm text-muted" data-testid="mic-sound-now">
            {`${t('mic.echo')}: ${t(`mic.echo.${sound.echo}`)} · ${t('mic.tone')}: ${t(`mic.tone.${sound.tone}`)}`}
          </p>
        </>
      )}

      <Dialog open={tuning} onClose={() => setTuning(false)} title={t('mic.sound.title')} closeLabel={t('common.close')} variant="sheet" size="md" testId="mic-sound-dialog">
        <MicSound />
      </Dialog>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('mic.confirm.title')}
        closeLabel={t('common.close')}
        variant="sheet"
        size="md"
        testId="mic-confirm"
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
            <Button
              variant="primary"
              icon="mic"
              data-testid="mic-confirm-start"
              data-autofocus
              onClick={() => {
                setConfirming(false);
                void startMic();
              }}
            >
              {t('mic.confirm.start')}
            </Button>
          </>
        }
      >
        <ul className="flex flex-col gap-3">
          <li className="flex gap-2" data-testid="mic-confirm-feedback">
            <Icon name="alert" className="mt-0.5 shrink-0 text-warning" />
            <span>{t('mic.feedbackWarning')}</span>
          </li>
          <li className="flex gap-2" data-testid="mic-confirm-delay">
            <Icon name="info" className="mt-0.5 shrink-0 text-primary-text" />
            <span>{t('mic.notRealtime')}</span>
          </li>
          <li className="flex gap-2">
            <Icon name="mic" className="mt-0.5 shrink-0 text-primary-text" />
            <span>{t('mic.permission')}</span>
          </li>
        </ul>
      </Dialog>
    </section>
  );
}
