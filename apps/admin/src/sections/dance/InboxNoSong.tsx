'use client';

import { useState } from 'react';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { Button } from '@gk/ui';
import { adminApi } from '@/lib/api';
import type { InboxItem, SongMatch } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { Pager, pageOf } from './Pager';

/**
 * D-113 — dance videos whose noraebang song was not found surely from the title: the operator
 * picks one of the songs offered or pastes the noraebang video link, or leaves the video out.
 * 20 at a time.
 */
export function InboxNoSong({ items, onChanged }: { items: InboxItem[]; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const { shown, current, pages, first } = pageOf(items, page);

  return (
    <section className="flex flex-col gap-2" data-testid="inbox-no-song" aria-labelledby="inbox-no-song-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="inbox-no-song-title" className="font-display text-lg font-bold">
          {tx('② 곡 확인 필요', '② Song to pick')} <span className="text-base font-normal text-muted">{tx(`${items.length}개`, `${items.length}`)}</span>
        </h3>
        <Button
          size="sm"
          variant="ghost"
          disabled={items.length === 0}
          onClick={async () => {
            await adminApi('/dance/inbox/rematch', { method: 'POST' });
            await onChanged();
          }}
          data-testid="inbox-rematch"
        >
          {tx('다시 맞춰 보기', 'Match again')}
        </Button>
      </div>
      <p className="text-sm text-muted">
        {tx('제목만으로는 노래방 곡을 확실히 못 찾은 영상입니다. 곡을 모르면 익히지 않고 여기서 기다립니다. 곡을 고르면 바로 자동 익히기 목록에 들어갑니다. 설정의 "다른 표기"를 넣고 다시 맞춰 볼 수도 있어요.', 'The noraebang song could not be told surely from these titles. Pick the song and the video joins the automatic learning. You can also add other spellings in the settings and match again.')}
      </p>
      {items.length === 0 ? <p className="text-sm text-muted">{tx('없습니다.', 'Nothing.')}</p> : null}
      <ul className="flex flex-col divide-y divide-line rounded-skin-md border border-line">
        {shown.map((item) => (
          <NoSongRow key={item.danceVideoId} item={item} open={open === item.danceVideoId} onToggle={() => setOpen(open === item.danceVideoId ? null : item.danceVideoId)} onChanged={onChanged} />
        ))}
      </ul>
      <Pager total={items.length} shown={shown.length} first={first} current={current} pages={pages} onPage={setPage} testId="inbox-no-song" />
    </section>
  );
}

function NoSongRow({ item, open, onToggle, onChanged }: { item: InboxItem; open: boolean; onToggle: () => void; onChanged: () => Promise<void> }) {
  const tx = useTx();
  const [songs, setSongs] = useState<SongMatch[] | null>(null);
  const [link, setLink] = useState('');
  const linked = parseYouTubeVideoId(link.trim());

  const choose = async (songVideoId: string) => {
    await adminApi(`/dance/inbox/${item.danceVideoId}`, { method: 'PUT', body: { songVideoId } });
    await onChanged();
  };

  return (
    <li className={open ? 'bg-surface-alt' : ''} data-testid="inbox-no-song-item" data-video-id={item.danceVideoId} data-open={open}>
      <button
        type="button"
        className="gk-focusable flex min-h-11 w-full items-center gap-3 px-3 py-2 text-start text-sm"
        aria-expanded={open}
        onClick={() => {
          onToggle();
          // The songs the title may name (read from the noraebang catalogue; one provider call).
          if (!open && songs === null)
            void adminApi<{ songs: SongMatch[] }>(`/dance/song-match?danceVideoId=${encodeURIComponent(item.danceVideoId)}`).then(
              (answer) => setSongs(answer.songs),
              () => setSongs([]),
            );
        }}
        data-testid="inbox-no-song-toggle"
      >
        <span className="min-w-0 flex-1 truncate" translate="no">
          {item.title || item.danceVideoId}
        </span>
        <span className="font-mono text-muted">{item.danceVideoId}</span>
      </button>
      {open ? (
        <div className="flex flex-col gap-2 px-3 pb-3 text-sm">
          {songs === null ? <span className="text-muted" role="status">{tx('곡을 찾는 중…', 'Finding songs…')}</span> : null}
          {songs && songs.length === 0 ? <span className="text-muted">{tx('노래방 목록에서 비슷한 곡을 찾지 못했습니다.', 'No similar song in the noraebang catalogue.')}</span> : null}
          {songs && songs.length > 0 ? (
            <ul className="flex flex-wrap gap-1">
              {songs.map((song) =>
                song.videos[0] ? (
                  <li key={`${song.songTitle}|${song.artist}`}>
                    <Button size="sm" variant="secondary" onClick={() => void choose(song.videos[0]!.videoId)} data-testid="inbox-song-option">
                      {song.songTitle} - {song.artist}
                    </Button>
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-[14rem] flex-1 items-center gap-2">
              <span className="shrink-0">{tx('노래방 영상 링크', 'Noraebang video link')}</span>
              <input
                value={link}
                onChange={(event) => setLink(event.target.value)}
                className="gk-focusable min-h-11 w-full rounded-skin-md border border-line bg-surface px-2 font-mono text-fg"
                data-testid="inbox-song-link"
              />
            </label>
            <Button size="sm" variant="primary" disabled={!linked || linked === item.danceVideoId} onClick={() => linked && void choose(linked)} data-testid="inbox-song-link-save">
              {tx('이 곡으로', 'Use this song')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await adminApi(`/dance/inbox/${item.danceVideoId}`, { method: 'PUT', body: { skip: true } });
                await onChanged();
              }}
              data-testid="inbox-skip"
            >
              {tx('건너뛰기', 'Skip')}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
