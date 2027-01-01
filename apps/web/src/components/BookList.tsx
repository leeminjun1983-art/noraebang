'use client';

import { useState } from 'react';
import type { BookAnswer, BookSong } from '@gk/search/api';
import { preferVersion } from '@gk/search/versions';
import { Button, Segmented } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useSearchCountry } from '@/state/config';
import { usePrefs } from '@/state/prefs';
import { useRoom } from '@/state/room';
import { bookVideos, useSearch } from '@/state/search';
import { useSongActions } from './SongCard';

/** Songs shown at first, and added by each "more". */
const STEP = 30;

/**
 * D-251 — what the songbook has of a search, as a noraebang book shows it: the songs of the singer,
 * or the songs of that name with their singers. Tapping a song lists its videos; only "+" reserves.
 */
export function BookList({ book, onSearch }: { book: BookAnswer; onSearch: (query: string) => void }) {
  const t = useT();
  const { singer, singers, songs, songCount } = book;
  const [side, setSide] = useState<'singer' | 'songs'>(singer ? 'singer' : 'songs');
  return (
    <>
      {singer && songs.length > 0 ? (
        <Segmented
          label={t('search.book.choose')}
          testId="book-sides"
          value={side}
          onChange={setSide}
          options={[
            { value: 'singer', label: `${t('search.book.singer')} ${singer.count}` },
            { value: 'songs', label: `${t('search.book.song')} ${songCount}` },
          ]}
        />
      ) : null}
      {singer && side === 'singer' ? (
        <>
          <h3 className="font-semibold" data-testid="book-singer">
            {t('search.book.songsOf', { name: singer.name, count: singer.own })}
          </h3>
          <Songs key="singer" songs={singer.songs.slice(0, singer.own)} />
          {singer.songs.length > singer.own ? (
            <>
              <h3 className="mt-3 font-semibold" data-testid="book-members">
                {t('search.book.members', { count: singer.count - singer.own })}
              </h3>
              <Songs key="members" songs={singer.songs.slice(singer.own)} />
            </>
          ) : null}
        </>
      ) : (
        <Songs key="songs" songs={songs} />
      )}
      {singers.length > 0 ? (
        <div className="flex flex-col gap-2" data-testid="book-singers">
          <h3 className="font-semibold">{t('search.book.singers')}</h3>
          <div className="flex flex-wrap gap-2">
            {singers.map(({ name, count }) => (
              <button
                key={name}
                type="button"
                data-testid="book-singer-chip"
                onClick={() => onSearch(name)}
                className="gk-focusable inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-skin-pill border border-line bg-surface-alt px-4 py-1.5 text-start font-medium [overflow-wrap:anywhere] hover:border-primary-text"
              >
                <span translate="no">{name}</span>
                <span className="text-sm tabular-nums text-muted">{count}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}

function Songs({ songs }: { songs: readonly BookSong[] }) {
  const t = useT();
  const [shown, setShown] = useState(STEP);
  if (songs.length === 0) return null;
  return (
    <>
      <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-skin-lg border border-line bg-surface" data-testid="book-songs">
        {songs.slice(0, shown).map((song) => (
          <SongRow key={`${song.title}|${song.artist}`} song={song} />
        ))}
      </ul>
      {songs.length > shown ? (
        <Button data-testid="book-more" onClick={() => setShown((count) => count + STEP)}>
          {t('home.more')}
        </Button>
      ) : null}
    </>
  );
}

/** What can be done with a song of the book: its video is looked up when a button is pressed. */
export function useBookSong(song: BookSong): { asking: boolean; open: () => void; playNow: () => void; reserve: () => void } {
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const actions = useSongActions();
  const [asking, setAsking] = useState(false);
  const open = () => void useSearch.getState().openSong(song, country);
  /** The best known video of the song; without one that plays here the song's search opens instead. */
  const withVideo = async (act: 'playNow' | 'reserve') => {
    if (asking) return;
    setAsking(true);
    const video = (await bookVideos(song, country)).find((found) => found.playback !== 'blocked');
    setAsking(false);
    if (video) actions[act](preferVersion(video, usePrefs.getState().prefs.preferredVersion));
    else open();
  };
  return { asking, open, playNow: () => void withVideo('playNow'), reserve: () => void withVideo('reserve') };
}

function SongRow({ song }: { song: BookSong }) {
  const t = useT();
  const { asking, open, playNow, reserve } = useBookSong(song);
  const mayPlayNow = useRoom((state) => state.rights.playNow);
  return (
    <li className="flex min-w-0 items-center gap-2 py-1 pe-2" data-testid="book-song">
      <button type="button" data-testid="book-open" onClick={open} className="gk-focusable flex min-h-12 min-w-0 flex-1 select-none flex-col justify-center rounded-skin-sm px-3 py-1 text-start" translate="no">
        <span className="gk-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]" dir="auto">
          {song.title}
        </span>
        <span className="flex max-w-full items-baseline gap-2 text-sm text-muted">
          <span className="min-w-0 truncate" dir="auto">
            {song.artist}
          </span>
          {song.ky ? (
            <span className="shrink-0 tabular-nums" data-testid="book-number">
              {t('search.book.number', { number: String(song.ky) })}
            </span>
          ) : null}
        </span>
      </button>
      <span className="flex shrink-0 gap-1.5" aria-busy={asking}>
        {mayPlayNow ? <Button variant="primary" icon="play" iconOnly disabled={asking} aria-label={`${t('search.playNow')}: ${song.title}`} title={t('search.playNow')} data-testid="book-play" onClick={playNow} /> : null}
        <Button icon="plus" iconOnly disabled={asking} aria-label={`${t('search.reserve')}: ${song.title}`} title={t('search.reserve')} data-testid="book-reserve" onClick={reserve} />
      </span>
    </li>
  );
}
