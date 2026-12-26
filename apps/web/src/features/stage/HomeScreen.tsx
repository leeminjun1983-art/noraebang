'use client';

import { useState, type ReactNode } from 'react';
import type { Video } from '@gk/shared-types';
import { Button, Icon, cn, type IconName } from '@gk/ui';
import { AdSlot } from '@/components/AdSlot';
import { ChartList, ChartNote } from '@/components/ChartList';
import { SongCard, Thumbnail, songTitle, useSongActions } from '@/components/SongCard';
import { useT } from '@/i18n/I18nProvider';
import { ConnectDialog, type ConnectKind } from '@/components/ConnectDialog';
import { useFeature, useSearchCountry } from '@/state/config';
import { useLibrary } from '@/state/library';
import { useLocale } from '@/i18n/I18nProvider';
import { useLayout } from '@/shell/layout';
import { useRoom } from '@/state/room';
import { useSearch } from '@/state/search';
import { parkedEntry, useSession } from '@/state/session';
import { openSearch, useUi, type StageTab } from '@/state/ui';

const POPULAR_ON_HOME = 5;
const CHART_ON_HOME = 10;
const RECENT_ON_HOME = 3;

function SectionHeading({ icon, children, action }: { icon: IconName; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex min-w-0 items-center gap-2 font-display text-lg font-bold">
        <Icon name={icon} size={20} className="shrink-0 text-primary-text" />
        <span className="min-w-0">{children}</span>
      </h2>
      {action}
    </div>
  );
}

/** Go to a tab from home, at its top. */
function go(tab: StageTab): void {
  useUi.getState().show(tab);
  window.scrollTo({ top: 0 });
}

/**
 * The song a fresh launch parked (D-097) waits here, one tap from playing; otherwise the reserved
 * songs; otherwise a greeting. Never a search box: home is the app's own first screen (D-099).
 */
function HomeHero() {
  const t = useT();
  const parked = useSession(parkedEntry);
  const waiting = useSession((state) => state.queue.items.length);
  const next = useSession((state) => state.queue.items[0]?.video ?? null);

  if (parked) {
    const title = songTitle(parked.video, t);
    return (
      <section className="gk-home-hero overflow-hidden rounded-skin-lg border border-line" data-testid="home-resume" aria-labelledby="home-resume-title">
        <div className="flex gap-3 p-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-primary-text">
              <Icon name="music" size={16} />
              {t('home.continue.kicker')}
            </p>
            <h2 id="home-resume-title" className="gk-clamp-2 font-display text-2xl font-bold leading-tight [overflow-wrap:anywhere]" dir="auto">
              {title}
            </h2>
            {parked.video.channelTitle ? (
              <p className="truncate text-muted" dir="auto">
                {parked.video.channelTitle}
              </p>
            ) : null}
            <Button variant="primary" size="lg" icon="play" className="mt-2 self-start" data-testid="home-resume-play" onClick={() => useSession.getState().unpark()}>
              {t('search.playNow')}
            </Button>
          </div>
          <Thumbnail videoId={parked.video.videoId} className="w-28 self-center rounded-skin-md" />
        </div>
        {waiting > 0 && next ? <NextLine count={waiting} title={songTitle(next, t)} /> : null}
      </section>
    );
  }

  if (waiting > 0 && next) {
    return (
      <section className="overflow-hidden rounded-skin-lg border border-line bg-surface" data-testid="home-reserved" aria-label={t('home.continue.title')}>
        <NextLine count={waiting} title={songTitle(next, t)} />
      </section>
    );
  }

  return (
    <div data-testid="home-greeting">
      <h2 className="font-display text-2xl font-bold leading-tight">{t('home.welcome')}</h2>
      <p className="mt-1 text-muted">{t('app.tagline')}</p>
    </div>
  );
}

/** The next reserved song and how many wait, with the way to the queue. */
function NextLine({ count, title }: { count: number; title: string }) {
  const t = useT();
  return (
    <button type="button" className="gk-focusable flex w-full items-center gap-3 bg-surface px-4 py-3 text-start hover:bg-surface-alt" data-testid="home-next" onClick={() => go('queue')}>
      <Icon name="queue" size={24} className="shrink-0 text-primary-text" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm text-muted">{t('home.continue.next', { count })}</span>
        <span className="truncate font-semibold" dir="auto">
          {title}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-sm font-semibold">
        {t('home.continue.open')}
        <Icon name="chevronRight" size={18} className="rtl:-scale-x-100" />
      </span>
    </button>
  );
}

interface Tile {
  id: string;
  icon: IconName;
  label: string;
  badge?: number;
  primary?: boolean;
  onClick: () => void;
}

/** Two rows of three. The lyrics come last: they also have a tab below, so they give way first. */
const TILES_ON_HOME = 6;

