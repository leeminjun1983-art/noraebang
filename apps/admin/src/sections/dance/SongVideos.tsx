'use client';

import { useState } from 'react';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { Button, cn } from '@gk/ui';
import { scannedOfSong } from '@/lib/learn/problems';
import type { MotionItem } from '@/lib/learn/motion';
import { useTx } from '@/lib/tx';

/** Scanned videos of a song from which on most of them can tell what is right. */
export const VOTE_FROM = 3;
const percent = (share: number): number => Math.max(1, Math.round(share * 100));

/**
 * D-157 — the dance videos of the open one's song that were scanned: which one this is, how often
 * it was scanned, what they say together, and one more to scan.
 */
export function SongVideos({ item, items, hasNext, locked, onOpen, onMore, onLink, onVote }: {
  item: MotionItem;
  items: readonly MotionItem[];
  /** Another video of the song is known; otherwise one is looked for. */
  hasNext: boolean;
  locked: boolean;
  onOpen: (item: MotionItem) => void;
  onMore: () => void;
  onLink: (danceVideoId: string) => void;
  onVote: (danceVideoId: string) => void;
}) {
  const tx = useTx();
  const [link, setLink] = useState('');
  const linked = parseYouTubeVideoId(link.trim());
  const scanned = scannedOfSong(items, item.song.songVideoId);
  const base = item.learned?.mergedInto ? (scanned.find((one) => one.find.danceVideoId === item.learned!.mergedInto) ?? item) : item;
  const votes = base.learned?.votes ?? null;
  const missing = VOTE_FROM - (votes?.videos ?? scanned.length);
  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-3 text-sm" aria-label={tx('이 곡의 안무 영상', 'Dance videos of this song')} data-testid="song-videos" data-scanned={scanned.length} data-alike={votes?.videos ?? ''}>
      <h3 className="font-bold">{tx(`이 곡에서 스캔한 영상 ${scanned.length}개`, `${scanned.length} scanned of this song`)}</h3>
      <ol className="flex flex-col gap-1">
        {scanned.map((one, index) => (
          <li key={one.key}>
            <button type="button" aria-pressed={one.key === item.key} onClick={() => onOpen(one)} className={cn('gk-focusable flex min-h-9 w-full flex-col rounded-skin-sm border px-2 py-1 text-start', one.key === item.key ? 'border-primary bg-surface-alt' : 'border-transparent hover:bg-surface-alt')} data-testid="song-video" data-video-id={one.find.danceVideoId} data-scans={one.learned?.scans ?? 1}>
              <span className="font-semibold">{tx(`${index + 1}번째 영상 · ${one.score ?? '-'}점`, `Video ${index + 1} · ${one.score ?? '-'}`)}</span>
              <span className="text-xs text-muted">{tx(`스캔 ${one.learned?.scans ?? 1}번`, `scanned ×${one.learned?.scans ?? 1}`)}{one.state === 'merged' ? tx(' · 동작이 같아 합침', ' · merged') : one.state === 'shown' ? tx(' · 손님이 쓰는 중', ' · in use') : ''}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted" data-testid="song-votes">
        {votes && missing <= 0
          ? tx(`${votes.scanned}개 중 ${votes.videos}개가 같은 안무입니다. `, `${votes.videos} of ${votes.scanned} are the same dance. `) +
            (votes.corrected > 0
              ? votes.pending
                ? tx(`이 영상만 다르게 춘 곳이 ${percent(votes.corrected)}% 있습니다.`, `This one alone differs in ${percent(votes.corrected)}%.`)
                : tx(`다수와 다른 ${percent(votes.corrected)}%를 다수의 동작으로 고쳤습니다.`, `${percent(votes.corrected)}% was put right by the others.`)
              : tx('다수와 다른 곳이 없습니다.', 'Nothing differs from the others.')) +
            (votes.split > 0 ? tx(` 영상마다 달라 사람이 볼 곳 ${percent(votes.split)}%.`, ` ${percent(votes.split)}% differs in every video: look yourself.`) : '')
          : (votes && votes.scanned > votes.videos
              ? votes.videos === 1
                ? tx('다른 영상은 이 영상과 춤이 달라 비교에 쓰지 않았습니다. ', 'The other videos show another dance and are not counted. ')
                : tx(`스캔한 ${votes.scanned}개 중 ${votes.videos}개만 춤이 같습니다. `, `Only ${votes.videos} of the ${votes.scanned} show the same dance. `)
              : '') + tx(`춤이 같은 영상이 ${VOTE_FROM}개 되면 그중 2개 이상이 같은 동작을 맞는 동작으로 씁니다. ${Math.max(1, missing)}개 더 스캔해 주세요.`, `With ${VOTE_FROM} videos of the same dance, what two or more show is taken as right. Scan ${Math.max(1, missing)} more.`)}
      </p>
      {votes?.pending ? (
        <Button size="sm" variant="primary" disabled={locked} onClick={() => onVote(base.find.danceVideoId)} data-testid="song-vote">
          {tx('다수의 동작으로 고치기', 'Put right by the others')}
        </Button>
      ) : null}
      {item.song.songVideoId ? (
        <>
          {hasNext ? null : <p className="text-xs text-muted">{tx('찾아 둔 다른 영상이 없어, 누르면 유튜브에서 먼저 찾습니다.', 'No other video is known: it is looked for on YouTube first.')}</p>}
          <Button size="sm" variant="secondary" disabled={locked} onClick={onMore} data-testid="song-more">
            {tx('다른 안무 영상 스캔', 'Scan another video')}
          </Button>
          <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); if (linked) { setLink(''); onLink(linked); } }}>
            <input value={link} onChange={(event) => setLink(event.target.value)} placeholder={tx('안무 영상 링크', 'Dance video link')} aria-label={tx('스캔할 안무 영상 링크', 'Link of a dance video to scan')} className="gk-focusable min-h-9 min-w-0 flex-1 rounded-skin-sm border border-line bg-canvas px-2 text-fg" data-testid="song-link" />
            <Button type="submit" size="sm" variant="secondary" disabled={locked || !linked} data-testid="song-link-go">
              {tx('스캔', 'Scan')}
            </Button>
          </form>
        </>
      ) : null}
    </section>
  );
}
