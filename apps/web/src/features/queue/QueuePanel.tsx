'use client';

import { useState } from 'react';
import { queueStats, type QueueCommand, type QueueEntry } from '@gk/queue';
import { formatDuration } from '@gk/shared-types';
import { Badge, Button, EmptyState, Notice, Panel, Switch, toast } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { AdSlot } from '@/components/AdSlot';
import { useReserverName } from '@/lib/reserver-name';
import { roomErrorKey } from '@/lib/room-messages';
import { announceRemoved } from './undo-remove';
import { Thumbnail, announceRequeued, songTitle } from '@/components/SongCard';
import { useRoom } from '@/state/room';
import { clearPlaybackPosition, useSession, whenDone, type SessionResult } from '@/state/session';
import { openSearch } from '@/state/ui';
import { DanceBadge, useWantDanceMark } from '@/components/DanceBadge';
import { useFeature } from '@/state/config';
import { useLearnedSongs } from '@/state/learned-songs';

/** Artist (or channel), length and who reserved the song. */
function entryByline(entry: QueueEntry, addedBy: string): string {
  return [entry.video.artist || entry.video.channelTitle, formatDuration(entry.video.durationSec), addedBy].filter(Boolean).join(' · ');
}

/** The song on screen — shown apart from the waiting songs (work order §6). */
function CurrentRow({ entry }: { entry: QueueEntry }) {
  const t = useT();
  const reserver = useReserverName();
  return (
    <div className="flex items-center gap-2.5 rounded-skin-md border border-primary-text bg-surface-alt p-2" data-testid="queue-current" data-entry-id={entry.id} data-video-id={entry.video.videoId}>
      <Thumbnail videoId={entry.video.videoId} className="w-20" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap gap-1">
          <Badge tone="primary">{t('queue.now')}</Badge>
          <DanceBadge videoId={entry.video.videoId} />
        </p>
        <p dir="auto" className="gk-clamp-2 font-semibold leading-snug">{songTitle(entry.video, t)}</p>
        <p className="truncate text-sm text-muted">{entryByline(entry, t('queue.addedBy', { name: reserver(entry) }))}</p>
      </div>
    </div>
  );
}

/** Run a queue command and say why when it was refused (in a room: no connection, or not allowed). */
function useQueueActions(): (command: QueueCommand) => SessionResult {
  const t = useT();
  const dispatch = useSession((state) => state.dispatch);
  return (command) => {
    const result = dispatch(command);
    if (!result.ok) toast.show(t(roomErrorKey(result.error)), { tone: 'warning' });
    return result;
  };
}

function WaitingRow({ entry, index, count }: { entry: QueueEntry; index: number; count: number }) {
  const t = useT();
  const reserver = useReserverName();
  const dispatch = useQueueActions();
  // In a room the host decides what guests may do; a guest can always cancel their own songs.
  const rights = useRoom((state) => state.rights);
  const mine = useRoom((state) => state.me === null || state.me.id === entry.addedBy.id);
  // "Mine" is only worth saying where others reserve too: in a room.
  const markMine = useRoom((state) => state.me !== null && state.me.id === entry.addedBy.id);
  const danceOn = useFeature('danceCoach');
  useWantDanceMark(entry.video.videoId);
  // The dance mark asks for itself; the row only needs to know whether there is one to show.
  const learned = useLearnedSongs((state) => state.known[entry.video.videoId] === true) && danceOn;
  const title = songTitle(entry.video, t);
  const order = index + 1;
  const removeButton =
    rights.removeAny || mine ? (
      <Button
        variant="ghost"
        icon="trash"
        iconOnly
        aria-label={t('queue.remove')}
        title={t('queue.remove')}
        data-testid="queue-remove"
        onClick={(event) => {
          // The row goes away: the focus moves on to the next song's button instead of being lost.
          const row = event.currentTarget.closest('li');
          const focused = event.detail === 0; // pressed with the keyboard
          const neighbour = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('[data-testid="queue-remove"]');
          whenDone(dispatch({ type: 'remove', entryId: entry.id }), () => {
            announceRemoved(t, entry, index, title);
            if (focused && neighbour?.isConnected) neighbour.focus();
          });
        }}
      />
    ) : null;
  return (
    <li className="flex flex-col gap-1.5 rounded-skin-md border border-line bg-surface p-2" data-testid="queue-item" data-entry-id={entry.id} data-video-id={entry.video.videoId}>
      <div className="flex items-center gap-2.5">
        <span className="w-7 shrink-0 text-center font-display text-lg font-bold tabular-nums text-muted" aria-label={t('queue.order', { n: order })} data-testid="queue-order">
          {order}
        </span>
        <Thumbnail videoId={entry.video.videoId} className="w-20" />
        <div className="min-w-0 flex-1">
          {index === 0 || markMine || learned ? (
            <p className="flex flex-wrap gap-1">
              {index === 0 ? (
                <span data-testid="queue-next-badge">
                  <Badge tone="primary">{t('player.upNext')}</Badge>
                </span>
              ) : null}
              {markMine ? (
                <span data-testid="queue-mine-badge">
                  <Badge tone="success">{t('queue.mine')}</Badge>
                </span>
              ) : null}
              <DanceBadge videoId={entry.video.videoId} />
            </p>
          ) : null}
          <p className="gk-clamp-2 font-semibold leading-snug" dir="auto" data-testid="queue-title">
            {title}
          </p>
          <p className="truncate text-sm text-muted" data-testid="queue-byline">
            {entryByline(entry, t('queue.addedBy', { name: reserver(entry) }))}
          </p>
        </div>
        {/* A guest who may not change the order has one button at most: it sits next to the song. */}
        {rights.reorder ? null : removeButton}
      </div>
      {rights.reorder ? (
        <div className="flex flex-wrap items-center justify-end gap-1" data-testid="queue-actions">
          <Button
            variant="ghost"
            icon="play"
            iconOnly
            aria-label={t('queue.jump')}
            title={t('queue.jump')}
            data-testid="queue-jump"
            onClick={() => {
              clearPlaybackPosition();
              const before = useSession.getState().queue.current;
              const result = dispatch({ type: 'jump', entryId: entry.id });
              if (result.ok) announceRequeued(t, before, result.state);
            }}
          />
          <Button
            variant="ghost"
            icon="top"
            iconOnly
            disabled={index === 0}
            aria-label={t('queue.playNext')}
            title={t('queue.playNext')}
            data-testid="queue-play-next"
            onClick={() => {
              whenDone(dispatch({ type: 'playNext', entryId: entry.id }), () => toast.show(t('queue.movedNext', { title }), { tone: 'success', durationMs: 2500 }));
            }}
          />
          <Button variant="ghost" icon="up" iconOnly disabled={index === 0} aria-label={t('queue.moveUp')} title={t('queue.moveUp')} data-testid="queue-up" onClick={() => dispatch({ type: 'move', entryId: entry.id, toIndex: index - 1 })} />
          <Button
            variant="ghost"
            icon="down"
            iconOnly
            disabled={index === count - 1}
            aria-label={t('queue.moveDown')}
            title={t('queue.moveDown')}
            data-testid="queue-down"
            onClick={() => dispatch({ type: 'move', entryId: entry.id, toIndex: index + 1 })}
          />
          {removeButton}
        </div>
      ) : null}
    </li>
  );
}

