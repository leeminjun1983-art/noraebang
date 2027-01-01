'use client';

import './tv.css';
import { useEffect, useState } from 'react';
import type { QueueEntry } from '@gk/queue';
import { Badge, Button, Icon, Notice, Panel, Spinner, useSpatialNavigation } from '@gk/ui';
import { PanelBoundary } from '@/components/PanelBoundary';
import { useT } from '@/i18n/I18nProvider';
import { LyricsPanel } from '@/features/lyrics/LyricsPanel';
import { LazyDancePanel as DancePanel } from '@/features/dance/LazyDancePanel';
import { DanceToggle, NowPlayingBar, PlayerNotices } from '@/features/player/PlayerPanel';
import { useReserverName } from '@/lib/reserver-name';
import { PlayerSurface } from '@/features/player/PlayerSurface';
import { InviteCard } from '@/features/room/InviteCard';
import { roomClosedKey, roomErrorKey } from '@/lib/room-messages';
import { RoomButton } from '@/features/room/RoomButton';
import { ConnectionBadge } from '@/features/room/RoomDialog';
import { RoomRuntime } from '@/features/room/RoomRuntime';
import { songTitle } from '@/components/SongCard';
import { AppHeader, LogoMark } from '@/shell/AppHeader';
import { useLayout } from '@/shell/layout';
import { ConnectDialog } from '@/components/ConnectDialog';
import { useConfig, useFeature } from '@/state/config';
import { useExternal } from '@/state/external';
import { useLibrary } from '@/state/library';
import { useLyrics } from '@/state/lyrics';
import { MicIncoming } from '@/features/mic/MicIncoming';
import { LiveVoice } from '@/features/score/LiveVoice';
import { ScoreShow } from '@/features/score/ScoreShow';
import { togglePlayback, usePlayer } from '@/state/player';
import { usePrefs } from '@/state/prefs';
import { useRoom } from '@/state/room';
import { screenDisplay } from '@/state/room-display';
import { advance, clearPlaybackPosition, useSession } from '@/state/session';
import { isDanceMode, useUi } from '@/state/ui';

/** How many waiting songs the TV lists; the rest is a number. */
const QUEUE_ROWS = 6;

/** Keys of TV remotes that have no name in every browser: [webOS / Tizen key code] → what it does. */
const MEDIA_KEY_CODES: Record<number, 'toggle' | 'play' | 'pause' | 'next'> = { 179: 'toggle', 10252: 'toggle', 415: 'play', 19: 'pause', 176: 'next', 10233: 'next' };
const MEDIA_KEY_NAMES: Record<string, 'toggle' | 'play' | 'pause' | 'next'> = { MediaPlayPause: 'toggle', MediaPlay: 'play', MediaPause: 'pause', MediaTrackNext: 'next' };

