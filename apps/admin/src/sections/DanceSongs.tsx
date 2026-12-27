'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { PUBLISH_SCORE, type LearnedDance } from '@gk/dance-coach';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, Notice, Spinner, cn } from '@gk/ui';
import { ConfirmButton } from '@/components/fields';
import { adminApi } from '@/lib/api';
import { hashTo } from '@/lib/focus';
import { fetchLearned } from '@/lib/learn/fetch';
import { finishScanned } from '@/lib/learn/finish';
import type { FindSong } from '@/lib/learn/finds';
import { motionItems } from '@/lib/learn/motion';
import type { ProblemBoard } from '@/lib/learn/problems';
import { ENOUGH_VIDEOS, allTags, filterRows, songRows, type DoneSongs, type SongFilter, type SongRow } from '@/lib/learn/songs';
import type { LearnAttempt, LearnedSummary, SongLinkView } from '@/lib/learn/types';
import { useTx, type Tx } from '@/lib/tx';
import { AgainSongs } from './dance/AgainSongs';
import { MotionPlayer } from './dance/MotionPlayer';
import { PROBLEM_NAMES } from './dance/ProblemPanel';
import { ScanHistory } from './dance/ScanHistory';

interface Data {
  finds: FindSong[];
  learned: LearnedSummary[];
  links: Record<string, SongLinkView[]>;
  attempts: LearnAttempt[];
  board: ProblemBoard | null;
}
/** A group being made or changed: its name before (''), its name now and the songs ticked. */
interface Grouping {
  was: string;
  name: string;
  keys: ReadonlySet<string>;
}
const TAG_MAX = 30;
/** Values of the group filter that are no group's name. */
const EVERY = '*';
const NONE = '-';

const COLUMNS = 'lg:grid lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1.3fr)_5rem_minmax(0,1.6fr)_minmax(0,1fr)_19rem] lg:items-center lg:gap-4';
const FIELD = 'gk-focusable min-h-11 rounded-skin-md border border-line bg-surface-alt px-3 text-fg placeholder:text-muted';

const stateText = (tx: Tx, row: SongRow): string => {
  if (row.upgrade === 'rescan') return tx('예전 방식으로 스캔됨', 'Scanned the earlier way');
  if (row.upgrade === 'problem') return tx(...PROBLEM_NAMES[row.problem!]);
  if (row.upgrade === 'vote') return tx('다수의 동작으로 고칠 수 있음', 'The others can put it right');
  if (row.upgrade === 'start') return tx('시작 시간은 짐작', 'Its start is a guess');
  if (row.upgrade === 'videos') return tx(`영상 ${ENOUGH_VIDEOS - row.alike}개 더 필요`, `${ENOUGH_VIDEOS - row.alike} more videos needed`);
  return tx('최신', 'Up to date');
};
const actionText = (tx: Tx, row: SongRow): string => {
  if (row.upgrade === 'rescan') return tx('다시 스캔', 'Scan again');
  if (row.upgrade === 'problem' || row.upgrade === 'vote') return tx('고치기', 'Put right');
  if (row.upgrade === 'start') return tx('들어 보기', 'Hear it');
  if (row.upgrade === 'videos') return tx('다른 안무 영상 스캔', 'Scan another video');
  return tx('열기', 'Open');
};

/** D-181 — what the operator says of a finished dance: right, scan it again, or take another dance video. */
type Answer = 'ok' | 'scan' | 'video';