/**
 * M04 reservation queue: the current song, the waiting songs in order with who reserved them,
 * and the actions of work order §6 (cancel, reorder, play next, play now, clear all).
 */
export function QueuePanel() {
  const t = useT();
  const queue = useSession((state) => state.queue);
  const dispatch = useQueueActions();
  const rights = useRoom((state) => state.rights);
  const [confirmClear, setConfirmClear] = useState(false);
  const stats = queueStats(queue);
  const total = formatDuration(stats.totalDurationSec);
  const waiting = queue.items.length;

  return (
    <Panel
      title={t('queue.title')}
      testId="queue-panel"
      className="max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none"
      actions={
        <>
          <Badge tone={waiting > 0 ? 'primary' : 'neutral'}>
            <span data-testid="queue-count" data-count={waiting}>
              {t('queue.count', { count: waiting })}
            </span>
          </Badge>
          {waiting > 0 && rights.reorder ? (
            <Button size="md" variant="ghost" icon="trash" data-testid="queue-clear" onClick={() => setConfirmClear(true)}>
              {t('queue.clear')}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-3 p-3">
        {confirmClear && waiting > 0 ? (
          <Notice
            tone="warning"
            title={t('queue.clearConfirm')}
            testId="queue-clear-confirm"
            action={
              <>
                <Button
                  variant="danger"
                  data-testid="queue-clear-yes"
                  onClick={() => {
                    setConfirmClear(false);
                    whenDone(dispatch({ type: 'clear' }), () => toast.show(t('queue.cleared'), { tone: 'success' }));
                  }}
                >
                  {t('queue.clear')}
                </Button>
                <Button onClick={() => setConfirmClear(false)}>{t('common.cancel')}</Button>
              </>
            }
          />
        ) : null}

        {queue.current ? <CurrentRow entry={queue.current} /> : null}

        {waiting === 0 ? (
          <EmptyState
            icon="queue"
            title={t('queue.empty')}
            body={t('queue.emptyHint')}
            testId="queue-empty"
            action={
              <Button icon="search" className="md:hidden" onClick={openSearch}>
                {t('nav.search')}
              </Button>
            }
          />
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
              <span className="font-semibold">{t('queue.waiting')}</span>
              {total ? <span data-testid="queue-total">{stats.unknownDurations > 0 ? t('queue.totalAtLeast', { duration: total }) : t('queue.totalDuration', { duration: total })}</span> : null}
            </p>
            <ol className="flex flex-col gap-2" data-testid="queue-list">
              {queue.items.map((entry, index) => (
                <WaitingRow key={entry.id} entry={entry} index={index} count={waiting} />
              ))}
            </ol>
          </>
        )}

        <AdSlot slot="queue" />

        {/* A rule of the queue: in a room it is the host's to set. */}
        {rights.manage ? (
          <div className="border-t border-line pt-1">
            <Switch
              label={t('queue.allowDuplicates')}
              checked={queue.settings.allowDuplicates}
              testId="queue-allow-duplicates"
              onChange={(allowDuplicates) => dispatch({ type: 'updateSettings', settings: { allowDuplicates } })}
            />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