/** Big buttons into everything the app does, so home is never one step from nowhere. */
function HomeTiles({ withDance }: { withDance: boolean }) {
  const t = useT();
  const libraryOn = useFeature('favorites');
  const lyricsOn = useFeature('lyrics');
  const roomsOn = useFeature('rooms');
  const carOn = useFeature('carMode');
  const inRoom = useRoom((state) => state.phase === 'active');
  const waiting = useSession((state) => state.queue.items.length + (parkedEntry(state) ? 1 : 0));
  const [connect, setConnect] = useState<ConnectKind | null>(null);
  const close = () => setConnect(null);

  const all: Tile[] = [
    { id: 'search', icon: 'search', label: t('home.tile.search'), primary: true, onClick: () => openSearch() },
    { id: 'queue', icon: 'queue', label: t('nav.queue'), badge: waiting, onClick: () => go('queue') },
    ...(withDance ? [{ id: 'dance', icon: 'dance' as const, label: t('nav.dance.short'), onClick: () => go('dance') }] : []),
    ...(libraryOn ? [{ id: 'library', icon: 'star' as const, label: t('nav.library'), onClick: () => go('library') }] : []),
    ...(roomsOn && !inRoom ? [{ id: 'together', icon: 'tv' as const, label: t('connect.tv.title'), onClick: () => setConnect('tv') }] : []),
    // The car plays the songs of this phone, not those of a room.
    ...(carOn && !inRoom ? [{ id: 'car', icon: 'car' as const, label: t('connect.car.title'), onClick: () => setConnect('car') }] : []),
    ...(lyricsOn ? [{ id: 'lyrics', icon: 'lyrics' as const, label: t('nav.lyrics'), onClick: () => go('lyrics') }] : []),
  ];
  const tiles = all.slice(0, TILES_ON_HOME);

  return (
    <nav aria-label={t('home.tiles')} data-testid="home-tiles">
      <ul className="grid grid-cols-3 gap-2.5">
        {tiles.map((tile) => (
          <li key={tile.id} className="min-w-0">
            <button
              type="button"
              data-testid={`home-tile-${tile.id}`}
              onClick={tile.onClick}
              className={cn(
                'gk-focusable relative flex min-h-24 w-full flex-col items-center justify-center gap-1.5 rounded-skin-lg border px-1.5 py-3 text-center text-sm font-semibold leading-tight',
                tile.primary ? 'border-transparent bg-primary text-on-primary' : 'border-line bg-surface text-fg hover:bg-surface-alt',
              )}
            >
              <Icon name={tile.icon} size={30} className={tile.primary ? undefined : 'text-primary-text'} />
              <span className="max-w-full [overflow-wrap:anywhere]">{tile.label}</span>
              {tile.badge ? (
                <span className="absolute end-2 top-2 min-w-6 rounded-skin-pill bg-accent px-1.5 text-xs font-bold leading-6 text-on-accent" aria-label={t('home.tile.waiting', { count: tile.badge })}>
                  {tile.badge}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      <ConnectDialog kind="tv" open={connect === 'tv'} onClose={close} />
      <ConnectDialog kind="car" open={connect === 'car'} onClose={close} />
    </nav>
  );
}

/** What people sing now: the country's noraebang chart, or else popular music, each a step from its noraebang version. */
function HomePopular() {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const popular = useSearch((state) => state.home.popular);
  const chart = useSearch((state) => state.home.chart);
  const actions = useSongActions();
  const find = (query: string) => {
    useUi.getState().show('search');
    window.scrollTo({ top: 0 });
    void useSearch.getState().search(query, country);
  };
  const findKaraoke = (video: Video) => find([video.songTitle, video.artist].filter(Boolean).join(' ') || video.title);
  if (chart) {
    return (
      <section className="flex flex-col gap-2.5" data-testid="home-chart">
        <SectionHeading
          icon="bolt"
          action={
            <Button variant="ghost" size="sm" data-testid="home-chart-more" onClick={() => go('search')}>
              {t('home.more')}
            </Button>
          }
        >
          {t('chart.title')}
        </SectionHeading>
        <ChartList songs={chart.songs.slice(0, CHART_ON_HOME)} onFind={find} />
        <ChartNote source={chart.source} />
      </section>
    );
  }
  if (popular.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5" data-testid="home-popular">
      <SectionHeading
        icon="bolt"
        action={
          <Button variant="ghost" size="sm" data-testid="home-popular-more" onClick={() => go('search')}>
            {t('home.more')}
          </Button>
        }
      >
        {t('search.recommend.popular')}
      </SectionHeading>
      <ul className="flex flex-col gap-2">
        {popular.slice(0, POPULAR_ON_HOME).map((video) => (
          <SongCard key={video.videoId} song={video} testId="home-popular-song">
            <Button variant="primary" icon="mic" data-testid="home-find-karaoke" onClick={() => findKaraoke(video)}>
              {t('search.findKaraoke')}
            </Button>
            <Button icon="plus" data-testid="home-reserve" onClick={() => actions.reserve(video)}>
              {t('search.reserve')}
            </Button>
          </SongCard>
        ))}
      </ul>
    </section>
  );
}

/** The last songs sung in this browser, ready to sing again. */
function HomeRecent() {
  const t = useT();
  const libraryOn = useFeature('favorites');
  const history = useLibrary((state) => state.history);
  if (!libraryOn || history.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5" data-testid="home-recent">
      <SectionHeading
        icon="history"
        action={
          <Button variant="ghost" size="sm" data-testid="home-recent-more" onClick={() => {
              useUi.getState().showLibrary('history');
              window.scrollTo({ top: 0 });
            }}>
            {t('home.more')}
          </Button>
        }
      >
        {t('history.title')}
      </SectionHeading>
      <ul className="flex flex-col gap-2">
        {history.slice(0, RECENT_ON_HOME).map((song) => (
          <SongCard key={song.videoId} song={song} testId="home-recent-song" />
        ))}
      </ul>
    </section>
  );
}

/**
 * The phone's home screen (D-099): what to continue, big ways into the app, what is popular and
 * what was sung lately. Search has a screen of its own (the search tab, the magnifier above).
 */
export function HomeScreen({ withDance }: { withDance: boolean }) {
  // The start screen's promotion space (M15), below the songs; larger screens have it on the search.
  // Only while home is on screen: one start-screen promotion at a time, none behind another tab.
  const phone = useLayout('phone');
  const onHome = useUi((state) => state.tab === 'home');
  return (
    <div className="flex flex-col gap-5 p-3 pb-6" data-testid="home-screen">
      <HomeHero />
      <HomeTiles withDance={withDance} />
      <HomePopular />
      <HomeRecent />
      {phone && onHome ? <AdSlot slot="home" /> : null}
    </div>
  );
}
