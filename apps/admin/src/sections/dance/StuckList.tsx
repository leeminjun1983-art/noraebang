'use client';

import { useState } from 'react';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, Notice } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { useTx } from '@/lib/tx';

/** Same shapes as the server's dance repair service (apps/server/src/services/dance-repair.ts), D-183. */
export interface StuckSong {
  songVideoId: string;
  title: string;
  artist: string;
  need: 'karaoke' | 'dance' | 'solo';
  /** D-194: its karaoke video plays, but has the melody removed, chorus or another key. */
  otherVersion: boolean;
  /** D-231: nothing vouches for its karaoke video being one; the operator may say so. */
  doubted?: boolean;
  apart: number;
}
export interface StuckSongs {
  songs: StuckSong[];
  looking: number;
}
export type Given = 'taken' | 'unplayable' | 'not_karaoke' | 'unsure' | 'other_version' | 'unfit' | 'several' | 'gone';
type Text = [string, string];

const NEEDS: Record<StuckSong['need'], { badge: Text; words: string; why: Text }> = {
  karaoke: { badge: ['노래방 영상 필요', 'Karaoke video needed'], words: '노래방 MR', why: ['지금 영상은 우리 사이트에서 재생되지 않습니다. TJ 말고 다른 채널의 노래방 영상이 필요합니다.', 'Its video does not play in this site. One from another channel than TJ is needed.'] },
  dance: { badge: ['안무 영상 필요', 'Dance video needed'], words: '안무 커버 1인', why: ['처음부터 끝까지 추는 안무 영상을 못 찾았습니다. 쇼츠나 1절만 있는 영상은 쓸 수 없습니다.', 'No dance video of the whole song was found. Shorts and first verses do not do.'] },
  solo: { badge: ['1인 안무 필요', 'Solo dance needed'], words: '안무 커버 1인', why: ['찾은 영상은 여러 명이 추거나, 노래와 맞지 않거나, 스캔이 잘 안 됐습니다. 한 사람이 처음부터 끝까지 추는 영상이 필요합니다.', 'The videos found show several dancers, do not fit the song or could not be read well. One of a single dancer, from start to end, is needed.'] },
};
const OTHER_VERSION: Pick<(typeof NEEDS)['karaoke'], 'badge' | 'why'> = {
  badge: ['일반 반주 못 찾음', 'No ordinary backing track'],
  why: ['멜로디 제거, 코러스, 키 변경 영상만 있어서 이 곡은 작업하지 않습니다. 일반 반주 영상이 필요합니다.', 'Only versions without the melody, with chorus or in another key were found, so this song is not worked on. It needs the ordinary backing track.'],
};
const DOUBTED: Pick<(typeof NEEDS)['karaoke'], 'badge' | 'why'> = {
  badge: ['노래방 영상인지 확인 필요', 'Is it a karaoke video?'],
  why: ['노래방 회사 채널이 아니어서 저절로 쓰지 않습니다. 확인된 다른 영상도 못 찾았습니다. 영상을 보고 진짜 노래방 영상이면 이대로 쓰고, 아니면 다른 링크를 넣어 주세요.', 'It is not from a karaoke company, so it is not used by itself, and no sure one was found. Watch it: use it if it is a real karaoke video, or paste another link.'],
};
export const REFUSED: Record<Exclude<Given, 'taken'>, Text> = {
  unplayable: ['이 영상은 우리 사이트에서 재생되지 않습니다. 다른 영상을 넣어 주세요.', 'This video does not play in this site. Try another one.'],
  not_karaoke: ['안무 영상으로 보입니다. 이 곡에는 노래방 영상 링크가 필요합니다.', 'This looks like a dance video. The song needs a karaoke video.'],
  unsure: ['노래방 회사 채널의 영상이 아니라 진짜 노래방 영상인지 확인되지 않습니다. 직접 보셨고 맞으면 "그래도 쓰기"를 눌러 주세요.', 'It is not from a karaoke company, so nothing says that it is a real karaoke video. If you watched it and it is, press "Use it anyway".'],
  other_version: ['멜로디 제거, 코러스, 키 변경 영상입니다. 일반 반주 영상을 넣어 주세요.', 'This one has the melody removed, chorus or another key. Paste the ordinary backing track.'],
  unfit: ['노래 길이와 맞지 않거나 일부만 나오는 영상이라 쓸 수 없습니다. 다른 영상을 넣어 주세요.', 'Its length does not match the song, or it shows only a part. Try another one.'],
  several: ['여러 명이 추는 영상으로 보입니다. 한 사람이 추는 영상을 넣어 주세요.', 'Several people seem to dance in it. Try one with a single dancer.'],
  gone: ['목록에서 빠진 곡입니다. 새로고침해 주세요.', 'This song is not on the list any more. Reload the page.'],
};

