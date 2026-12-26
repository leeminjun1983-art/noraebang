'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LAYOUT_HEIGHTS, matchesLayout, usePublishedHeight } from '@/shell/layout';
import { QUEUE_ERRORS, type QueueEntry } from '@gk/queue';
import { formatDuration, youtubeWatchUrl, type Video } from '@gk/shared-types';
import { Button, EmptyState, Icon, Notice, Panel, cn, toast } from '@gk/ui';
import { PLAYER_ERRORS, isVideoRefused, type PlayerErrorCode, type PlayerErrorInfo } from '@gk/youtube-player';
import type { MessageKey } from '@gk/i18n';
import { useT } from '@/i18n/I18nProvider';
import { roomErrorKey } from '@/lib/room-messages';
import { FavoriteButton, Thumbnail, songTitle } from '@/components/SongCard';
import { useLocale } from '@/i18n/I18nProvider';
import { reportError } from '@/lib/report-error';
import { useReserverName } from '@/lib/reserver-name';
import { togglePlayback, usePlayer } from '@/state/player';
import { useRoom } from '@/state/room';
import { advance, clearPlaybackPosition, playingEntry, SESSION_ERRORS, type SessionResult, useSession } from '@/state/session';
import { useFeature, useSearchCountry } from '@/state/config';
import { useSearch } from '@/state/search';
import { playNow } from '@/state/session';
import { announceSkipped } from './undo-skip';
import { isDanceMode, openSearch, useUi } from '@/state/ui';
import { extendExternal, externalRemaining, startExternal, stopExternal, useExternal, type ExternalPlayback } from '@/state/external';
import { PlayerSurface } from './PlayerSurface';

const SKIP_AFTER_SECONDS = 5;

const ERROR_TEXT: Record<PlayerErrorCode, MessageKey> = {
  [PLAYER_ERRORS.PLAYER_API_LOAD_FAILED]: 'player.error.apiLoad',
  [PLAYER_ERRORS.PLAYER_VIDEO_NOT_FOUND]: 'player.error.notFound',
  [PLAYER_ERRORS.PLAYER_EMBED_BLOCKED]: 'player.error.embedBlocked',
  [PLAYER_ERRORS.PLAYER_INVALID_VIDEO]: 'player.error.invalid',
  [PLAYER_ERRORS.PLAYER_PLAYBACK_ERROR]: 'player.error.html5',
  [PLAYER_ERRORS.PLAYER_CONFIG_ERROR]: 'player.error.config',
  [PLAYER_ERRORS.PLAYER_UNKNOWN_ERROR]: 'player.error.unknown',
};

function skipSong(entry: QueueEntry, reason: 'skip' | 'error' | 'ended'): SessionResult {
  clearPlaybackPosition();
  const result = advance(reason, entry.id);
  if (result.ok) stopExternal();
  return result;
}

const YOUTUBE_LINK = 'gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-pill px-4 font-semibold';

/**
 * The song is being sung on YouTube itself (see state/external.ts). This page waits: it shows
 * the estimated time left, keeps taking reservations, and plays the next reserved song once the
 * estimate has run out and the page is on screen again — never while it is hidden behind
 * YouTube, where two songs would sound at once.
 */
function ExternalNotice({ entry, external }: { entry: QueueEntry; external: ExternalPlayback }) {
  const t = useT();
  const mayControl = useRoom((state) => state.rights.playback);
  const [now, setNow] = useState(() => Date.now());
  const done = useRef(false);
  const remaining = externalRemaining(external, now);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 1000);
    // Coming back from YouTube: timers of a hidden page run late or not at all.
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, []);

  useEffect(() => {
    if (remaining === null || remaining > 0 || done.current || document.visibilityState !== 'visible') return;
    // In a room the next song is the server's decision: without a connection, the next tick tries again.
    if (skipSong(entry, 'ended').ok) done.current = true;
  }, [remaining, entry, now]);

  return (
    <Notice
      tone="info"
      title={t('player.external.status')}
      testId="player-external"
      className="m-2"
      action={
        <>
          {mayControl ? (
            <Button variant="primary" icon="next" data-testid="player-external-done" onClick={() => skipSong(entry, 'ended')}>
              {t('player.external.done')}
            </Button>
          ) : null}
          {mayControl && remaining !== null ? (
            <Button data-testid="player-external-more" onClick={() => { extendExternal(); setNow(Date.now()); }}>
              {t('player.external.more')}
            </Button>
          ) : null}
          <a href={youtubeWatchUrl(entry.video.videoId)} target="_blank" rel="noopener noreferrer" className={`${YOUTUBE_LINK} border border-line bg-surface-alt text-fg hover:border-primary-text`} data-testid="player-external-open">
            <Icon name="external" />
            {t('player.error.openOnYouTube')}
          </a>
        </>
      }
    >
      <p>{t('player.external.body')}</p>
      {remaining !== null ? (
        <p className="font-semibold text-fg" data-testid="player-external-remaining" data-seconds={Math.ceil(remaining)} aria-live="off">
          {t('player.external.remaining', { time: formatDuration(Math.ceil(remaining)) })}
        </p>
      ) : null}
    </Notice>
  );
}

