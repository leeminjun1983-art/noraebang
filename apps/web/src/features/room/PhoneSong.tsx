'use client';

import '@/features/player/player.css';
import { useEffect, useRef, useState } from 'react';
import { createBesideKeeper, createPlayerController, type PlayerStatus } from '@gk/youtube-player';
import { Button, Icon, Notice } from '@gk/ui';
import type { MessageKey } from '@gk/i18n';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { SHIFT, canSingOverBluetooth, shiftPhoneSong, songOnScreen, startPhoneSong, stopPhoneSong, usePhoneSong, type PhoneSongError } from '@/state/phone-song';
import { hasScreen, useRoom } from '@/state/room';
import { useSession } from '@/state/session';

const TICK_MS = 250;

const ERROR_TEXT: Record<PhoneSongError, MessageKey> = {
  'not-connected': 'mic.bt.notConnected',
  'old-screen': 'mic.bt.oldScreen',
  denied: 'mic.permissionDenied',
  microphone: 'mic.error.device',
  ended: 'mic.bt.ended',
};

const stateOf = (status: PlayerStatus) => (status === 'playing' ? 'playing' : status === 'buffering' || status === 'loading' ? 'waiting' : status === 'ended' ? 'ended' : 'stopped');

/** The song of the screen, heard from this phone: the official player, kept in step with the picture on the TV. */
function SongHere() {
  const t = useT();
  const locale = useLocale();
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const controller = createPlayerController({ container: host.current, locale });
    let keeper = createBesideKeeper();
    let loaded: string | null = null;
    let seen = 0;
    const tick = () => {
      const current = useSession.getState().queue.current;
      if ((current?.id ?? null) !== loaded) {
        loaded = current?.id ?? null;
        keeper = createBesideKeeper();
        // Made ready at once and without a sound: the screen needs a moment for its picture as well.
        controller.setSilent?.(true);
        if (current) controller.load(current.video.videoId, { startSeconds: songOnScreen()?.entryId === loaded ? songOnScreen()!.nowSec : 0 });
        else controller.stop();
        return;
      }
      if (!loaded) return;
      const screen = songOnScreen();
      const song = screen && screen.entryId === loaded ? screen : null;
      const state = controller.getState();
      if (state.status === 'error') return;
      if (song?.status === 'playing') controller.setSilent?.(false);
      if (song && song.status === 'playing' && controller.getPlaybackRate() !== song.rate) controller.setPlaybackRate(song.rate);
      const actions = keeper.step({
        now: performance.now(),
        song: { state: song?.status === 'playing' ? 'playing' : song?.status === 'buffering' ? 'waiting' : 'stopped', timeSec: song?.nowSec ?? 0 },
        player: { state: stateOf(state.status), timeSec: controller.getCurrentTime(), durationSec: controller.getDuration() },
        shiftSec: usePhoneSong.getState().shiftMs / 1000,
        fresh: song !== null && song.no !== seen,
      });
      seen = song?.no ?? seen;
      for (const action of actions) {
        if (action.type === 'play') controller.play();
        else if (action.type === 'pause') controller.pause();
        else controller.seekTo(action.toSec);
      }
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    const stopShift = usePhoneSong.subscribe((next, previous) => {
      if (next.shiftMs !== previous.shiftMs) keeper.moved();
    });
    return () => {
      clearInterval(timer);
      stopShift();
      controller.destroy();
    };
  }, [locale]);

  return (
    <div className="gk-video-frame" role="region" aria-label={t('player.region')} data-testid="phone-song-frame">
      <div ref={host} data-player-host className="absolute inset-0 h-full w-full" />
    </div>
  );
}

/** D-262 — on the remote inside the Android app: song and voice over Bluetooth, the picture on the TV. */
export function PhoneSongCard() {
  const t = useT();
  const { status, error, shiftMs } = usePhoneSong();
  const inRoom = useRoom((state) => state.phase === 'active');
  const screenOn = useRoom((state) => hasScreen(state.snapshot));
  const song = useSession((state) => state.queue.current !== null);
  // Whether the app offers it is known only in the browser.
  const [offered, setOffered] = useState(false);
  useEffect(() => setOffered(canSingOverBluetooth()), []);
  if (!offered || !inRoom) return null;

  const shift = `${shiftMs > 0 ? '+' : ''}${(shiftMs / 1000).toFixed(2)}`;
  return (
    <section className="flex flex-col gap-3 border-b border-line bg-surface p-3 md:border-x" aria-labelledby="gk-phone-song" data-testid="phone-song" data-status={status} data-error={error ?? ''}>
      <div className="flex items-center gap-2">
        <Icon name="volume" className="shrink-0 text-primary-text" />
        <h2 id="gk-phone-song" className="min-w-0 flex-1 font-display text-base font-bold">
          {t(status === 'on' ? 'mic.bt.on' : 'mic.bt.title')}
        </h2>
        {status === 'off' ? (
          <Button variant="primary" icon="mic" disabled={!screenOn} data-testid="phone-song-start" onClick={() => void startPhoneSong()}>
            {t('mic.bt.start')}
          </Button>
        ) : (
          <Button data-testid="phone-song-stop" onClick={stopPhoneSong}>
            {t('mic.bt.stop')}
          </Button>
        )}
      </div>
      {error ? (
        <Notice tone="warning" testId="phone-song-error">
          {t(ERROR_TEXT[error])}
        </Notice>
      ) : status === 'on' ? null : (
        <p className="text-sm text-muted" role="status">
          {t(status === 'starting' ? 'mic.bt.starting' : 'mic.bt.intro')}
        </p>
      )}
      {status === 'on' ? (
        <>
          {song ? <SongHere /> : null}
          <div className="flex items-center gap-2" role="group" aria-label={t('mic.bt.shift')}>
            <span className="min-w-0 flex-1 text-sm text-muted">{t('mic.bt.shift')}</span>
            <Button iconOnly icon="minus" aria-label={t('mic.bt.later')} title={t('mic.bt.later')} disabled={shiftMs <= -SHIFT.mostMs} data-testid="phone-song-later" onClick={() => shiftPhoneSong(-SHIFT.stepMs)} />
            <span className="w-12 text-center text-sm tabular-nums" role="status" data-testid="phone-song-shift">
              {shift}
            </span>
            <Button iconOnly icon="plus" aria-label={t('mic.bt.earlier')} title={t('mic.bt.earlier')} disabled={shiftMs >= SHIFT.mostMs} data-testid="phone-song-earlier" onClick={() => shiftPhoneSong(SHIFT.stepMs)} />
          </div>
        </>
      ) : null}
    </section>
  );
}
