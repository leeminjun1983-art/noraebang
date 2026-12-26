'use client';

import type { KaraokeChartView } from '@gk/search/api';
import { Button } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useRoom } from '@/state/room';
import { useSongActions } from './SongCard';

/**
 * The country's noraebang chart (D-177): place, song and singer. A song whose video is known plays
 * or is reserved from here; the others lead to their search. `onFind` runs that search.
 */
export function ChartList({ songs, onFind }: { songs: KaraokeChartView['songs']; onFind: (query: string) => void }) {
  const t = useT();
  const actions = useSongActions();
  const mayPlayNow = useRoom((state) => state.rights.playNow);
  return (
    <ol className="flex flex-col divide-y divide-line overflow-hidden rounded-skin-lg border border-line bg-surface">
      {songs.map(({ rank, title, artist, video }) => (
        <li key={rank} className="flex min-w-0 items-center gap-2 py-2 pe-2 ps-1" data-testid="chart-song" data-rank={rank} data-video-id={video?.videoId ?? ''}>
          <span className={`w-10 shrink-0 text-center font-display text-lg font-bold tabular-nums ${rank <= 3 ? 'text-primary-text' : 'text-muted'}`}>
            <span aria-hidden="true">{rank}</span>
            <span className="sr-only">{t('chart.rank', { rank })}</span>
          </span>
          <span className="flex min-w-0 flex-1 flex-col" translate="no">
            <span className="gk-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]" dir="auto">
              {title}
            </span>
            <span className="truncate text-sm text-muted" dir="auto">
              {artist}
            </span>
          </span>
          {video ? (
            <span className="flex shrink-0 gap-1.5">
              {mayPlayNow ? <Button variant="primary" icon="play" iconOnly aria-label={`${t('search.playNow')}: ${title}`} title={t('search.playNow')} data-testid="chart-play" onClick={() => actions.playNow(video)} /> : null}
              <Button icon="plus" iconOnly aria-label={`${t('search.reserve')}: ${title}`} title={t('search.reserve')} data-testid="chart-reserve" onClick={() => actions.reserve(video)} />
            </span>
          ) : (
            <Button icon="search" iconOnly aria-label={`${t('search.findKaraoke')}: ${title}`} title={t('search.findKaraoke')} data-testid="chart-find" onClick={() => onFind(`${title} ${artist}`)} />
          )}
        </li>
      ))}
    </ol>
  );
}

/** Whose ranking it is. */
export function ChartNote({ source }: { source: string }) {
  const t = useT();
  return (
    <p className="text-sm text-muted" data-testid="chart-note">
      {t('chart.note', { source })}
    </p>
  );
}
