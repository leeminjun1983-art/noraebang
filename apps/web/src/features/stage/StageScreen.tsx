'use client';

import './stage.css';
import { useEffect } from 'react';
import { Panel, Segmented, cn } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { LibraryDataButtons, LibraryPanel } from '@/features/library/LibraryPanel';
import { PlayerPanel } from '@/features/player/PlayerPanel';
import { QueuePanel } from '@/features/queue/QueuePanel';
import { SearchBox } from '@/features/search/SearchBox';
import { SearchPanel } from '@/features/search/SearchPanel';
import { AppHeader } from '@/shell/AppHeader';
import { useConfig, useFeature, useSearchCountry } from '@/state/config';
import { syncLibraryAcrossTabs, useLibrary } from '@/state/library';
import { usePrefs } from '@/state/prefs';
import { useSearch } from '@/state/search';
import { syncSessionAcrossTabs, useSession } from '@/state/session';
import { useUi } from '@/state/ui';
import { BottomNav } from './BottomNav';

/** "Find songs": search, or the songs saved in this browser. */
function BrowsePanel() {
  const t = useT();
  const libraryOn = useFeature('favorites');
  const browse = useUi((state) => state.browse);
  const view = libraryOn ? browse : 'search';
  return (
    <Panel testId="browse-panel" className="max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none">
      {libraryOn ? (
        // Phones switch with the bottom tabs instead.
        <div className="border-b border-line p-2 max-md:hidden">
          <Segmented
            label={t('nav.browse')}
            value={view}
            onChange={(next) => useUi.getState().show(next)}
            testId="browse-switch"
            options={[
              { value: 'search', label: t('nav.search'), icon: 'search' },
              { value: 'library', label: t('nav.library'), icon: 'star' },
            ]}
          />
        </div>
      ) : null}
      <div className={cn(view !== 'search' && 'hidden')}>
        <SearchPanel />
      </div>
      {libraryOn ? (
        <div className={cn(view !== 'library' && 'hidden')}>
          <LibraryPanel />
        </div>
      ) : null}
    </Panel>
  );
}

/**
 * The start screen (work order §3): search → pick → play now or reserve → sing → next song.
 * Search, the player and the queue live on one page so the video keeps playing while the user
 * searches and reserves. The panels are arranged by screen size in `stage.css`.
 */
export function StageScreen() {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const tab = useUi((state) => state.tab);
  const phase = useSession((state) => state.queue.phase);
  const playing = useSession((state) => state.queue.current !== null);
  const searchOn = useFeature('search');
  const configSettled = useConfig((state) => state.status !== 'loading');
  const prefsReady = usePrefs((state) => state.hydrated);

  useEffect(() => {
    useSession.getState().hydrate();
    useLibrary.getState().hydrate();
    const stopSession = syncSessionAcrossTabs();
    const stopLibrary = syncLibraryAcrossTabs();
    return () => {
      stopSession();
      stopLibrary();
    };
  }, []);

  // Recommendations for the search country — asked once the country is known (not for every guess).
  useEffect(() => {
    if (configSettled && prefsReady && searchOn) void useSearch.getState().loadHome(country);
  }, [configSettled, prefsReady, searchOn, country]);

  return (
    <div className="gk-app gk-app--fixed" data-testid="stage" data-phase={phase} data-tab={tab}>
      <a href="#main" className="gk-skip-link">
        {t('a11y.skipToContent')}
      </a>
      <AppHeader center={<SearchBox />} stickyFrom="md" settingsExtra={<LibraryDataButtons />} />
      <main id="main" className="gk-stage">
        <h1 className="sr-only">{t('app.name')}</h1>
        {/* On phones the video stays on screen while the panels below scroll. */}
        <section className={cn('gk-stage-area gk-stage-area--player', playing && 'gk-stage-sticky')} aria-label={t('nav.nowPlaying')}>
          <PlayerPanel />
        </section>
        <section className="gk-stage-area gk-stage-area--queue" data-inactive={tab !== 'queue'} aria-label={t('nav.queue')}>
          <QueuePanel />
        </section>
        <section className="gk-stage-area gk-stage-area--browse" data-inactive={tab === 'queue'} aria-label={t('nav.browse')}>
          <BrowsePanel />
        </section>
      </main>
      <BottomNav />
    </div>
  );
}