/** D-171 — the finished dance with its song, as visitors get it: played in its row, and said to be right or turned down below. */
function Watch({ row, disabled, onAnswer }: { row: SongRow; disabled: boolean; onAnswer: (answer: Answer) => void }) {
  const tx = useTx();
  const { song, find } = row.item;
  const [dance, setDance] = useState<LearnedDance | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetchLearned(find.danceVideoId).then(
      (own) => {
        if (!live) return;
        setDance(own);
        setFailed(own === null);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [find.danceVideoId]);
  return (
    <div ref={showWhole} className="flex scroll-my-4 flex-col gap-2 px-2 pb-4" data-testid="songs-watching">
      {failed ? <Notice tone="danger">{tx('저장된 동작을 불러오지 못했습니다. 닫았다가 다시 눌러 주세요.', 'The stored moves could not be loaded. Close it and press again.')}</Notice> : null}
      <MotionPlayer songVideoId={song.songVideoId} danceVideoId={find.danceVideoId} offsetSec={find.offsetSec} sections={find.sections} dance={dance} mirrored={find.mirrored} stretches={[]} found={[]} tries={() => 0} shown locked={false} onRefused={() => undefined} />
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tx('검수', 'Review')}>
        {row.toReview ? (
          <Button variant="primary" disabled={disabled} onClick={() => onAnswer('ok')} data-testid="songs-ok">
            {tx('괜찮음', 'It is right')}
          </Button>
        ) : null}
        <Button variant="secondary" disabled={disabled} onClick={() => onAnswer('scan')} data-testid="songs-rescan">
          {tx('반려: 다시 스캔', 'Turn down: scan again')}
        </Button>
        <Button variant="secondary" disabled={disabled} onClick={() => onAnswer('video')} data-testid="songs-other-video">
          {tx('반려: 다른 안무 영상', 'Turn down: another video')}
        </Button>
        <p className="min-w-48 flex-1 text-sm text-muted">{tx('동작이 이상하면 다시 스캔, 다른 춤이거나 영상이 나쁘면 다른 안무 영상을 누르세요. 반려하면 바로 손님에게서 내려갑니다.', 'Wrong moves: scan again. Another dance or a poor video: another video. Turned down, visitors no longer get it.')}</p>
      </div>
    </div>
  );
}
const showWhole = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

/**
 * D-158 — 완성된 댄스곡: the songs visitors can dance, one line a song. Those whose moves can get
 * better are told apart and opened in 댄스모션검수; the operator puts songs into groups of their own;
 * a song that comes in once more is put together with the one that is here.
 */
