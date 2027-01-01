'use client';

import './car.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BookSong } from '@gk/search/api';
import { COMMON_ERRORS } from '@gk/shared-types';
import { CAR_RESULT_LIMIT, acknowledge, canOperate, carNotices, createWakeLock, lockedGate, type WakeLockController, type WakeLockStatus } from '@gk/car-mode';
import { Icon, Notice, Spinner, cn, toast, type IconName } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { PlayerNotices } from '@/features/player/PlayerPanel';
import { PlayerSurface } from '@/features/player/PlayerSurface';
import { announceRemoved } from '@/features/queue/undo-remove';
import { useBookSong } from '@/components/BookList';
import { songTitle, useSongActions } from '@/components/SongCard';
import { useConfig, useFeature, useSearchCountry } from '@/state/config';
import { togglePlayback, usePlayer } from '@/state/player';
import { useSearch } from '@/state/search';
import { announceSkipped } from '@/features/player/undo-skip';
import { advance, clearPlaybackPosition, syncSessionAcrossTabs, useSession, whenDone } from '@/state/session';

const TONE = {
  primary: 'bg-primary text-on-primary hover:brightness-110',
  plain: 'border border-line bg-surface-alt text-fg hover:border-primary-text',
} as const;

function BigButton({ icon, tone = 'plain', className, children, ...rest }: { icon?: IconName; tone?: keyof typeof TONE; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={cn('gk-focusable gk-car-big', TONE[tone], className)}>
      {icon ? <Icon name={icon} size={28} className="shrink-0" /> : null}
      <span className="min-w-0">{children}</span>
    </button>
  );
}

/** Work order §12: the driver must not search or operate the screen — said before anything else is shown. */
function SafetyGate({ onAgree, exitHref }: { onAgree: () => void; exitHref: string }) {
  const t = useT();
  return (
    <section className="m-auto flex w-full max-w-xl flex-col gap-5 rounded-skin-lg border border-warning bg-surface p-5" role="alertdialog" aria-labelledby="gk-car-safety-title" aria-describedby="gk-car-safety-body" data-testid="car-safety">
      <h2 id="gk-car-safety-title" className="flex items-center gap-3 font-display text-3xl font-bold">
        <Icon name="alert" size={36} className="shrink-0 text-warning" />
        {t('car.safety.title')}
      </h2>
      <p id="gk-car-safety-body" className="text-xl leading-snug">
        {t('car.safety.body')}
      </p>
      <BigButton tone="primary" icon="check" data-testid="car-safety-agree" onClick={onAgree}>
        {t('car.safety.agree')}
      </BigButton>
      <a href={exitHref} className={cn('gk-focusable gk-car-big', TONE.plain)} data-testid="car-safety-back">
        {t('car.safety.back')}
      </a>
    </section>
  );
}

function NowPlaying() {
  const t = useT();
  const current = useSession((state) => state.queue.current);
  const next = useSession((state) => state.queue.items[0] ?? null);
  const status = usePlayer((store) => store.state.status);
  const ready = usePlayer((store) => store.controller !== null);
  const active = status === 'playing' || status === 'buffering';
  const canToggle = !!current && ready && status !== 'error' && status !== 'idle';

  return (
    <section className="gk-car-now flex flex-col gap-3" aria-label={t('nav.nowPlaying')} data-testid="car-now">
      {current ? (
        <div className="flex flex-col overflow-hidden rounded-skin-lg bg-canvas" data-testid="car-player">
          <PlayerSurface entry={current} />
          <PlayerNotices entry={current} />
        </div>
      ) : null}
      <div className="flex flex-col gap-3">
        <div className="rounded-skin-lg border border-line bg-surface p-4">
          <p className="flex flex-wrap items-center gap-x-3 text-base font-semibold text-primary-text">
            <span>{t('player.nowPlaying')}</span>
            {current ? (
              <span className="font-normal text-muted" role="status" data-testid="car-status" data-status={status}>
                {t.raw(`player.status.${status}`)}
              </span>
            ) : null}
          </p>
          {current ? (
            <p className="gk-clamp-2 font-display text-2xl font-bold leading-tight" dir="auto" data-testid="car-now-title" data-video-id={current.video.videoId}>
              {songTitle(current.video, t)}
            </p>
          ) : (
            <p className="text-xl text-muted" data-testid="car-nothing">
              {t('car.nothingPlaying')}
            </p>
          )}
          <p className="mt-1 truncate text-base text-muted" data-testid="car-up-next">
            <span className="font-semibold">{t('player.upNext')}:</span> {next ? songTitle(next.video, t) : t('player.nothingNext')}
          </p>
        </div>
        <div className="gk-car-controls" role="group" aria-label={t('nav.nowPlaying')}>
          <BigButton icon="restart" disabled={!canToggle} data-testid="car-restart" onClick={() => usePlayer.getState().controller?.restart()}>
            {t('player.restart')}
          </BigButton>
          <BigButton tone="primary" icon={active ? 'pause' : 'play'} disabled={!canToggle} data-testid="car-toggle" onClick={togglePlayback}>
            {active ? t('common.pause') : t('common.play')}
          </BigButton>
          <BigButton
            icon="next"
            disabled={!current}
            data-testid="car-next"
            onClick={() => {
              if (!current) return;
              clearPlaybackPosition();
              if (advance('skip', current.id).ok) announceSkipped(t, current);
            }}
          >
            {t('common.next')}
          </BigButton>
        </div>
      </div>
    </section>
  );
}

