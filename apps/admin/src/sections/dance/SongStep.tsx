'use client';

import { useEffect, useState } from 'react';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { Button } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { InboxItem, SongMatch } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { VideoBox, youtubeUrl } from './VideoBox';
import { Workbench, type WorkRow } from './Workbench';

/**
 * D-122 — "① 곡 확인" of 안무영상검수: dance videos whose noraebang song was not found surely from the title. The
 * songs the title may name are offered at once; "비슷한 곡 더 찾기" searches the noraebang
 * catalogue with the operator's own words; a noraebang video link can be pasted. Once the song is
 * chosen the video joins the automatic learning.
 */
export function SongStep({ items, onChanged }: { items: InboxItem[]; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [selected, setSelected] = useState<string | null>(null);
  const item = items.find((entry) => entry.danceVideoId === selected) ?? items[0] ?? null;
  const [songs, setSongs] = useState<SongMatch[] | null>(null);
  const [query, setQuery] = useState('');
  const [link, setLink] = useState('');
  const linked = parseYouTubeVideoId(link.trim());

  const find = (danceVideoId: string, words: string, limit: number) => {
    setSongs(null);
    const q = words.trim() ? `&q=${encodeURIComponent(words.trim())}` : '';
    void adminApi<{ songs: SongMatch[] }>(`/dance/song-match?danceVideoId=${encodeURIComponent(danceVideoId)}&limit=${limit}${q}`).then(
      (answer) => setSongs(answer.songs),
      () => setSongs([]),
    );
  };
  const itemId = item?.danceVideoId ?? null;
  useEffect(() => {
    setQuery('');
    setLink('');
    if (itemId) find(itemId, '', 5);
  }, [itemId]);

  const choose = async (songVideoId: string) => {
    if (!item) return;
    await adminApi(`/dance/inbox/${item.danceVideoId}`, { method: 'PUT', body: { songVideoId } });
    await onChanged();
  };

  const rows: WorkRow[] = items.map((entry) => ({ id: entry.danceVideoId, title: entry.title, sub: entry.source === 'channel' ? tx('채널에서 가져옴', 'From a channel') : tx('붙여 넣음', 'Pasted') }));

  const main = item ? (
    <>
      <h3 className="font-display text-xl font-bold" translate="no">
        {item.title || item.danceVideoId}
      </h3>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <VideoBox videoId={item.danceVideoId} testId="song-step-player" />
        <div className="flex flex-col gap-3">
          <h4 className="font-bold">{tx('이 안무의 노래방 곡을 고르세요', 'Pick the noraebang song of this dance')}</h4>
          {songs === null ? <p className="text-sm text-muted" role="status">{tx('곡을 찾는 중…', 'Finding songs…')}</p> : null}
          {songs && songs.length === 0 ? <p className="text-sm text-muted">{tx('노래방 목록에서 비슷한 곡을 찾지 못했습니다. 아래에서 다른 말로 찾아 보세요.', 'No similar song in the noraebang catalogue. Search with other words below.')}</p> : null}
          {songs && songs.length > 0 ? (
            <ul className="flex flex-col gap-1" data-testid="song-step-options">
              {songs.map((song) =>
                song.videos[0] ? (
                  <li key={`${song.songTitle}|${song.artist}`}>
                    <Button variant="secondary" className="w-full justify-start" onClick={() => void choose(song.videos[0]!.videoId)} data-testid="inbox-song-option">
                      {song.songTitle} - {song.artist}
                      <span className="text-muted">
                        {' '}
                        · {tx(`노래방 ${song.videos.length}곳`, `${song.videos.length} channel(s)`)}
                      </span>
                    </Button>
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') find(item.danceVideoId, query, 10);
              }}
              placeholder={tx('곡명이나 가수 (예: 뱅뱅뱅 빅뱅)', 'Song or singer (e.g. Bang Bang Bang BIGBANG)')}
              aria-label={tx('곡명이나 가수', 'Song or singer')}
              className="gk-focusable min-h-11 min-w-[12rem] flex-1 rounded-skin-sm border border-line bg-canvas px-2 text-fg"
              data-testid="song-step-query"
            />
            <Button variant="secondary" onClick={() => find(item.danceVideoId, query || item.title, 10)} data-testid="song-step-more">
              {tx('비슷한 곡 더 찾기', 'Find similar songs')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={link}
              onChange={(event) => setLink(event.target.value)}
              placeholder={tx('또는 노래방 영상 링크', 'Or a noraebang video link')}
              aria-label={tx('노래방 영상 링크', 'Noraebang video link')}
              className="gk-focusable min-h-11 min-w-[12rem] flex-1 rounded-skin-sm border border-line bg-canvas px-2 font-mono text-fg"
              data-testid="inbox-song-link"
            />
            <Button variant="primary" disabled={!linked || linked === item.danceVideoId} onClick={() => linked && void choose(linked)} data-testid="inbox-song-link-save">
              {tx('이 곡으로', 'Use this song')}
            </Button>
          </div>
        </div>
      </div>
    </>
  ) : (
    <p className="text-muted">{tx('곡을 고를 영상이 없습니다.', 'No video waits for its song.')}</p>
  );

  const actions = item ? (
    <>
      <ConfirmButton
        label={tx('목록에서 빼기', 'Take off the list')}
        confirmLabel={tx('정말 빼기', 'Really take off')}
        onConfirm={async () => {
          await adminApi(`/dance/exclude/${item.danceVideoId}`, { method: 'POST', body: { title: item.title } });
          await onChanged();
        }}
        testId="inbox-exclude"
      />
      <span className="ms-auto" />
      <a href={youtubeUrl(item.danceVideoId)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="inbox-youtube">
        {tx('유튜브에서 보기', 'Open on YouTube')}
      </a>
    </>
  ) : null;

  return (
    <Workbench
      testId="inbox-no-song"
      hint={tx('제목만으로 곡을 확실히 못 찾은 영상입니다. 곡을 고르면 바로 자동 스캔 목록에 들어갑니다.', 'The song could not be told surely from the title. Pick it and the video joins the learning.')}
      rows={rows}
      selected={item?.danceVideoId ?? null}
      onSelect={setSelected}
      empty={tx('없습니다.', 'Nothing.')}
      head={
        <Button
          variant="ghost"
          disabled={items.length === 0}
          onClick={async () => {
            await adminApi('/dance/inbox/rematch', { method: 'POST' });
            await onChanged();
          }}
          data-testid="inbox-rematch"
        >
          {tx('모두 다시 맞춰 보기', 'Match all again')}
        </Button>
      }
      main={main}
      actions={actions}
    />
  );
}