export function DanceSongsSection() {
  const tx = useTx();
  const [data, setData] = useState<Data | null>(null);
  const [done, setDone] = useState<DoneSongs | null>(null);
  const [failed, setFailed] = useState('');
  const [note, setNote] = useState('');
  /** What became of a song turned down, and where it is taken further. */
  const [told, setTold] = useState<{ text: string; href: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<SongFilter>({ text: '', show: 'all', tag: '' });
  /** D-171: the song whose dance is watched in its row. */
  const [watched, setWatched] = useState<string | null>(null);
  const [grouping, setGrouping] = useState<Grouping | null>(null);
  const fail = (error: unknown) => setFailed(isAppError(error) ? error.message : String(error));

  const load = useCallback(async () => {
    const [finds, learned, links, attempts, board, songs] = await Promise.all([
      adminApi<{ songs: FindSong[] }>('/dance/finds'),
      adminApi<{ learned: LearnedSummary[] }>('/dance/learned'),
      adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links'),
      adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
      adminApi<ProblemBoard>('/dance/problems').catch(() => null),
      adminApi<DoneSongs>('/dance/songs'),
    ]);
    setData({ finds: finds.songs, learned: learned.learned, links: links.links, attempts: attempts.attempts, board });
    setDone(songs);
  }, []);
  useEffect(() => {
    // What was scanned since is here too.
    finishScanned().then(load).catch(fail);
  }, [load]);

  const rows = useMemo(() => (data && done ? songRows(done.songs, motionItems(data.finds, data.learned, data.links, data.attempts), data.learned, data.links, data.board) : []), [data, done]);
  const tags = allTags(rows);
  const listed = filterRows(rows, filter);
  const better = rows.filter((row) => row.upgrade !== 'none').length;
  const toReview = rows.filter((row) => row.toReview).length;
  /** D-181: said, the next one to be looked at opens. */
  const answer = (row: SongRow, said: Answer) =>
    void change(async () => {
      let queued = false;
      for (const song of row.shownWith) queued = (await adminApi<{ listed: boolean }>(`/dance/learned/${row.item.find.danceVideoId}/songs/${song}/review`, { method: 'POST', body: { answer: said } })).listed || queued;
      const at = listed.indexOf(row);
      const next = [...listed.slice(at + 1), ...listed.slice(0, at)].find((other) => other.toReview);
      await load();
      setWatched(row.toReview ? (next?.song.key ?? null) : null);
      if (said !== 'ok')
        setTold({
          text: said === 'scan' ? tx(`"${row.song.title}" 반려했습니다. 모션 스캔 차례로 돌아갔습니다.`, `"${row.song.title}" is turned down and waits to be scanned again.`) : tx(`"${row.song.title}" 반려했습니다. 이 영상을 빼고 안무영상검수로 돌아갔습니다.`, `"${row.song.title}" is turned down: this video is out, and it is back in the dance video review.`),
          href: queued || said === 'video' ? '#/dance-videos' : hashTo('dance', row.item.song.songVideoId, row.item.find.danceVideoId),
        });
      return null;
    });

  const change = async (work: () => Promise<DoneSongs | null>) => {
    setBusy(true);
    setFailed('');
    setNote('');
    setTold(null);
    try {
      const now = await work();
      if (now) setDone(now);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const put = (keys: string[], tag: string, on: boolean) => adminApi<DoneSongs>('/dance/songs/tags', { method: 'PUT', body: { keys, tag, on } });
  const holding = (tag: string) => rows.filter((row) => row.song.tags.includes(tag)).map((row) => row.song.key);
  const saveGroup = (group: Grouping) =>
    void change(async () => {
      const name = group.name.trim();
      const keys = [...group.keys];
      // Added first: a failure half way leaves a song in both groups, not in none.
      let now = await put(keys, name, true);
      const before = group.was ? holding(group.was) : holding(name);
      const gone = group.was && group.was !== name ? before : before.filter((key) => !group.keys.has(key));
      if (gone.length > 0) now = await put(gone, group.was || name, false);
      const full = now.songs.filter((song) => group.keys.has(song.key) && !song.tags.includes(name));
      if (full.length > 0) setNote(tx(`한 곡에 분류는 10개까지입니다. 넣지 못한 곡: ${full.map((song) => song.title).join(', ')}`, `A song can be in 10 groups. Not added: ${full.map((song) => song.title).join(', ')}`));
      setGrouping(null);
      setFilter({ text: '', show: 'all', tag: name });
      return now;
    });
  const startGroup = (was: string) => {
    setGrouping({ was, name: was, keys: new Set(was ? holding(was) : []) });
    setWatched(null);
    // Every song can be ticked.
    setFilter({ text: '', show: 'all', tag: '' });
  };
  const tick = (key: string) =>
    setGrouping((now) => {
      if (!now) return now;
      const keys = new Set(now.keys);
      if (!keys.delete(key)) keys.add(key);
      return { ...now, keys };
    });

  return (
    <div className="flex flex-col gap-3" data-testid="dance-songs">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-xl font-bold">{tx('완성된 댄스곡', 'Finished dance songs')}</h2>
        <p className="text-sm text-muted">{tx('손님이 춤출 수 있는 노래입니다. 스캔이 끝나면 저절로 들어오니, 시간 날 때 "검수할 것"을 봐 주세요.', 'Songs visitors can dance. They come in by themselves once scanned: look at "To review" when you have time.')}</p>
      </div>
      {failed ? <Notice tone="danger">{tx(`하지 못했습니다. 잠시 뒤 다시 해 주세요. (${failed})`, `It did not work. Try again in a while. (${failed})`)}</Notice> : null}
      {note ? <Notice tone="warning">{note}</Notice> : null}
      {told ? (
        <Notice tone="success">
          <span data-testid="songs-told">{told.text}</span>{' '}
          <a className="gk-focusable font-semibold underline" href={told.href}>
            {tx('이어서 작업하러 가기', 'Go on with it')}
          </a>
        </Notice>
      ) : null}
      {!done && !failed ? <Spinner label={tx('불러오는 중…', 'Loading…')} /> : null}
      {done ? <AgainSongs data={done} disabled={busy} onAnswered={setDone} /> : null}

      {rows.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" value={filter.text} onChange={(event) => setFilter({ ...filter, text: event.target.value })} placeholder={tx('노래나 가수로 찾기', 'Find by title or singer')} aria-label={tx('노래나 가수로 찾기', 'Find by title or singer')} className={cn(FIELD, 'w-72 max-sm:w-full')} data-testid="songs-search" />
          <div className="flex flex-wrap gap-2" role="group" aria-label={tx('모션 상태', 'State of the moves')}>
            {([
              ['all', tx('전체', 'All'), rows.length],
              ['review', tx('검수할 것', 'To review'), toReview],
              ['upgrade', tx('업그레이드할 것', 'Can get better'), better],
              ['latest', tx('최신', 'Up to date'), rows.length - better],
            ] as const).map(([id, label, count]) => (
              <Button key={id} size="sm" variant={filter.show === id ? 'primary' : 'secondary'} aria-pressed={filter.show === id} onClick={() => setFilter({ ...filter, show: id })} data-testid={`songs-show-${id}`} data-count={count}>
                {label} {count}
              </Button>
            ))}
          </div>
          {grouping ? null : (
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-sm text-muted">
                {tx('분류', 'Group')}
                <select value={filter.tag === '' ? EVERY : filter.tag === null ? NONE : `#${filter.tag}`} onChange={(event) => setFilter({ ...filter, tag: event.target.value === EVERY ? '' : event.target.value === NONE ? null : event.target.value.slice(1) })} className={cn(FIELD, 'max-w-48 pe-8')} data-testid="songs-tag">
                  <option value={EVERY}>{tx('모두', 'All')}</option>
                  {tags.map((tag) => (
                    <option key={tag} value={`#${tag}`}>
                      {tag} ({holding(tag).length})
                    </option>
                  ))}
                  <option value={NONE}>{tx('분류 없음', 'In none')}</option>
                </select>
              </label>
              {filter.tag ? (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => startGroup(filter.tag!)} data-testid="songs-group-change">
                  {tx('이 분류 고치기', 'Change this group')}
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => startGroup('')} data-testid="songs-group-new">
                {tx('+ 분류 만들기', '+ New group')}
              </Button>
            </div>
          )}
        </div>
      ) : null}

      {grouping ? (
        <form
          className="flex flex-wrap items-center gap-2 rounded-skin-md border border-primary bg-surface p-3"
          onSubmit={(event) => {
            event.preventDefault();
            saveGroup(grouping);
          }}
          data-testid="songs-grouping"
        >
          <input value={grouping.name} maxLength={TAG_MAX} onChange={(event) => setGrouping({ ...grouping, name: event.target.value })} placeholder={tx('분류 이름 (예: 아이돌, 쉬움)', 'Name (such as Idol, Easy)')} aria-label={tx('분류 이름', 'Name of the group')} className={cn(FIELD, 'w-64 max-sm:w-full')} data-testid="songs-group-name" />
          <p className="min-w-48 flex-1 text-sm text-muted">{tx(`아래에서 넣을 노래를 고르세요. ${grouping.keys.size}곡 골랐습니다.`, `Tick its songs below. ${grouping.keys.size} ticked.`)}</p>
          <Button type="submit" variant="primary" disabled={busy || !grouping.name.trim() || grouping.keys.size === 0} data-testid="songs-group-save">
            {tx('저장', 'Save')}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setGrouping(null)}>
            {tx('취소', 'Cancel')}
          </Button>
          {grouping.was ? (
            <ConfirmButton
              label={tx('분류 지우기', 'Delete the group')}
              confirmLabel={tx('지우기 (노래는 남습니다)', 'Delete (the songs stay)')}
              disabled={busy}
              testId="songs-group-delete"
              onConfirm={() =>
                void change(async () => {
                  const now = await put(holding(grouping.was), grouping.was, false);
                  setGrouping(null);
                  return now;
                })
              }
            />
          ) : null}
        </form>
      ) : null}

      {done && data && rows.length === 0 ? (
        <p className="rounded-skin-md border border-line bg-surface py-10 text-center text-muted" data-testid="songs-none">
          {tx(`아직 완성된 노래가 없습니다. 스캔이 ${PUBLISH_SCORE}점 이상으로 끝나면 여기로 옵니다.`, `No song is finished yet. One that is scanned with ${PUBLISH_SCORE} or more comes here.`)}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="rounded-skin-md border border-line bg-surface p-3">
          <div className={cn('hidden border-b border-line px-2 pb-2 text-xs text-muted', COLUMNS)} aria-hidden="true">
            <span>{tx('노래', 'Song')}</span>
            <span>{tx('안무 영상', 'Dance videos')}</span>
            <span>{tx('품질', 'Quality')}</span>
            <span>{tx('모션 상태', 'Moves')}</span>
            <span>{tx('분류', 'Groups')}</span>
            <span />
          </div>
          {listed.length === 0 ? <p className="py-8 text-center text-muted">{tx('맞는 노래가 없습니다.', 'No song matches.')}</p> : null}
          <ul className="divide-y divide-line">
            {listed.map((row) => (
              <li key={row.song.key} data-testid="songs-row" data-key={row.song.key} data-upgrade={row.upgrade}>
                <div className={cn('flex flex-col gap-1.5 px-2 py-3', COLUMNS)}>
                  <div className="flex min-w-0 items-center gap-3">
                    {grouping ? <input type="checkbox" checked={grouping.keys.has(row.song.key)} onChange={() => tick(row.song.key)} aria-label={tx(`${row.song.title} 고르기`, `Tick ${row.song.title}`)} className="gk-focusable size-6 shrink-0 accent-primary" data-testid="songs-tick" /> : null}
                    <div className="min-w-0" translate="no">
                      <p className="font-semibold break-words">{row.song.title}</p>
                      {row.song.artist ? <p className="text-sm text-muted">{row.song.artist}</p> : null}
                    </div>
                  </div>
                  <p className="text-sm">{row.videos > 1 ? tx(`${row.videos}개 중 ${row.alike}개 같은 춤`, `${row.alike} of ${row.videos} the same`) : tx('영상 1개', '1 video')}</p>
                  <p className="text-sm">
                    <b>{row.item.score === null ? '-' : tx(`${row.item.score}점`, String(row.item.score))}</b> <span className="text-xs text-muted lg:block">{tx(`스캔 ${row.scans}번`, `scanned ×${row.scans}`)}</span>
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {row.toReview ? <Badge tone="primary">{tx('검수 전', 'Not reviewed')}</Badge> : null}
                    <Badge tone={row.upgrade === 'none' ? 'success' : 'warning'}>{stateText(tx, row)}</Badge>
                  </div>
                  <p className="text-sm break-words text-muted">{row.song.tags.join(' · ') || tx('분류 없음', 'No group')}</p>
                  <div className="flex flex-wrap gap-2 lg:justify-end">
                    <Button size="sm" variant={watched === row.song.key ? 'secondary' : 'primary'} aria-expanded={watched === row.song.key} disabled={grouping !== null} onClick={() => setWatched(watched === row.song.key ? null : row.song.key)} data-testid="songs-watch">
                      {watched === row.song.key ? tx('닫기', 'Close') : tx('▶ 춤 확인', '▶ Watch')}
                    </Button>
                    <Button size="sm" variant={row.upgrade === 'none' ? 'ghost' : 'secondary'} disabled={grouping !== null} onClick={() => (row.upgrade === 'start' ? setWatched(row.song.key) : (window.location.hash = hashTo('dance', row.item.song.songVideoId, row.item.find.danceVideoId)))} data-testid="songs-open">
                      {actionText(tx, row)}
                    </Button>
                  </div>
                </div>
                {watched === row.song.key ? <Watch key={row.item.key} row={row} disabled={busy} onAnswer={(said) => answer(row, said)} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {data ? <ScanHistory songs={data.finds} stamp={data} open /> : null}
    </div>
  );
}