function CarSearch() {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const searchOn = useFeature('search');
  const input = useSearch((state) => state.input);
  const status = useSearch((state) => state.status);
  const query = useSearch((state) => state.query);
  const results = useSearch((state) => state.results);
  const book = useSearch((state) => (state.song ? null : state.book));
  const errorCode = useSearch((state) => state.errorCode);
  // While driving there is no way to sing on YouTube itself: videos refused here are left out.
  const playable = results.filter((video) => video.playback !== 'blocked');
  const heard = useSearch((state) => state.provider);
  const configured = useConfig((state) => state.config.search);
  const provider = heard ?? configured;
  const actions = useSongActions();
  const field = useRef<HTMLInputElement>(null);

  if (!searchOn) {
    return (
      <Notice tone="info" testId="car-search-off">
        {t('search.off')}
      </Notice>
    );
  }
  const submit = () => {
    const text = input.trim();
    if (!text) {
      toast.show(t('search.tooShort'), { tone: 'warning' });
      return;
    }
    // Hide the on-screen keyboard so the results are visible.
    field.current?.blur();
    void useSearch.getState().search(text, country);
  };

  return (
    <section className="flex flex-col gap-3" aria-label={t('nav.search')} data-testid="car-search">
      <form
        role="search"
        className="flex items-stretch gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          ref={field}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          value={input}
          placeholder={t('search.placeholder')}
          aria-label={t('search.placeholder')}
          data-testid="car-search-input"
          onChange={(event) => useSearch.getState().setInput(event.target.value)}
          className="gk-focusable gk-car-input border border-line bg-surface-alt text-fg placeholder:text-muted"
        />
        <BigButton tone="primary" icon="search" type="submit" data-testid="car-search-submit" aria-label={t('search.button')}>
          <span className="max-sm:sr-only">{t('search.button')}</span>
        </BigButton>
      </form>

      {provider.state === 'not_configured' ? (
        <Notice tone="warning" title={t('search.providerMissing.title')} testId="car-search-not-configured" />
      ) : provider.state === 'quota_exceeded' ? (
        <Notice tone="warning" testId="car-search-quota">
          {t('search.quotaExceeded')}
        </Notice>
      ) : null}

      {status === 'loading' ? (
        <div className="flex justify-center py-6" data-testid="car-search-loading">
          <Spinner label={t('search.searching')} />
        </div>
      ) : status === 'error' ? (
        provider.state === 'not_configured' || provider.state === 'quota_exceeded' ? null : (
          <Notice
            tone="danger"
            testId="car-search-error"
            action={
              errorCode === COMMON_ERRORS.FEATURE_DISABLED ? undefined : (
                <BigButton tone="primary" icon="restart" data-testid="car-search-retry" onClick={() => void useSearch.getState().search(query, country)}>
                  {t('common.retry')}
                </BigButton>
              )
            }
          >
            {errorCode === COMMON_ERRORS.FEATURE_DISABLED ? t('error.featureDisabled') : errorCode === COMMON_ERRORS.RATE_LIMITED ? t('error.rateLimited') : errorCode === COMMON_ERRORS.NETWORK_ERROR ? t('error.serverUnreachable') : t('search.failed')}
          </Notice>
        )
      ) : status === 'done' ? (
        <div className="flex flex-col gap-3" data-testid="car-results" data-query={query} data-count={playable.length}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="min-w-0 truncate font-display text-xl font-bold">{t('search.resultsFor', { query })}</h2>
            <BigButton icon="close" data-testid="car-search-clear" onClick={() => useSearch.getState().clear()} aria-label={t('search.back')}>
              <span className="max-sm:sr-only">{t('search.back')}</span>
            </BigButton>
          </div>
          {results.length > playable.length ? (
            <p className="text-base text-muted" data-testid="car-results-hidden">
              {t('car.blockedHidden', { count: results.length - playable.length })}
            </p>
          ) : null}
          {book ? (
            <ul className="flex flex-col gap-3">
              {[...(book.singer?.songs ?? []), ...book.songs].slice(0, CAR_BOOK_LIMIT).map((song, index) => (
                <CarBookSong key={index} song={song} />
              ))}
            </ul>
          ) : playable.length === 0 ? (
            <p className="py-4 text-xl text-muted" data-testid="car-results-empty">
              {t('search.noResults')}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {playable.slice(0, CAR_RESULT_LIMIT).map((video) => (
                <li key={video.videoId} className="flex flex-col gap-3 rounded-skin-lg border border-line bg-surface p-3" data-testid="car-result" data-video-id={video.videoId}>
                  <div className="min-w-0">
                    <p className="gk-clamp-2 text-xl font-bold leading-snug" dir="auto" data-testid="car-result-title">
                      {songTitle(video, t)}
                    </p>
                    <p className="truncate text-base text-muted">{video.artist || video.channelTitle}</p>
                    {video.playback === 'suspect' ? (
                      <p className="mt-1 flex items-center gap-1.5 text-base text-warning" data-testid="car-result-suspect">
                        <Icon name="alert" className="shrink-0" />
                        {t('search.maybeBlocked')}
                      </p>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <BigButton tone="primary" icon="play" data-testid="car-play-now" onClick={() => actions.playNow(video)}>
                      {t('search.playNow')}
                    </BigButton>
                    <BigButton icon="plus" data-testid="car-reserve" onClick={() => actions.reserve(video)}>
                      {t('search.reserve')}
                    </BigButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Songs of the songbook shown while driving: a singer has more of them than a search finds. */
const CAR_BOOK_LIMIT = 30;

/** A song of the songbook (D-250): its video is looked up when a button is pressed. */
function CarBookSong({ song }: { song: BookSong }) {
  const t = useT();
  const { asking, playNow, reserve } = useBookSong(song);
  return (
    <li className="flex flex-col gap-3 rounded-skin-lg border border-line bg-surface p-3" data-testid="car-book-song" aria-busy={asking}>
      <div className="min-w-0" translate="no">
        <p className="gk-clamp-2 text-xl font-bold leading-snug" dir="auto">
          {song.title}
        </p>
        <p className="truncate text-base text-muted" dir="auto">
          {song.artist}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <BigButton tone="primary" icon="play" disabled={asking} data-testid="car-book-play" onClick={playNow}>
          {t('search.playNow')}
        </BigButton>
        <BigButton icon="plus" disabled={asking} data-testid="car-book-reserve" onClick={reserve}>
          {t('search.reserve')}
        </BigButton>
      </div>
    </li>
  );
}

function CarQueue() {
  const t = useT();
  const items = useSession((state) => state.queue.items);
  const dispatch = useSession((state) => state.dispatch);
  return (
    <section className="flex flex-col gap-3 rounded-skin-lg border border-line bg-surface p-3" aria-label={t('nav.queue')} data-testid="car-queue" data-count={items.length}>
      <h2 className="font-display text-xl font-bold" data-testid="car-queue-count">
        {t('car.waiting', { count: items.length })}
      </h2>
      {items.length === 0 ? (
        <p className="text-muted">{t('queue.empty')}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {items.map((entry, index) => {
            const title = songTitle(entry.video, t);
            return (
              <li key={entry.id} className="flex items-center gap-3 rounded-skin-md border border-line bg-surface-alt p-2" data-testid="car-queue-item" data-video-id={entry.video.videoId}>
                <span className="w-8 shrink-0 text-center font-display text-2xl font-bold tabular-nums text-muted">{index + 1}</span>
                <p dir="auto" className="gk-clamp-2 min-w-0 flex-1 text-lg font-semibold leading-snug">{title}</p>
                <BigButton
                  icon="trash"
                  aria-label={`${t('queue.remove')}: ${title}`}
                  title={t('queue.remove')}
                  data-testid="car-queue-remove"
                  className="px-0"
                  // Easy to hit by mistake on the road: the message offers to put it back.
                  onClick={() =>
                    whenDone(dispatch({ type: 'remove', entryId: entry.id }), () =>
                      announceRemoved(t, entry, index, title),
                    )
                  }
                >
                  <span className="sr-only">{t('queue.remove')}</span>
                </BigButton>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** What this page cannot do, stated plainly (work order §12), with the state of the screen lock. */
function Limits({ wakeLock }: { wakeLock: WakeLockStatus }) {
  const t = useT();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="gk-car-limits" data-testid="car-limits">
      <h2 id="gk-car-limits" className="font-display text-xl font-bold">
        {t('car.limits')}
      </h2>
      {carNotices(wakeLock).map((notice) => (
        <Notice key={notice.id} tone={notice.tone} quiet testId={`car-notice-${notice.id}`}>
          <span className="text-base text-fg" data-key={notice.messageKey}>
            {t(notice.messageKey)}
          </span>
        </Notice>
      ))}
    </section>
  );
}

/**
 * M10 — car mode (work order §12): a large-button screen for a passenger. The sound goes wherever
 * the phone sends it; this page does not control Bluetooth and says so. It plays the songs of
 * this device's own queue (the same one as the start screen), not those of a room.
 */
export function CarScreen() {
  const t = useT();
  const locale = useLocale();
  const featureOn = useFeature('carMode');
  const configSettled = useConfig((state) => state.status !== 'loading');
  const [gate, setGate] = useState(lockedGate);
  const [wakeLock, setWakeLock] = useState<WakeLockStatus>('off');
  const lock = useRef<WakeLockController | null>(null);
  const open = canOperate(gate, featureOn);
  const exitHref = `/${locale}/`;

  useEffect(() => {
    useSession.getState().hydrate();
    return syncSessionAcrossTabs();
  }, []);

  // The screen lock is asked for by the press that acknowledges the notice, and given back on leaving.
  useEffect(() => {
    const controller = createWakeLock(
      {
        wakeLock: 'wakeLock' in navigator ? (navigator.wakeLock as unknown as NonNullable<Parameters<typeof createWakeLock>[0]['wakeLock']>) : undefined,
        isVisible: () => document.visibilityState === 'visible',
        onVisibilityChange: (listener) => {
          document.addEventListener('visibilitychange', listener);
          return () => document.removeEventListener('visibilitychange', listener);
        },
      },
      setWakeLock,
    );
    lock.current = controller;
    setWakeLock(controller.status());
    return () => {
      void controller.disable();
      lock.current = null;
    };
  }, []);

  return (
    <div className="gk-car" data-testid="car" data-open={open} data-wake-lock={wakeLock}>
      <header className="pt-safe border-b border-line bg-canvas">
        <div className="mx-auto flex w-full max-w-[90rem] items-center gap-3 px-3 py-2">
          <h1 className="flex min-w-0 flex-1 items-center gap-2 font-display text-2xl font-bold">
            <Icon name="car" size={30} className="shrink-0 text-primary-text" />
            <span className="truncate">{t('car.title')}</span>
          </h1>
          <a href={exitHref} className={cn('gk-focusable gk-car-big', TONE.plain)} data-testid="car-exit">
            <Icon name="close" size={24} className="shrink-0" />
            <span className="max-sm:sr-only">{t('car.exit')}</span>
          </a>
        </div>
      </header>

      <main id="main" className="gk-car-main">
        {!configSettled ? (
          <div className="m-auto">
            <Spinner label={t('app.loading')} />
          </div>
        ) : !featureOn ? (
          <Notice tone="info" testId="car-off">
            <span className="text-lg text-fg">{t('car.off')}</span>
          </Notice>
        ) : !open ? (
          <SafetyGate
            exitHref={exitHref}
            onAgree={() => {
              setGate(acknowledge());
              void lock.current?.enable();
            }}
          />
        ) : (
          <>
            <p className="flex items-center gap-2 rounded-skin-md border border-warning bg-surface px-3 py-2 text-base font-semibold" role="note" data-testid="car-reminder">
              <Icon name="alert" className="shrink-0 text-warning" />
              {t('car.safety.reminder')}
            </p>
            <NowPlaying />
            <CarSearch />
            <CarQueue />
            <Limits wakeLock={wakeLock} />
          </>
        )}
      </main>
    </div>
  );
}