const MAX_ALTERNATIVES = 3;

/**
 * Other videos of the search the refused video came from, best first: not the refused video, not
 * one known to be refused here, and not from the same channel (a channel that blocks playback on
 * other websites usually does so for all its videos).
 */
function alternativesFor(entry: QueueEntry, results: readonly Video[]): Video[] {
  const failed = results.find((video) => video.videoId === entry.video.videoId);
  if (!failed) return [];
  return results.filter((video) => video.videoId !== failed.videoId && video.playback !== 'blocked' && video.playback !== 'suspect' && (!failed.channelId || video.channelId !== failed.channelId)).slice(0, MAX_ALTERNATIVES);
}

/**
 * The official player refused the video: show videos that can be played instead. They come from
 * the search results already on this device (no extra search is made); when the song did not come
 * from a search, one button starts a search for it. YouTube's restriction is never worked around.
 */
function Alternatives({ entry }: { entry: QueueEntry }) {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const results = useSearch((state) => state.results);
  const searchOn = useFeature('search');
  const mayPlayNow = useRoom((state) => state.rights.playNow);
  const alternatives = alternativesFor(entry, results);
  const query = [entry.video.artist, entry.video.songTitle].filter(Boolean).join(' ').trim() || entry.video.title.trim();

  if (alternatives.length === 0) {
    if (!searchOn || !query) return null;
    return (
      <Button
        icon="search"
        data-testid="player-alt-find"
        onClick={() => {
          openSearch();
          void useSearch.getState().search(query, country);
        }}
      >
        {t('player.alt.find')}
      </Button>
    );
  }
  return (
    <div className="gk-player-alternatives mt-2 flex w-full flex-col gap-2" data-testid="player-alternatives">
      <p className="text-sm font-semibold">{t('player.alt.title')}</p>
      <ul className="flex flex-col gap-2">
        {alternatives.map((video) => (
          <li key={video.videoId} className="flex items-center gap-2 rounded-skin-md border border-line bg-surface p-2" data-testid="player-alternative" data-video-id={video.videoId}>
            <Thumbnail videoId={video.videoId} className="w-20 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="gk-clamp-2 text-sm font-semibold leading-snug" dir="auto">
                {songTitle(video, t)}
              </p>
              <p className="truncate text-xs text-muted" dir="auto">
                {[video.channelTitle, formatDuration(video.durationSec)].filter(Boolean).join(' · ')}
              </p>
            </div>
            {mayPlayNow ? (
              <Button
                variant="primary"
                icon="play"
                iconOnly
                aria-label={`${t('player.alt.play')}: ${songTitle(video, t)}`}
                title={t('player.alt.play')}
                data-testid="player-alternative-play"
                onClick={() => {
                  clearPlaybackPosition();
                  // The refused video is replaced, not kept for later.
                  const result = playNow(video, { replace: true });
                  if (!result.ok) toast.show(t(roomErrorKey(result.error)), { tone: 'warning' });
                }}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The video failed (work order §5.1): say why, then move on — or offer a retry when moving on would not help. */
function ErrorNotice({ entry, error }: { entry: QueueEntry; error: PlayerErrorInfo }) {
  const t = useT();
  const refused = isVideoRefused(error.code);
  // Refused here but fine on YouTube itself: the visitor can sing it there, so nothing moves on by itself.
  const onYouTubeOnly = error.code === PLAYER_ERRORS.PLAYER_EMBED_BLOCKED;
  // With a playable alternative on screen and no other song waiting, moving on by itself would
  // only take the choice away (the next screen would be "all songs are done").
  const [autoSkip] = useState(() => {
    const { results } = useSearch.getState();
    const waiting = useSession.getState().queue.items.length > 0;
    return error.videoUnplayable && !onYouTubeOnly && (waiting || !refused || alternativesFor(entry, results).length === 0);
  });
  const [seconds, setSeconds] = useState<number | null>(autoSkip ? SKIP_AFTER_SECONDS : null);
  const skipped = useRef(false);
  const title = songTitle(entry.video, t);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // On a phone the notices scroll with the page (stage.css): bring this one into view, right
    // under the pinned video, for a user who was further down in the results when the video failed —
    // with other videos to offer or not (D-176), since some of these wait for the user's choice.
    if (matchesLayout('phone')) box.current?.closest('.gk-player-notices')?.scrollIntoView({ block: 'start' });
  }, []);

  useEffect(() => {
    // Problems of the page or the network (not of this video) are worth the operator's attention.
    if (!error.videoUnplayable) reportError(new Error(`YouTube player problem (${error.code})`), { module: 'M03', code: error.code, level: 'warn', extra: { ytCode: error.ytCode } });
  }, [error]);

  useEffect(() => {
    if (seconds === null) return;
    if (seconds <= 0) {
      if (skipped.current) return;
      const result = skipSong(entry, 'error');
      // In a room the next song is the server's decision: without a connection, try again shortly.
      if (!result.ok && result.error === SESSION_ERRORS.ROOM_OFFLINE) {
        setSeconds(SKIP_AFTER_SECONDS);
        return;
      }
      skipped.current = true;
      toast.show(t('player.skipped', { title }), { tone: 'warning', durationMs: 6000 });
      return;
    }
    const timer = setTimeout(() => setSeconds((value) => (value === null ? null : value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds, entry, t, title]);

  const actions =
    error.videoUnplayable ? (
      <>
        {onYouTubeOnly ? (
          <a
            href={youtubeWatchUrl(entry.video.videoId)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${YOUTUBE_LINK} bg-primary text-on-primary hover:opacity-90`}
            data-testid="player-error-open"
            onClick={() => startExternal(entry)}
          >
            <Icon name="external" />
            {t('player.error.openOnYouTube')}
          </a>
        ) : null}
        <Button variant={onYouTubeOnly ? 'secondary' : 'primary'} icon="next" data-testid="player-error-skip" onClick={() => skipSong(entry, 'error')}>
          {t('player.error.skipNow')}
        </Button>
        {seconds !== null ? (
          <Button data-testid="player-error-stay" onClick={() => setSeconds(null)}>
            {t('player.error.stay')}
          </Button>
        ) : null}
        {onYouTubeOnly ? null : (
          <a href={youtubeWatchUrl(entry.video.videoId)} target="_blank" rel="noopener noreferrer" className={`${YOUTUBE_LINK} border border-line bg-surface-alt text-fg hover:border-primary-text`} data-testid="player-error-open">
            <Icon name="external" />
            {t('player.error.openOnYouTube')}
          </a>
        )}
      </>
    ) : (
      <Button variant="primary" icon="restart" data-testid="player-retry" onClick={() => usePlayer.getState().controller?.retry()}>
        {t('common.retry')}
      </Button>
    );

  return (
    <div ref={box}>
      <Notice tone="danger" title={t('player.error.title')} testId="player-error" className="m-2" action={refused ? undefined : actions}>
        <p data-testid="player-error-reason" data-code={error.code}>
          {t(ERROR_TEXT[error.code])}
        </p>
        {seconds !== null ? (
          <p data-testid="player-error-countdown" aria-live="off">
            {t('player.error.skipIn', { seconds })}
          </p>
        ) : null}
        {onYouTubeOnly ? <p data-testid="player-external-offer">{t('player.external.offer')}</p> : null}
        {/* What to do comes before the list of other videos, so that it is on screen without scrolling. */}
        {refused ? <div className="mt-2 flex flex-wrap gap-2">{actions}</div> : null}
        {refused ? <Alternatives entry={entry} /> : null}
      </Notice>
    </div>
  );
}

/** Messages that need the user: autoplay was blocked, or the video / the player failed. Always outside the video. */
export function PlayerNotices({ entry }: { entry: QueueEntry }) {
  const t = useT();
  const state = usePlayer((store) => store.state);
  const external = useExternal((store) => (store.active && store.active.entryId === entry.id ? store.active : null));
  if (external) return <ExternalNotice key={entry.id} entry={entry} external={external} />;
  if (state.status === 'blocked') {
    return (
      <Notice
        tone="warning"
        title={t('player.autoplayBlocked')}
        testId="autoplay-blocked"
        className="m-2"
        action={
          <Button variant="primary" size="lg" icon="play" data-testid="tap-to-play" onClick={() => usePlayer.getState().controller?.play()}>
            {t('player.tapToPlay')}
          </Button>
        }
      >
        {t('player.autoplayHint')}
      </Notice>
    );
  }
  if (state.status === 'error' && state.error) return <ErrorNotice key={`${entry.id}:${state.loadCount}`} entry={entry} error={state.error} />;
  return null;
}

/**
 * Current song and the playback controls (work order §3.1 "현재 재생곡", §5.1). On a phone remote
 * the same controls act on the screen of the room; what the host has not allowed is switched off.
 */
export function NowPlayingBar({ entry, statusLabel, children }: { entry: QueueEntry; /** Replaces the player's own status text. */ statusLabel?: string; /** More buttons, before the playback controls. */ children?: ReactNode }) {
  const t = useT();
  const reserver = useReserverName();
  const status = usePlayer((store) => store.state.status);
  const ready = usePlayer((store) => store.controller !== null);
  const next = useSession((state) => state.queue.items[0] ?? null);
  const mayControl = useRoom((state) => state.rights.playback);
  const external = useExternal((store) => store.active !== null && store.active.entryId === entry.id);
  const active = status === 'playing' || status === 'buffering';
  const canToggle = ready && mayControl && status !== 'error' && status !== 'idle';
  const toggleLabel = active ? t('common.pause') : t('common.play');
  const byline = [entry.video.artist || entry.video.channelTitle, formatDuration(entry.video.durationSec), t('queue.addedBy', { name: reserver(entry) })].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-1 border-b border-line bg-surface px-3 py-2 md:rounded-b-skin-lg md:border md:border-t-0" data-testid="now-playing">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 text-xs font-semibold text-primary-text">
            <span>{t('player.nowPlaying')}</span>
            <span className="font-normal text-muted" role="status" data-testid="player-status" data-status={external ? 'external' : status}>
              {statusLabel ?? (external ? t('player.external.status') : t.raw(`player.status.${status}`))}
            </span>
          </p>
          <p className="truncate font-semibold" dir="auto" data-testid="now-playing-title" data-entry-id={entry.id} data-video-id={entry.video.videoId}>
            {songTitle(entry.video, t)}
          </p>
          <p className="truncate text-sm text-muted">{byline}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {children}
          <FavoriteButton song={entry.video} className="max-xs:hidden" />
          <ControlCaption text={t('player.short.restart')} className="max-xs:hidden">
            <Button
              variant="ghost"
              icon="restart"
              iconOnly
              disabled={!canToggle}
              aria-label={t('player.restart')}
              title={t('player.restart')}
              data-testid="player-restart"
              onClick={() => usePlayer.getState().controller?.restart()}
            />
          </ControlCaption>
          <ControlCaption text={active ? t('player.short.pause') : t('player.short.play')}>
            <Button variant="primary" icon={active ? 'pause' : 'play'} iconOnly disabled={!canToggle} aria-label={toggleLabel} title={toggleLabel} data-testid="player-toggle" onClick={togglePlayback} />
          </ControlCaption>
          <ControlCaption text={t('player.short.next')}>
            <Button
              icon="next"
              iconOnly
              disabled={!mayControl}
              aria-label={t('common.next')}
              title={t('common.next')}
              data-testid="player-next"
              onClick={() => {
                const result = skipSong(entry, 'skip');
                if (result.ok) announceSkipped(t, entry);
                else if (result.error !== QUEUE_ERRORS.QUEUE_STALE) toast.show(t(roomErrorKey(result.error)), { tone: 'warning' });
              }}
            />
          </ControlCaption>
        </div>
      </div>
      <p className="hidden truncate text-sm text-muted md:block" data-testid="up-next">
        <span className="font-semibold">{t('player.upNext')}:</span> {next ? songTitle(next.video, t) : t('player.nothingNext')}
      </p>
    </div>
  );
}

/**
 * A playback button with a short word under it on phones, where the buttons are icons only and a
 * first-time singer should not have to guess. The word repeats the button's own label for the eye
 * only (screen readers already hear that label); wider screens keep the icons alone.
 */
function ControlCaption({ text, className, children }: { text: string; className?: string; children: ReactNode }) {
  return (
    <span className={cn('flex flex-col items-center gap-0.5', className)} data-testid="player-caption">
      {children}
      <span aria-hidden="true" className="whitespace-nowrap text-xs font-semibold leading-none text-muted md:hidden">
        {text}
      </span>
    </span>
  );
}

/** Dance mode on / off (work order §14.1), next to the playback controls. */
export function DanceToggle() {
  const t = useT();
  const enabled = useFeature('danceCoach');
  const on = useUi(isDanceMode);
  if (!enabled) return null;
  const label = on ? t('dance.disable') : t('dance.enable');
  return (
    <Button
      variant={on ? 'primary' : 'ghost'}
      icon="dance"
      iconOnly
      aria-pressed={on}
      aria-label={label}
      title={label}
      data-testid="dance-toggle"
      onClick={() => {
        useUi.getState().show(on ? 'search' : 'dance');
        window.scrollTo({ top: 0 });
      }}
    />
  );
}

function FinishedCard() {
  const t = useT();
  return (
    <Panel testId="player-finished" className="max-md:m-3">
      <EmptyState
        icon="check"
        title={t('player.finished.title')}
        body={t('player.finished.body')}
        action={
          <Button variant="primary" icon="search" data-testid="finished-search" onClick={openSearch}>
            {t('player.finished.search')}
          </Button>
        }
      />
    </Panel>
  );
}

/**
 * The player area of the start screen:
 *  - a song is on screen → the video, the current song with its controls, and any notice;
 *  - every reserved song was played → the "finished" screen with a way back to search (§3.2);
 *  - nothing yet → a hint (larger screens only; on phones the search panel is the start).
 */
/**
 * What the player has to say about the song on screen (cannot play, tap to start, playing on
 * YouTube). Rendered next to the player, not inside it: on phones the video and its controls stay
 * on screen while the page scrolls, and a tall notice must scroll away with the page — pinned
 * together with the video it filled the screen and nothing below could be reached.
 */
export function PlayerPanelNotices() {
  const current = useSession((state) => state.queue.current);
  const ref = useRef<HTMLDivElement>(null);
  // Its height is published for the phone lyrics view, which fills the rest of the screen (stage.css).
  usePublishedHeight(ref, LAYOUT_HEIGHTS.playerNotices, current?.id ?? null);
  if (!current) return null;
  return (
    <div ref={ref} className="gk-player-notices bg-canvas" data-testid="player-notices">
      <PlayerNotices entry={current} />
    </div>
  );
}

export function PlayerPanel() {
  const t = useT();
  // A song parked by a fresh launch (D-097) waits on the home view until the visitor starts it.
  const current = useSession(playingEntry);
  const phase = useSession((state) => state.queue.phase);

  if (current) {
    return (
      <div className="flex flex-col bg-canvas" data-testid="player-panel">
        <PlayerSurface entry={current} />
        <NowPlayingBar entry={current}>
          <DanceToggle />
        </NowPlayingBar>
      </div>
    );
  }
  if (phase === 'finished') return <FinishedCard />;
  return (
    <Panel testId="player-empty" className="max-md:hidden">
      <EmptyState icon="music" title={t('player.empty.title')} body={t('player.empty.body')} />
      <p className="px-4 pb-4 text-center text-xs text-muted">{t('player.poweredBy')}</p>
    </Panel>
  );
}
