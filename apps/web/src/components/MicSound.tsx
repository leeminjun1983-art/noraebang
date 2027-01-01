'use client';

import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@gk/i18n';
import { Button, Notice, Segmented } from '@gk/ui';
import { MIC_ECHOES, MIC_TONES } from '@gk/user-prefs';
import { useT } from '@/i18n/I18nProvider';
import { openMicrophone, senderSupport, useMic } from '@/state/microphone';
import { MicHold } from './MicHold';
import { usePrefs } from '@/state/prefs';
import { createMicTest, MIC_TEST_IDLE, type MicTest, type MicTestProblem } from '@/lib/voice-audio';

const PROBLEM_TEXT: Record<MicTestProblem, MessageKey> = {
  denied: 'mic.permissionDenied',
  'no-device': 'mic.error.noDevice',
  device: 'mic.error.device',
  quiet: 'mic.test.quiet',
  unavailable: 'mic.test.unavailable',
};

/**
 * D-249 — how this phone's microphone sounds: echo, voice tone, and a test to hear them before
 * singing. Kept in this browser, so every phone in the room sounds the way its owner set it.
 */
export function MicSound() {
  const t = useT();
  const sound = usePrefs((store) => store.prefs.mic);
  const updateMic = usePrefs((store) => store.updateMic);
  const status = useMic((store) => store.sender.status);
  const plainOnly = useMic((store) => store.plainOnly);
  const [state, setState] = useState(MIC_TEST_IDLE);
  const [supported, setSupported] = useState(true);
  const test = useRef<MicTest | null>(null);
  const live = status === 'requesting' || status === 'connecting' || status === 'connected';

  useEffect(() => setSupported(senderSupport().supported), []);
  useEffect(() => {
    test.current?.setSound(sound);
  }, [sound]);
  // The microphone is given back when this closes, or when it goes on for the screen.
  useEffect(() => {
    if (live) setState(MIC_TEST_IDLE);
    return () => {
      test.current?.dispose();
      test.current = null;
    };
  }, [live]);

  const record = () => {
    test.current ??= createMicTest(openMicrophone, sound, setState);
    void test.current.record();
  };
  const recording = state.status === 'recording';
  const heard = state.status === 'ready' || state.status === 'playing';

  return (
    <div className="flex flex-col gap-4" data-testid="mic-sound" data-echo={sound.echo} data-tone={sound.tone}>
      {live ? (
        <Notice tone="info" quiet testId="mic-sound-live">
          {t('mic.test.live')}
        </Notice>
      ) : !supported ? (
        <p className="text-sm text-muted">{t('mic.test.unavailable')}</p>
      ) : (
        <div className="flex flex-col gap-3 rounded-skin-md border border-line bg-surface-alt p-3" data-testid="mic-test" data-status={state.status}>
          <p className="text-sm text-muted">{t('mic.test.hint')}</p>
          {recording ? (
            <div className="flex flex-col gap-2">
              <p className="font-semibold" role="status">
                {t('mic.test.recording', { seconds: state.secondsLeft })}
              </p>
              <div className="h-3 overflow-hidden rounded-skin-pill bg-surface" aria-hidden="true">
                <div className="h-full origin-left bg-primary transition-transform duration-fast rtl:origin-right" style={{ transform: `scaleX(${Math.sqrt(state.level)})` }} data-testid="mic-test-level" />
              </div>
            </div>
          ) : null}
          {state.problem ? (
            <Notice tone="warning" testId="mic-test-problem">
              <span data-problem={state.problem}>{t(PROBLEM_TEXT[state.problem])}</span>
            </Notice>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {recording ? (
              <Button variant="primary" icon="check" data-testid="mic-test-finish" onClick={() => test.current?.finish()}>
                {t('mic.test.finish')}
              </Button>
            ) : (
              <>
                {heard ? (
                  state.status === 'playing' ? (
                    <Button variant="primary" icon="pause" data-testid="mic-test-stop" onClick={() => test.current?.stop()}>
                      {t('mic.test.stop')}
                    </Button>
                  ) : (
                    <Button variant="primary" icon="play" data-testid="mic-test-play" onClick={() => test.current?.play()}>
                      {t('mic.test.play')}
                    </Button>
                  )
                ) : null}
                <Button variant={heard ? 'secondary' : 'primary'} icon="mic" disabled={state.status === 'starting'} data-testid="mic-test-record" onClick={record}>
                  {heard ? t('mic.test.again') : t('mic.test.record')}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {plainOnly ? (
        <Notice tone="warning" testId="mic-sound-plain">
          {t('mic.sound.plainOnly')}
        </Notice>
      ) : null}

      <MicHold testId="mic-sound-hold" />
      <div className="flex flex-col gap-2">
        <p className="font-semibold">{t('mic.echo')}</p>
        <Segmented label={t('mic.echo')} value={sound.echo} options={MIC_ECHOES.map((value) => ({ value, label: t(`mic.echo.${value}`) }))} onChange={(echo) => updateMic({ echo })} testId="mic-echo" />
        {sound.echo === 'hall' || sound.echo === 'hallLoud' ? (
          <p className="text-sm text-muted" data-testid="mic-echo-hall">
            {t('mic.echo.hall.hint')}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <p className="font-semibold">{t('mic.tone')}</p>
        <Segmented label={t('mic.tone')} value={sound.tone} options={MIC_TONES.map((value) => ({ value, label: t(`mic.tone.${value}`) }))} onChange={(tone) => updateMic({ tone })} testId="mic-tone" />
        <p className="text-sm text-muted">{t('mic.tone.delay')}</p>
      </div>
      <p className="text-sm text-muted">{t('mic.sound.ownPhone')}</p>
    </div>
  );
}
