'use client';

import './stage.css';
import { useEffect, useRef } from 'react';
import { Button, Notice, Panel, Segmented, cn } from '@gk/ui';
import { PanelBoundary } from '@/components/PanelBoundary';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { LazyDancePanel as DancePanel } from '@/features/dance/LazyDancePanel';
import { LibraryDataButtons, LibraryPanel } from '@/features/library/LibraryPanel';
import { MicIncoming } from '@/features/mic/MicIncoming';
import { MicPanel } from '@/features/mic/MicPanel';
import { LiveVoice } from '@/features/score/LiveVoice';
import { ScoreCard, ScoreCheer } from '@/features/score/PhoneScore';
import { ScoreShow } from '@/features/score/ScoreShow';
import { LyricsPanel } from '@/features/lyrics/LyricsPanel';
import { PlayerPanel, PlayerPanelNotices } from '@/features/player/PlayerPanel';
import { QueuePanel } from '@/features/queue/QueuePanel';
import { RemotePlayerPanel } from '@/features/room/RemotePlayerPanel';
import { RoomButton, RoomStatusBar } from '@/features/room/RoomButton';
import { RoomRuntime } from '@/features/room/RoomRuntime';
import { SearchBox } from '@/features/search/SearchBox';
import { SearchPanel } from '@/features/search/SearchPanel';
import { AppIntro } from '@/features/intro/AppIntro';
import { HomeScreen } from './HomeScreen';
import { HomeShortcuts } from './HomeShortcuts';
import { AppHeader } from '@/shell/AppHeader';
import { useConfig, useFeature, useSearchCountry } from '@/state/config';
import { syncLibraryAcrossTabs, useLibrary } from '@/state/library';
import { useLyrics } from '@/state/lyrics';
import { usePrefs } from '@/state/prefs';
import { useRoom } from '@/state/room';
import { useSearch } from '@/state/search';
import { openedFresh, playingEntry, syncSessionAcrossTabs, useSession } from '@/state/session';
import { goHome, startNavHistory } from '@/state/nav-history';
import { openSearch, useUi, type BrowseView } from '@/state/ui';
import { LAYOUT_HEIGHTS, usePublishedHeight } from '@/shell/layout';
import { BottomNav } from './BottomNav';

/**
 * Switch of the side column on screens that show several panels. Wide screens have the lyrics
 * under the video, so only tablets list them here.
 */
function SideSwitch({ value, withLyrics, withDance = true, testId }: { value: BrowseView; withLyrics: boolean; /** A phone remote has no dance coach: the screen of the room shows it. */ withDance?: boolean; testId: string }) {
  const t = useT();
  const libraryOn = useFeature('favorites');
  const danceOn = useFeature('danceCoach');
  return (
    <Segmented
      label={t('nav.browse')}
      value={value}
      onChange={(next) => useUi.getState().show(next)}
      testId={testId}
      options={[
        { value: 'search' as const, label: t('nav.search'), icon: 'search' as const },
        ...(libraryOn ? [{ value: 'library' as const, label: t('nav.library'), icon: 'star' as const }] : []),
        ...(withLyrics ? [{ value: 'lyrics' as const, label: t('nav.lyrics'), icon: 'lyrics' as const }] : []),
        ...(withDance && danceOn ? [{ value: 'dance' as const, label: t('nav.dance'), icon: 'dance' as const }] : []),
      ]}
    />
  );
}

/** "Find songs": search, or the songs saved in this browser. */
function BrowsePanel({ browse, withDance }: { browse: BrowseView; withDance: boolean }) {
  const libraryOn = useFeature('favorites');
  const lyricsOn = useFeature('lyrics');
  const danceOn = useFeature('danceCoach') && withDance;
  const view = browse === 'library' && libraryOn ? 'library' : 'search';
  return (
    <Panel testId="browse-panel" className="max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none">
      {/* Phones switch with the bottom tabs instead. */}
      {libraryOn || lyricsOn || danceOn ? (
        <div className="hidden border-b border-line p-2 md:block xl:hidden">
          <SideSwitch value={view} withLyrics={lyricsOn} withDance={withDance} testId="side-switch" />
        </div>
      ) : null}
      {libraryOn || danceOn ? (
        <div className="hidden border-b border-line p-2 xl:block">
          <SideSwitch value={view} withLyrics={false} withDance={withDance} testId="browse-switch" />
        </div>
      ) : null}
      <div className={cn(view !== 'search' && 'hidden')}>
        <PanelBoundary name="search">
          {/* Phones have these on their home screen (D-099); larger screens start on the search. */}
          <SearchPanel
            homeShortcuts={
              <div className="hidden flex-col gap-4 md:flex">
                <HomeShortcuts />
              </div>
            }
          />
        </PanelBoundary>
      </div>
      {libraryOn ? (
        <div className={cn(view !== 'library' && 'hidden')}>
          <PanelBoundary name="library">
            <LibraryPanel />
          </PanelBoundary>
        </div>
      ) : null}
    </Panel>
  );
}