/** The play / pause / next buttons of a TV remote or a keyboard act on the song, wherever the focus is. */
function useMediaKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = MEDIA_KEY_NAMES[event.key] ?? MEDIA_KEY_CODES[event.keyCode];
      if (!action) return;
      const { controller } = usePlayer.getState();
      const current = useSession.getState().queue.current;
      if (!controller || !current) return;
      event.preventDefault();
      if (action === 'toggle') togglePlayback();
      else if (action === 'play') controller.play();
      else if (action === 'pause') controller.pause();
      else {
        clearPlaybackPosition();
        advance('skip', current.id);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

function FullscreenButton() {
  const t = useT();
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    setSupported(typeof document.documentElement.requestFullscreen === 'function');
    const onChange = () => setActive(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  if (!supported) return null;
  const label = active ? t('tv.exitFullscreen') : t('tv.fullscreen');
  return (
    <Button
      variant="ghost"
      data-testid="tv-fullscreen"
      // The label already says the state ("Full screen" / "Leave full screen"): no pressed state on top of it,
      // which screen readers would announce as a second, contradicting state.
      onClick={() => {
        // Refused by the browser (no permission, embedded page): the screen simply stays as it is.
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else void document.documentElement.requestFullscreen().catch(() => undefined);
      }}
    >
      {label}
    </Button>
  );
}

/** The next songs, to read from the sofa: order, title and who reserved it. */
function TvQueue() {
  const t = useT();
  const items = useSession((state) => state.queue.items);
  const reserver = useReserverName();
  const shown = items.slice(0, QUEUE_ROWS);
  const more = items.length - shown.length;
  return (
    <Panel
      title={t('player.upNext')}
      testId="tv-queue"
      className="gk-tv-queue"
      actions={
        <Badge tone={items.length > 0 ? 'primary' : 'neutral'}>
          <span data-testid="tv-queue-count" data-count={items.length}>
            {t('queue.count', { count: items.length })}
          </span>
        </Badge>
      }
    >
      {items.length === 0 ? (
        <p className="p-4 text-muted" data-testid="tv-queue-empty">
          {t('player.nothingNext')}
        </p>
      ) : (
        <ol className="flex min-h-0 flex-col gap-1.5 overflow-hidden p-3">
          {shown.map((entry: QueueEntry, index) => (
            <li key={entry.id} className="flex items-baseline gap-2" data-testid="tv-queue-item" data-entry-id={entry.id} data-video-id={entry.video.videoId}>
              <span className="w-6 shrink-0 text-end font-display font-bold tabular-nums text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate font-semibold">{songTitle(entry.video, t)}</span>
                <span className="block truncate text-sm text-muted">{t('queue.addedBy', { name: reserver(entry) })}</span>
              </span>
            </li>
          ))}
          {more > 0 ? (
            <li className="ps-8 text-sm text-muted" data-testid="tv-queue-more">
              {t('tv.moreSongs', { count: more })}
            </li>
          ) : null}
        </ol>
      )}
    </Panel>
  );
}

/** On a phone: how to get to a real TV (the QR code below is for another phone's camera). */
function HowToConnect({ primary = false }: { primary?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={primary ? 'primary' : 'secondary'} size="lg" icon="tv" data-testid="tv-how" onClick={() => setOpen(true)}>
        {t('connect.how')}
      </Button>
      <ConnectDialog kind="tv" open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The TV while it is the screen of a room. */
function TvRoom() {
  const t = useT();
  const current = useSession((state) => state.queue.current);
  const phase = useSession((state) => state.queue.phase);
  const invite = useRoom((state) => state.snapshot?.invite ?? null);
  const members = useRoom((state) => state.snapshot?.members.length ?? 0);
  const lyricsOn = useFeature('lyrics');
  const danceOn = useFeature('danceCoach');
  const phone = useLayout('phone');
  const dancing = useUi(isDanceMode) && danceOn && current !== null;
  const blocked = usePlayer((store) => store.state.status === 'blocked');

  // Playback has to be started by hand on this TV: put the focus on that button.
  useEffect(() => {
    // No page scroll for it: the notice already fits on screen under the video (see tv.css).
    if (blocked) document.querySelector<HTMLElement>('[data-testid="tap-to-play"]')?.focus({ preventScroll: true });
  }, [blocked]);

  return (
    <>
      <header className="gk-tv-bar" data-testid="tv-bar">
        <LogoMark className="h-9 w-9 shrink-0" />
        {/* Stays in place as the spacer when the name itself has no room (as in the app header). */}
        <p className="min-w-0 flex-1 truncate font-display text-lg font-bold">
          <span className="max-[479px]:sr-only">{t('app.name')}</span>
        </p>
        <ConnectionBadge />
        {/* A narrow window has no room for it: the room button next to it counts the people too. */}
        <span className="text-sm text-muted max-sm:sr-only" data-testid="tv-members" data-count={members}>
          {t('room.memberCount', { count: members })}
        </span>
        <FullscreenButton />
        <RoomButton kind="tv" />
      </header>
      <main id="main" className="gk-tv-room" data-dance={dancing ? 'on' : 'off'}>
        <h1 className="sr-only">{t('tv.title')}</h1>
        <div className="gk-tv-main">
          {current ? (
            <>
              <PlayerSurface entry={current} />
              <NowPlayingBar entry={current}>
                <DanceToggle />
              </NowPlayingBar>
              <div className="gk-tv-notices" data-testid="tv-notices">
                <PlayerNotices entry={current} />
              </div>
              {lyricsOn ? (
                <div className="gk-tv-lyrics">
                  <PanelBoundary name="lyrics">
                    <LyricsPanel />
                  </PanelBoundary>
                </div>
              ) : null}
            </>
          ) : (
            <div className="gk-tv-waiting" data-testid="tv-waiting">
              <p className="font-display text-3xl font-bold">{phase === 'finished' ? t('player.finished.title') : t('tv.waiting')}</p>
              {invite ? <InviteCard invite={invite} layout="row" className="[&_[data-testid=room-qr]]:w-72" /> : null}
              {phone ? <HowToConnect /> : null}
            </div>
          )}
        </div>
        <aside className="gk-tv-side" aria-label={t('nav.queue')}>
          <MicIncoming className="shrink-0" />
          {current ? <LiveVoice className="shrink-0" /> : null}
          {/* Dance mode (work order §14.1): the character has the side column; the video is never covered. */}
          {dancing ? <DancePanel compact className="gk-tv-dance" /> : null}
          <TvQueue />
          {/* While a song plays the invitation stays in sight for people who arrive later: small, below the next songs (D-247). */}
          {current && invite && !dancing ? (
            <Panel className="shrink-0 p-2.5" testId="tv-invite">
              <InviteCard invite={invite} layout="compact" />
            </Panel>
          ) : null}
        </aside>
      </main>
    </>
  );
}

/** Before there is a room: one big button (a press on the TV is also what lets the video start with sound later). */
function TvStart() {
  const t = useT();
  const enabled = useFeature('rooms');
  const configSettled = useConfig((state) => state.status !== 'loading');
  const phase = useRoom((state) => state.phase);
  const connection = useRoom((state) => state.connection);
  const closedReason = useRoom((state) => state.closedReason);
  const failure = useRoom((state) => state.failure);
  // The button is in the page before its script runs (and already has the focus): say when a press counts.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const start = () => {
    const room = useRoom.getState();
    // A place in a room that cannot be reached any more is given up for the new room.
    if (room.phase === 'starting') room.forget();
    const { prefs } = usePrefs.getState();
    void room.create({ name: prefs.nickname || t('room.screen'), device: 'screen', display: screenDisplay() });
  };

  const resuming = phase === 'starting' && connection !== null;

  // This page opened on a phone: nobody can scan the code of the phone in their hand, so say where
  // it belongs first. A room this phone already has (coming back, ended, failed) is handled below.
  const phone = useLayout('phone');
  const [useAnyway, setUseAnyway] = useState(false);
  if (phone && !useAnyway && phase === 'idle' && !closedReason && !failure && !(configSettled && !enabled)) {
    return (
      <>
        <AppHeader />
        <main id="main" className="gk-tv-start [&:lang(ko)]:[word-break:keep-all]" data-testid="tv-on-phone">
          <Icon name="tv" size={64} className="text-primary-text" />
          <h1 className="font-display text-3xl font-bold">{t('connect.phone.title')}</h1>
          <p className="text-lg text-muted">{t('connect.phone.body')}</p>
          <HowToConnect primary />
          <Button size="lg" data-testid="tv-use-phone" onClick={() => setUseAnyway(true)}>
            {t('connect.phone.useAnyway')}
          </Button>
        </main>
      </>
    );
  }
  return (
    <>
      <AppHeader />
      <main id="main" className="gk-tv-start" data-testid="tv-start" data-ready={ready ? 'true' : 'false'}>
        <h1 className="font-display text-4xl font-bold">{t('tv.title')}</h1>
        <p className="max-w-2xl text-lg text-muted">{t('tv.hint')}</p>
        {configSettled && !enabled ? (
          <Notice tone="info" testId="rooms-disabled">
            {t('error.featureDisabled')}
          </Notice>
        ) : (
          <>
            {closedReason ? (
              <Notice tone="info" testId="room-closed">
                <span data-reason={closedReason}>{t(roomClosedKey(closedReason))}</span>
              </Notice>
            ) : null}
            {failure ? (
              <Notice tone="danger" testId="room-failure">
                <span data-code={failure}>{t(roomErrorKey(failure))}</span>
              </Notice>
            ) : null}
            {resuming ? <Spinner label={connection === 'connecting' ? t('room.connecting') : t('room.reconnecting')} /> : null}
            {closedReason === 'replaced' ? (
              <Button size="xl" data-testid="room-reconnect" onClick={() => useRoom.getState().resume()}>
                {t('room.reconnectHere')}
              </Button>
            ) : null}
            <Button variant="primary" size="xl" icon="tv" autoFocus disabled={phase === 'starting' && !resuming} data-testid="tv-start-button" onClick={start}>
              {resuming ? t('tv.startNew') : t('tv.start')}
            </Button>
            <p className="text-muted">{t('tv.pressToStart')}</p>
          </>
        )}
      </main>
    </>
  );
}

/**
 * M07 TV mode (work order §9.1): the big screen of a room. It shows the video, the lyrics, the
 * QR code and the code to join, and the next songs; phones do the searching and reserving.
 * Every control can be reached with the arrow keys of a TV remote.
 */
export function TvScreen() {
  const phase = useRoom((state) => state.phase);
  const playing = useSession((state) => state.queue.current !== null);
  const lyricsOn = useFeature('lyrics');
  const lyricsReady = useLyrics((state) => state.status === 'ready');
  // A message under the video needs room (see tv.css): autoplay blocked, a refused video, or the song opened on YouTube.
  const playerNotice = usePlayer((store) => store.state.status === 'blocked' || store.state.status === 'error');
  const currentId = useSession((state) => state.queue.current?.id ?? null);
  // Only the song on screen counts (as in PlayerNotices): an older YouTube hand-over never shrinks the video.
  const externalNotice = useExternal((store) => store.active !== null && store.active.entryId === currentId);
  const notice = phase === 'active' && playing && (playerNotice || externalNotice);

  useSpatialNavigation(true);
  useMediaKeys();

  useEffect(() => {
    // Larger type and an always-visible focus ring (see the global styles).
    document.documentElement.setAttribute('data-device', 'tv');
    useLibrary.getState().hydrate();
    const room = useRoom.getState();
    // The TV was reloaded or switched back on: it is the screen of its room again.
    if (room.init('tv')) room.resume();
    return () => document.documentElement.removeAttribute('data-device');
  }, []);

  return (
    <div
      className="gk-app gk-tv"
      // Browsers without overflow:clip (older TV browsers) can still scroll the screen box when the
      // focus moves; put it straight back so the video never slides off the top.
      onScroll={(event) => {
        if (event.currentTarget === event.target && event.currentTarget.scrollTop !== 0 && getComputedStyle(event.currentTarget).overflowY !== 'visible') event.currentTarget.scrollTop = 0;
      }}
      data-testid="tv" data-room={phase} data-lyrics={lyricsOn && playing && lyricsReady ? 'on' : 'off'} data-notice={notice ? 'on' : 'off'}>
      <RoomRuntime kind="tv" />
      {phase === 'active' ? <TvRoom /> : <TvStart />}
      <ScoreShow />
    </div>
  );
}
