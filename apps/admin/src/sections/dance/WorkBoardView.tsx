'use client';

import { useState } from 'react';
import { Badge, Button, cn } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { LIST_BOX } from '@/components/Board';
import { type FindSong } from '@/lib/learn/finds';
import { workLists, workSteps, type StepId, type WorkBoard, type WorkItem } from '@/lib/learn/work';
import { useTx } from '@/lib/tx';

const STEPS: Record<StepId, [string, string]> = {
  karaoke: ['노래방 영상 1개', 'One karaoke video'],
  dance: ['안무 영상 1개', 'One dance video'],
  mv: ['뮤직비디오 1개', 'One music video'],
  scan: ['모션 스캔 1번', 'One scan'],
  done: ['모션 완료', 'Finished'],
};
export const HELD: Record<WorkItem['reason'], [string, string]> = {
  '': ['', ''],
  pick_song: ['어떤 노래인지 모릅니다. 아래에 "가수 - 곡명"을 써 주세요.', 'Its song is not known: write "singer - song" below.'],
  no_karaoke: ['우리 앱에서 재생되는 일반 반주를 찾지 못했습니다.', 'No ordinary backing track that plays in our app was found.'],
  no_dance: ['맞는 안무 영상을 찾지 못했습니다. 서버가 더 찾아보고, 그래도 없으면 "찾아 줄 곡"에 올립니다.', 'No fitting dance video was found. The server looks further; what it cannot find is under "To find".'],
  no_solo: ['쓸 수 있는 1인 안무 영상을 찾지 못했습니다. 서버가 더 찾아보고, 그래도 없으면 "찾아 줄 곡"에 올립니다.', 'No solo dance that does was found. The server looks further; what it cannot find is under "To find".'],
  no_moves: ['스캔했지만 품질이 부족합니다. 서버가 다른 1인 안무를 찾아보고, 그래도 없으면 "찾아 줄 곡"에 올립니다.', 'Its dances were scanned, but not well enough. The server looks for another; what it cannot find is under "To find".'],
  operator: ['직접 미뤄 둔 곡입니다.', 'Put off by you.'],
};
const PRIORITY: Record<1 | 2 | 3, [string, string]> = { 1: ['1순위 링크', 'First: link'], 2: ['곡 목록', 'Song list'], 3: ['후순위', 'Last'] };

type ListId = 'waiting' | 'held' | 'motion' | 'done';
interface Props {
  work: WorkBoard;
  songs: readonly FindSong[];
  locked: boolean;
  /** D-187: the running work has nothing to do until the server has found a video. */
  waits: boolean;
  running: boolean;
  /** Songs visitors can dance to, on the work list or not (D-189: the same number as in 완성된 댄스곡). */
  finished: number | null;
  /** The list open at first. */
  initial?: ListId | null;
  /** Null where nothing can be scanned (a phone, D-184). */
  onWork: ((id: number) => void) | null;
  onOpen: (songVideoId: string) => void;
  onChange: (id: number, change: { name?: string; status?: 'waiting' | 'held' } | null) => void;
}