/**
 * The start screen (work order §3): search → pick → play now or reserve → sing → next song.
 * Search, the player and the queue live on one page so the video keeps playing while the user
 * searches and reserves. The panels are arranged by screen size in `stage.css`.
 *
 * `remote` is the same screen on a phone that joined a room (work order §9.1): search, queue,
 * lyrics and library work as here, but there is no video — the screen of the room plays it, and
 * the phone controls it. The page that shows the remote has joined the room before this renders.
 */
export function StageScreen({ variant = 'stage' }: { variant?: 'stage' | 'remote' }) {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const chosenTab = useUi((state) => state.tab);
  const chosenBrowse = useUi((state) => state.browse);
  const phase = useSession((state) => state.queue.phase);
  const playing = useSession((state) => playingEntry(state) !== null);
  const searchOn = useFeature('search');
  const lyricsOn = useFeature('lyrics');
  const libraryOn = useFeature('favorites');
  // The dance coach follows the video, so it lives where the video is: not on a phone remote.
  const danceOn = useFeature('danceCoach') && variant === 'stage';
  const lyricsReady = useLyrics((state) => state.status === 'ready');
  // A panel the operator switched off cannot stay selected.
  // The home screen is the singing phone's own (D-099); a phone remote starts on the search.
  const tab = (chosenTab === 'lyrics' && !lyricsOn) || (chosenTab === 'library' && !libraryOn) || (chosenTab === 'dance' && !danceOn) || (chosenTab === 'home' && variant !== 'stage') ? 'search' : chosenTab;
  const browse = (chosenBrowse === 'lyrics' && !lyricsOn) || (chosenBrowse === 'library' && !libraryOn) || (chosenBrowse === 'dance' && !danceOn) ? 'search' : chosenBrowse;
  const dance = danceOn && browse === 'dance';
  const playerRef = useRef<HTMLElement>(null);
  const configSettled = useConfig((state) => state.status !== 'loading');
  const serverUnreachable = useConfig((state) => state.status === 'unreachable');
  const prefsReady = usePrefs((state) => state.hydrated);

  const roomPhase = useRoom((state) => state.phase);

  useEffect(() => {
    useLibrary.getState().hydrate();
    const stopLibrary = syncLibraryAcrossTabs();
    if (variant !== 'stage') return stopLibrary;
    // A browser that opened a room comes back to it (as its screen); otherwise it sings alone
    // with the songs saved here. Opened afresh, it starts on home with the last song first in line (D-097).
    // Asked every time, so the tab gets its mark (no intro after a reload, D-099) even when it resumes a room.
    const fresh = openedFresh();
    const room = useRoom.getState();
    if (!(room.init('stage') && room.resume())) useSession.getState().hydrate({ openedFresh: fresh });
    const stopSession = syncSessionAcrossTabs();
    return () => {
      stopSession();
      stopLibrary();
    };
  }, [variant]);

  // Back goes to the screen before (results → home, a tab → the one before), not out of the app.
  useEffect(() => startNavHistory(), []);

  const statusRef = useRef<HTMLDivElement>(null);
  usePublishedHeight(statusRef, LAYOUT_HEIGHTS.status);

  // The height of the video block, for panels that fill the rest of a phone screen (the lyrics).
  usePublishedHeight(playerRef, LAYOUT_HEIGHTS.player);

  // Recommendations for the search country, quick searches in the screen language — asked once the
  // country is known (not for every guess), and again once a server that could not be reached answers (D-176).
  useEffect(() => {
    if (configSettled && prefsReady && searchOn) void useSearch.getState().loadHome(country, locale);
  }, [configSettled, serverUnreachable, prefsReady, searchOn, country, locale]);

  return (
    <div
      className="gk-app gk-app--fixed"
      data-testid="stage"
      data-variant={variant}
      data-room={roomPhase}
      data-phase={phase}
      data-tab={tab}
      data-browse={browse}
      data-lyrics={lyricsOn && playing && lyricsReady ? 'on' : 'off'}
      data-dance={dance ? 'on' : 'off'}
      // Phones: with a song on screen the lyrics tab is a singing view — the video and the words only.
      data-focus={lyricsOn && playing && tab === 'lyrics' ? 'lyrics' : undefined}
    >
      <a href="#main" className="gk-skip-link">
        {t('a11y.skipToContent')}
      </a>
      <RoomRuntime kind={variant} />
      {/* Phones: with nothing playing the header (and its search box) stays on top while the page scrolls;
          with a song on screen the video is pinned there instead and the header scrolls away. */}
      <AppHeader
        center={
          <div className="gk-header-search">
            <SearchBox videoBelow={variant === 'stage' && playing} />
          </div>
        }
        actions={
          <>
            {variant === 'stage' ? <Button variant="ghost" icon="search" iconOnly className="gk-home-search-button" aria-label={t('nav.search')} data-testid="home-open-search" onClick={() => openSearch()} /> : null}
            <RoomButton kind={variant} />
          </>
        } stickyFrom={playing ? 'md' : 'tall'} settingsExtra={<LibraryDataButtons />} onHome={goHome} />
      {/*
        What needs attention about the connection and the microphones, in one place under the header.
        Without the server the room cannot be reached either, so that single line says it all. Its
        height is published for the phone lyrics view (stage.css).
      */}
      {/* The page title comes before the status lines, whose own headings (microphone requests) are below it. */}
      <h1 className="sr-only">{variant === 'remote' ? t('remote.title') : t('app.name')}</h1>
      <div ref={statusRef} className="gk-stage-status flex flex-col gap-2 px-3 pt-2 empty:hidden md:mx-auto md:w-full md:max-w-3xl md:px-0" data-testid="stage-status">
        {serverUnreachable ? (
          // Without the server nothing but the video player works; say so where it cannot be missed.
          <Notice
            tone="warning"
            actionPlacement="end"
            testId="server-unreachable-banner"
            action={
              <Button icon="restart" data-testid="server-unreachable-retry" onClick={() => void useConfig.getState().load()}>
                {t('common.retry')}
              </Button>
            }
          >
            {t('error.serverUnreachable')}
          </Notice>
        ) : (
          <RoomStatusBar />
        )}
        {variant === 'stage' ? <MicIncoming collapsible /> : null}
      </div>
      <main id="main" className="gk-stage">
        <div className="gk-stage-area gk-stage-area--player gk-stage-player">
          {/* On phones the video and its controls stay on screen while everything else scrolls — the player's notices included. */}
          <section ref={playerRef} className={cn('gk-stage-pin', playing && 'gk-stage-sticky')} aria-label={t('nav.nowPlaying')}>
            {variant === 'remote' ? <RemotePlayerPanel /> : <PlayerPanel />}
          </section>
          {variant === 'stage' ? <PlayerPanelNotices /> : null}
        </div>
        <section className="gk-stage-area gk-stage-area--queue" data-inactive={tab !== 'queue'} aria-label={t('nav.queue')}>
          {variant === 'stage' && playing ? <LiveVoice className="mb-2 max-md:mx-3" /> : null}
          {/* M09: the phone's microphone card — in the page flow, never in the block that stays on screen. */}
          {variant === 'remote' ? (
            <PanelBoundary name="mic">
              <MicPanel />
              <ScoreCard />
            </PanelBoundary>
          ) : null}
          <PanelBoundary name="queue">
            <QueuePanel />
          </PanelBoundary>
        </section>
        {variant === 'stage' ? (
          <section className="gk-stage-area gk-stage-area--home" data-inactive={tab !== 'home'} aria-label={t('nav.home')}>
            <PanelBoundary name="home">
              <HomeScreen withDance={danceOn} />
            </PanelBoundary>
          </section>
        ) : null}
        <section className="gk-stage-area gk-stage-area--browse" data-inactive={tab === 'home' || tab === 'queue' || tab === 'lyrics' || tab === 'dance'} data-side-hidden={browse === 'lyrics'} data-dance-hidden={dance} aria-label={t('nav.browse')}>
          <BrowsePanel browse={browse} withDance={danceOn} />
        </section>
        {dance ? (
          // Dance mode (work order §14.1): the character and the practice controls take the place
          // of the song finder; the video and the lyrics stay where they are.
          <div className="gk-stage-area gk-stage-area--dance" data-inactive={tab !== 'dance'}>
            <div className="hidden rounded-skin-lg border border-line bg-surface p-2 md:block xl:hidden">
              <SideSwitch value={browse} withLyrics={lyricsOn} testId="dance-side-switch" />
            </div>
            <div className="hidden rounded-skin-lg border border-line bg-surface p-2 xl:block">
              <SideSwitch value={browse} withLyrics={false} testId="dance-browse-switch" />
            </div>
            <DancePanel />
          </div>
        ) : null}
        {lyricsOn ? (
          // Its own block next to / below the video — never on top of it (work order §5.2, §7.1).
          <div className="gk-stage-area gk-stage-area--lyrics" data-inactive={tab !== 'lyrics'} data-side-hidden={browse !== 'lyrics'} data-idle={!playing} data-ready={lyricsReady}>
            <div className="hidden rounded-skin-lg border border-line bg-surface p-2 md:block xl:hidden">
              <SideSwitch value={browse} withLyrics testId="lyrics-side-switch" />
            </div>
            <PanelBoundary name="lyrics">
              <LyricsPanel />
            </PanelBoundary>
          </div>
        ) : null}
      </main>
      <BottomNav tab={tab} withDance={danceOn} withHome={variant === 'stage'} />
      {variant === 'stage' ? <AppIntro /> : null}
      {variant === 'stage' ? <ScoreShow /> : <ScoreCheer />}
    </div>
  );
}
