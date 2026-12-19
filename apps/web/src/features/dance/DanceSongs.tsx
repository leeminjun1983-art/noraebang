'use client';

import { useEffect, useState } from 'react';
import type { Video } from '@gk/shared-types';
import { Icon, Spinner } from '@gk/ui';
import { PlayReserveButtons, SongCard } from '@/components/SongCard';
import { useT } from '@/i18n/I18nProvider';
import { api } from '@/lib/api';

type State = { status: 'loading' } | { status: 'ready'; songs: Video[] } | { status: 'failed' };

/** Asked once per visit (the list changes only when the operator learns a song). */
let cached: Promise<Video[]> | null = null;
const loadSongs = (): Promise<Video[]> => {
  cached ??= api<{ songs?: unknown }>('/api/dance/songs').then((body) => (Array.isArray(body.songs) ? (body.songs as Video[]) : []));
  cached.catch(() => {
    cached = null;
  });
  return cached;
};

/**
 * D-105 — the songs Dance Coach can dance (their original choreography was learned), to play or
 * reserve from the dance tab. `folded`: a section that opens on demand (while a song plays).
 */
export function DanceSongs({ folded = false }: { folded?: boolean }) {
  const t = useT();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [open, setOpen] = useState(!folded);
  useEffect(() => {
    if (!open) return;
    let live = true;
    loadSongs().then(
      (songs) => live && setState({ status: 'ready', songs }),
      () => live && setState({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [open]);

  const count = state.status === 'ready' ? state.songs.length : null;
  const list =
    state.status === 'loading' ? (
      <div className="flex justify-center p-4">
        <Spinner label={t('common.loading')} />
      </div>
    ) : state.status === 'failed' ? (
      <p className="text-sm text-muted" data-testid="dance-songs-failed">
        {t('dance.songs.failed')}
      </p>
    ) : state.songs.length === 0 ? (
      <p className="text-sm text-muted" data-testid="dance-songs-empty">
        {t('dance.songs.empty')}
      </p>
    ) : (
      <ul className="flex flex-col gap-2" data-testid="dance-songs-list">
        {state.songs.map((song) => (
          <SongCard key={song.videoId} song={song} testId="dance-song">
            <PlayReserveButtons song={song} />
          </SongCard>
        ))}
      </ul>
    );

  return (
    <section className="flex flex-col gap-2 px-3 pb-3" aria-label={t('dance.songs.title')} data-testid="dance-songs" data-status={state.status} data-count={count ?? ''}>
      {folded ? (
        <button
          type="button"
          className="gk-focusable flex min-h-11 items-center justify-between gap-2 rounded-skin-md font-semibold"
          aria-expanded={open}
          data-testid="dance-songs-toggle"
          onClick={() => setOpen((value) => !value)}
        >
          <span className="flex items-center gap-2">
            <Icon name="dance" aria-hidden="true" />
            {t('dance.songs.title')}
          </span>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} aria-hidden="true" />
        </button>
      ) : (
        <h3 className="flex items-center gap-2 font-display text-lg font-bold">
          <Icon name="dance" aria-hidden="true" />
          {t('dance.songs.title')}
          {count !== null && count > 0 ? <span className="text-sm font-normal text-muted">{t('dance.songs.count', { count })}</span> : null}
        </h3>
      )}
      {open ? list : null}
    </section>
  );
}