/** D-165 — the five steps of a song; `now`: the one the program is at. */
export function SongSteps({ item, song, now = null, tight = false }: { item: WorkItem; song: FindSong | null; now?: StepId | null; /** One line each, below one another (beside the player). */ tight?: boolean }) {
  const tx = useTx();
  return (
    <ol className={cn('grid gap-2', tight ? 'gap-1' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5')} data-testid="work-steps">
      {workSteps(item, song).map((step, index) => (
        <li key={step.id} aria-current={now === step.id ? 'step' : undefined} className={cn('rounded-skin-sm border px-3 text-sm font-semibold', tight ? 'py-1' : 'py-2', now === step.id ? 'border-primary bg-surface-alt text-fg' : step.done ? 'border-success text-success' : 'border-line text-muted')} data-testid={`work-step-${step.id}`} data-done={step.done}>
          {now === step.id ? '▶' : step.done ? '✓' : index + 1} {tx(...STEPS[step.id])}
        </li>
      ))}
    </ol>
  );
}

/** D-144 — the one song being worked on, large, and the others as four cards that open to a list. */
export function WorkBoardView({ work, songs, locked, waits, running, finished, initial = null, onWork, onOpen, onChange }: Props) {
  const tx = useTx();
  const [list, setList] = useState<ListId | null>(initial);
  const [names, setNames] = useState<Record<number, string>>({});
  const lists = workLists(work);
  const { now } = lists;
  const songOf = (item: WorkItem) => songs.find((song) => song.songVideoId === item.songVideoId) ?? null;
  const label = (item: WorkItem) => item.name || item.sourceVideoId || item.songVideoId;
  const cards: Array<{ id: ListId; title: [string, string]; count: number; hint: [string, string]; tone: string }> = [
    { id: 'waiting', title: ['대기', 'Waiting'], count: lists.waiting.length, hint: [`후순위 채널 곡 ${work.later.length}`, `${work.later.length} more from channels`], tone: '' },
    { id: 'held', title: ['보류', 'On hold'], count: lists.held.length, hint: ['막힌 이유 보기', 'See why'], tone: lists.held.length > 0 ? 'text-warning' : '' },
    { id: 'motion', title: ['스캔·완료 처리', 'Scan and finish'], count: lists.motion.length, hint: ['저절로 완료로 넘어감', 'Finished by itself'], tone: '' },
    { id: 'done', title: ['완료', 'Done'], count: finished ?? lists.done.length, hint: ['손님이 출 수 있는 곡', 'Visitors can dance them'], tone: 'text-success' },
  ];
  const row = (item: WorkItem) => (
    <li key={item.id} className="flex flex-col gap-2 border-b border-line py-2 last:border-b-0" data-testid="work-item" data-status={item.status} data-reason={item.reason} data-song={item.songVideoId}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-40 flex-1 font-semibold" translate="no">
          {label(item)}
        </span>
        <Badge tone={item.priority === 1 ? 'primary' : 'neutral'}>{tx(...PRIORITY[item.priority])}</Badge>
        {item.songVideoId && songOf(item) ? (
          <Button size="sm" variant="ghost" onClick={() => onOpen(item.songVideoId)} data-testid="work-open">
            {tx('영상 확인', 'Videos')}
          </Button>
        ) : null}
        {onWork && item.status === 'motion' && !item.scanned ? (
          <Button size="sm" variant="secondary" disabled={locked} onClick={() => onWork(item.id)} data-testid="work-scan">
            {tx('이 곡 스캔까지 하기', 'Go on to its scan')}
          </Button>
        ) : null}
        {item.status === 'waiting' ? (
          onWork && (
            <Button size="sm" variant="secondary" disabled={locked} onClick={() => onWork(item.id)} data-testid="work-this">
              {tx('이 곡 작업', 'Work on this one')}
            </Button>
          )
        ) : (
          <Button size="sm" variant="secondary" disabled={locked} onClick={() => onChange(item.id, { status: 'waiting' })} data-testid="work-again">
            {tx('다시 작업', 'Work on it again')}
          </Button>
        )}
        <ConfirmButton label={tx('빼기', 'Remove')} confirmLabel={tx('정말 빼기', 'Really')} onConfirm={() => onChange(item.id, null)} disabled={locked} testId="work-remove" />
      </div>
      {item.status === 'held' ? <p className="text-sm text-warning">{tx(...HELD[item.reason])}</p> : null}
      {item.reason === 'pick_song' || item.reason === 'no_karaoke' ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const name = names[item.id]?.trim();
            if (name) onChange(item.id, { name });
          }}
        >
          <input value={names[item.id] ?? ''} onChange={(event) => setNames({ ...names, [item.id]: event.target.value })} placeholder={tx('가수 - 곡명, 또는 노래방 영상 링크', 'Singer - song, or a karaoke video link')} aria-label={tx('이 영상의 노래', 'The song of this video')} className="gk-focusable min-h-11 min-w-48 flex-1 rounded-skin-sm border border-line bg-canvas px-3 text-fg" data-testid="work-name" />
          <Button type="submit" size="sm" variant="secondary" disabled={locked || !names[item.id]?.trim()} data-testid="work-name-save">
            {tx('이 노래로', 'Use this song')}
          </Button>
        </form>
      ) : null}
    </li>
  );
  return (
    <div className="flex flex-col gap-3" data-testid="work-board" data-total={work.items.length}>
      <section className="rounded-skin-md border border-primary bg-surface p-4" data-testid="work-now" data-song={now?.songVideoId ?? ''} data-status={now?.status ?? ''}>
        {now ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-muted">{now.status === 'doing' ? (running ? tx('지금 하는 곡', 'Working on') : tx('이어서 할 곡', 'To go on with')) : tx('다음 곡', 'Next song')}</span>
              <Badge tone={now.priority === 1 ? 'primary' : 'neutral'}>{tx(...PRIORITY[now.priority])}</Badge>
              <span className="flex-1" />
              {songOf(now) ? (
                <Button size="sm" variant="ghost" onClick={() => onOpen(now.songVideoId)} data-testid="work-now-open">
                  {tx('영상 확인', 'Videos')}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" disabled={locked} onClick={() => onChange(now.id, { status: 'held' })} data-testid="work-hold">
                {tx('이 곡 미루기', 'Put it off')}
              </Button>
            </div>
            <p className="mt-1 break-words font-display text-2xl font-bold" translate="no" data-testid="work-now-name">
              {label(now)}
            </p>
            <div className="mt-3">
              <SongSteps item={now} song={songOf(now)} />
            </div>
          </>
        ) : waits ? (
          <p data-testid="work-waits">{tx('서버가 영상을 찾고 있습니다. 이 화면과 화면 공유를 켜 두면, 찾는 대로 저절로 이어서 스캔합니다.', 'The server is looking for videos. Leave this screen and its sharing on: the scans go on by themselves once there are some.')}</p>
        ) : work.later.length > 0 ? (
          <p data-testid="work-later-next">{tx(`넣은 곡을 모두 마쳤습니다. 위 버튼을 누르면 채널에서 모은 곡 ${work.later.length}곡 가운데 첫 곡을 작업합니다.`, `All songs put in are done. The button above takes up the first of the ${work.later.length} songs from channels.`)}</p>
        ) : (
          <p className="text-muted" data-testid="work-none">{tx('작업할 곡이 없습니다. 위 칸에 1인 안무 영상 링크나 "가수 - 곡명"을 넣어 주세요.', 'No song to work on. Put in a link of a solo dance or "singer - song" above.')}</p>
        )}
      </section>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cards.map((card) => (
          <button key={card.id} type="button" aria-expanded={list === card.id} onClick={() => setList(list === card.id ? null : card.id)} className={cn('gk-focusable flex flex-col rounded-skin-md border bg-surface p-3 text-start hover:bg-surface-alt', list === card.id ? 'border-primary' : 'border-line')} data-testid={`work-card-${card.id}`} data-count={card.count}>
            <span className="text-sm font-semibold text-muted">{tx(...card.title)}</span>
            <span className={cn('font-display text-xl font-bold tabular-nums', card.tone)}>{tx(`${card.count}곡`, `${card.count}`)}</span>
            <span className="text-xs text-muted">{tx(...card.hint)}</span>
          </button>
        ))}
      </div>
      {list ? (
        <section className="rounded-skin-md border border-line bg-surface p-3" data-testid={`work-list-${list}`}>
          {list === 'motion' && lists.motion.length > 0 ? (
            <a href="#/dance" className="gk-focusable text-sm font-semibold underline" data-testid="work-to-motion">
              {tx('댄스모션검수로 가서 동작 읽기', 'Go to the motion review')}
            </a>
          ) : null}
          {list === 'done' && lists.done.length > 0 ? (
            <a href="#/dance-songs" className="gk-focusable text-sm font-semibold underline" data-testid="work-to-done">
              {tx('완성된 댄스곡에서 보기', 'See them in "Finished dance songs"')}
            </a>
          ) : null}
          <ul className={LIST_BOX}>
            {lists[list].map(row)}
            {lists[list].length === 0 ? <li className="py-2 text-sm text-muted">{tx('없습니다.', 'Nothing here.')}</li> : null}
          </ul>
          {list === 'waiting' && work.later.length > 0 ? (
            <details className="mt-2" data-testid="work-later" data-count={work.later.length}>
              <summary className="gk-focusable cursor-pointer text-sm text-muted">{tx(`채널에서 모은 후순위 곡 ${work.later.length}곡 (위 곡이 다 끝난 뒤)`, `${work.later.length} songs from channels (after all of the above)`)}</summary>
              <ul className={cn(LIST_BOX, 'pt-1 text-sm')}>
                {work.later.map((song) => (
                  <li key={song.songVideoId} className="py-1" translate="no">
                    {song.title || song.songVideoId} <span className="text-muted">×{song.videos}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
