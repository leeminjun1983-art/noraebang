'use client';

import { useState } from 'react';
import { Button, EmptyState, Notice, Segmented, toast } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { SongCard } from '@/components/SongCard';
import { useLibrary } from '@/state/library';
import { useUi } from '@/state/ui';

type LibraryView = 'favorites' | 'history';

/** Two-step delete: the first press asks, the second deletes. */
function ClearButton({ what, label, confirmText, testId }: { what: LibraryView; label: string; confirmText: string; testId: string }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button icon="trash" data-testid={testId} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <Notice
      tone="warning"
      className="w-full"
      title={confirmText}
      testId={`${testId}-confirm`}
      action={
        <>
          <Button
            variant="danger"
            data-testid={`${testId}-yes`}
            onClick={() => {
              useLibrary.getState().clear(what);
              setAsking(false);
              toast.show(t('library.cleared'), { tone: 'success' });
            }}
          >
            {t('common.delete')}
          </Button>
          <Button onClick={() => setAsking(false)}>{t('common.cancel')}</Button>
        </>
      }
    />
  );
}

/**
 * Buttons for the settings dialog ("Your data"): delete what this browser saved. They are shown
 * whenever something is stored, even if the operator has switched the feature off since.
 */
export function LibraryDataButtons() {
  const t = useT();
  const favorites = useLibrary((state) => state.favorites.length);
  const history = useLibrary((state) => state.history.length + state.searches.length);
  return (
    <>
      {favorites > 0 ? <ClearButton what="favorites" label={t('settings.clearFavorites')} confirmText={t('library.clearFavoritesConfirm')} testId="settings-clear-favorites" /> : null}
      {history > 0 ? <ClearButton what="history" label={t('settings.clearHistory')} confirmText={t('library.clearHistoryConfirm')} testId="settings-clear-history" /> : null}
    </>
  );
}

/** M17 favorites and recently played songs, kept in this browser only. */
export function LibraryPanel() {
  const t = useT();
  const view = useUi((state) => state.libraryView);
  const setView = (next: LibraryView) => useUi.setState({ libraryView: next });
  const favorites = useLibrary((state) => state.favorites);
  const history = useLibrary((state) => state.history);
  const songs = view === 'favorites' ? favorites : history;

  return (
    <div className="flex flex-col gap-3 p-3" data-testid="library-panel" data-view={view}>
      <Segmented
        label={t('library.view')}
        value={view}
        onChange={setView}
        testId="library-view"
        options={[
          { value: 'favorites', label: t('favorites.title'), icon: 'star' },
          { value: 'history', label: t('history.title'), icon: 'history' },
        ]}
      />
      {songs.length === 0 ? (
        <EmptyState icon={view === 'favorites' ? 'star' : 'history'} title={view === 'favorites' ? t('favorites.empty') : t('history.empty')} testId="library-empty" />
      ) : (
        <>
          <ul className="flex flex-col gap-2" data-testid="library-list">
            {songs.map((song) => (
              <SongCard key={song.videoId} song={song} testId="library-song" />
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {view === 'favorites' ? (
              <ClearButton key="favorites" what="favorites" label={t('settings.clearFavorites')} confirmText={t('library.clearFavoritesConfirm')} testId="library-clear-favorites" />
            ) : (
              <ClearButton key="history" what="history" label={t('settings.clearHistory')} confirmText={t('library.clearHistoryConfirm')} testId="library-clear-history" />
            )}
          </div>
        </>
      )}
      <p className="text-xs text-muted">{t('settings.privacy')}</p>
    </div>
  );
}