export const searchUrl = (song: Pick<StuckSong, 'title' | 'artist' | 'need'>): string => `https://www.youtube.com/results?search_query=${encodeURIComponent([song.artist, song.title, NEEDS[song.need].words].filter(Boolean).join(' '))}`;

/** D-183 — the songs the server found nothing for: searched by the operator when there is time, or taken off when nobody dances to them. */
export function StuckList({ data, locked, onChanged, onOpen }: { data: StuckSongs | null; locked: boolean; onChanged: (data: StuckSongs) => void; onOpen: (songVideoId: string) => void }) {
  const tx = useTx();
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** Said at the song itself, or above the list for one that left it. */
  const [said, setSaid] = useState<{ id: string; tone: 'success' | 'warning' | 'danger'; text: string; back?: StuckSong; sure?: StuckSong } | null>(null);
  const act = async (id: string, work: () => Promise<void>) => {
    setBusy(true);
    setSaid(null);
    try {
      await work();
    } catch (error) {
      const text =
        isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED'
          ? tx('오늘 유튜브를 읽을 수 있는 횟수를 다 썼습니다. 오후 5시가 지나 다시 해 주세요.', 'YouTube cannot be asked any more today. Try again after 5 PM Korean time.')
          : isAppError(error) && error.status === 400
            ? tx('유튜브 링크가 아닙니다. 영상의 공유 링크를 붙여 넣어 주세요.', 'This is no YouTube link. Paste the link of a video.')
            : tx('하지 못했습니다. 잠시 뒤 다시 해 주세요.', 'It did not work. Try again in a while.');
      setSaid({ id, tone: 'danger', text });
    } finally {
      setBusy(false);
    }
  };
  const give = (song: StuckSong, sure = false) =>
    act(song.songVideoId, async () => {
      const { result, ...now } = await adminApi<StuckSongs & { result: Given }>(`/dance/stuck/${song.songVideoId}/link`, { method: 'POST', body: { text: links[song.songVideoId] ?? '', ...(sure ? { sure } : {}) } });
      onChanged(now);
      if (result !== 'taken') return setSaid({ id: song.songVideoId, tone: 'warning', text: tx(...REFUSED[result]), ...(result === 'unsure' ? { sure: song } : {}) });
      setLinks(({ [song.songVideoId]: _given, ...rest }) => rest);
      setSaid({ id: '', tone: 'success', text: tx(`"${song.title}" 넣었습니다. 노트북에서 "작업 시작"을 누르면 스캔까지 이어집니다.`, `"${song.title}" has its video. Press "Start" on the laptop to go on to its scan.`) });
    });
  const list = (song: StuckSong, on: boolean) =>
    act(song.songVideoId, async () => {
      onChanged(await adminApi<StuckSongs>(`/dance/stuck/${song.songVideoId}/listed`, { method: 'PUT', body: { on } }));
      setSaid(on ? { id: '', tone: 'success', text: tx(`"${song.title}" 다시 넣었습니다.`, `"${song.title}" is back.`) } : { id: '', tone: 'success', text: tx(`"${song.title}" 댄스 작업에서 뺐습니다. 노래방에서는 그대로 부를 수 있습니다.`, `"${song.title}" is off the dance work. It can still be sung.`), back: song });
    });
  /** D-231: the operator watched it: it is a karaoke video. */
  const keep = (song: StuckSong) =>
    act(song.songVideoId, async () => {
      const { songs, looking } = await adminApi<StuckSongs>(`/dance/stuck/${song.songVideoId}/keep`, { method: 'POST' });
      onChanged({ songs, looking });
      setSaid({ id: '', tone: 'success', text: tx(`"${song.title}" 지금 노래방 영상을 그대로 씁니다.`, `"${song.title}" keeps its karaoke video.`) });
    });
  const notice = said ? (
    <Notice
      tone={said.tone}
      testId="stuck-said"
      actionPlacement="end"
      action={
        said.back ? (
          <Button size="sm" variant="secondary" disabled={busy || locked} onClick={() => void list(said.back!, true)} data-testid="stuck-back">
            {tx('되돌리기', 'Undo')}
          </Button>
        ) : said.sure ? (
          <Button size="sm" variant="secondary" disabled={busy || locked} onClick={() => void give(said.sure!, true)} data-testid="stuck-sure">
            {tx('그래도 쓰기', 'Use it anyway')}
          </Button>
        ) : undefined
      }
    >
      {said.text}
    </Notice>
  ) : null;
  const here = said !== null && data?.songs.some((song) => song.songVideoId === said.id);
  if (!data) return <p className="text-muted">{tx('불러오는 중…', 'Loading…')}</p>;
  return (
    <section className="flex flex-col gap-3" aria-label={tx('찾아 줄 곡', 'Songs to find a video for')} data-testid="stuck">
      <p className="text-sm text-muted">
        {tx('서버가 찾지 못한 곡입니다. 유튜브에서 찾아 링크를 넣거나, 춤추는 곡이 아니면 빼 주세요.', 'The server found nothing for these. Find a video on YouTube and paste its link, or take the song off when nobody dances to it.')}
        {data.looking > 0 ? ` ${tx(`서버가 아직 찾고 있는 곡은 ${data.looking}곡입니다.`, `${data.looking} more are still being looked for.`)}` : ''}
      </p>
      {here ? null : notice}
      {data.songs.length === 0 ? (
        <p className="rounded-skin-md border border-line bg-surface py-10 text-center text-muted" data-testid="stuck-none">
          {tx('지금은 찾아 줄 곡이 없습니다.', 'Nothing to find now.')}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.songs.map((song) => (
            <li key={song.songVideoId} className="flex flex-col gap-3 rounded-skin-md border border-line bg-surface p-4" data-testid="stuck-song" data-song={song.songVideoId} data-need={song.need}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0" translate="no">
                  <p className="font-semibold break-words">{song.title}</p>
                  {song.artist ? <p className="text-sm text-muted">{song.artist}</p> : null}
                </div>
                <Badge tone="warning">{tx(...(song.doubted ? DOUBTED : song.otherVersion ? OTHER_VERSION : NEEDS[song.need]).badge)}</Badge>
              </div>
              <p className="text-sm text-muted">
                {tx(...(song.doubted ? DOUBTED : song.otherVersion ? OTHER_VERSION : NEEDS[song.need]).why)}{' '}
                {song.apart > 0 ? (
                  <button type="button" className="gk-focusable underline" disabled={locked} onClick={() => onOpen(song.songVideoId)} data-testid="stuck-apart">
                    {tx(`찾았지만 뺀 영상 ${song.apart}개 보기`, `See the ${song.apart} set apart`)}
                  </button>
                ) : null}
              </p>
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void give(song);
                }}
              >
                <input value={links[song.songVideoId] ?? ''} onChange={(event) => setLinks({ ...links, [song.songVideoId]: event.target.value })} placeholder={tx('유튜브 링크 붙여넣기', 'Paste the YouTube link')} aria-label={tx(`${song.title} 유튜브 링크`, `YouTube link for ${song.title}`)} className="gk-focusable min-h-11 min-w-0 flex-1 rounded-skin-sm border border-line bg-canvas px-3 text-fg placeholder:text-muted" data-testid="stuck-link" />
                <Button type="submit" variant="primary" disabled={busy || locked || !links[song.songVideoId]?.trim()} data-testid="stuck-give">
                  {tx('넣기', 'Add')}
                </Button>
              </form>
              {here && said.id === song.songVideoId ? notice : null}
              <div className="mt-auto flex flex-wrap gap-2">
                {song.doubted ? (
                  <>
                    <a href={`https://www.youtube.com/watch?v=${song.songVideoId}`} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="stuck-watch">
                      {tx('지금 영상 보기', 'Watch it')}
                    </a>
                    <Button variant="secondary" disabled={busy || locked} onClick={() => void keep(song)} data-testid="stuck-keep">
                      {tx('노래방 영상 맞음, 이대로 쓰기', 'It is one: keep it')}
                    </Button>
                  </>
                ) : null}
                <a href={searchUrl(song)} target="_blank" rel="noopener noreferrer" className="gk-focusable inline-flex min-h-11 items-center rounded-skin-md border border-line bg-surface-alt px-4 font-semibold" data-testid="stuck-search">
                  {tx('유튜브에서 찾기', 'Search YouTube')}
                </a>
                <Button variant="ghost" disabled={busy || locked} onClick={() => void list(song, false)} data-testid="stuck-not-dance">
                  {tx('댄스곡 아님', 'Not a dance song')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
