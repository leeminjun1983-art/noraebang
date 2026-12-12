'use client';

import { useState } from 'react';
import { Button, Icon, Notice } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { useRoom, type RoomPageKind } from '@/state/room';
import { RoomDialog } from './RoomDialog';

/**
 * The room button of the page header: opens a room on the start screen, and shows the room this
 * page is in (how many people, and whether the connection is up).
 */
export function RoomButton({ kind }: { kind: RoomPageKind }) {
  const t = useT();
  const enabled = useFeature('rooms');
  const phase = useRoom((state) => state.phase);
  const count = useRoom((state) => state.snapshot?.members.length ?? 0);
  const online = useRoom((state) => state.connection === 'online');
  const [open, setOpen] = useState(false);
  const inRoom = phase === 'active';
  // Switched off by the operator: nothing to offer — but a room that is still open stays reachable.
  if (!enabled && !inRoom) return null;

  const label = inRoom ? `${t('room.title')}: ${t('room.memberCount', { count })}${online ? '' : ` — ${t('room.reconnecting')}`}` : t('room.connectPhones');
  return (
    <>
      <Button variant={inRoom ? 'secondary' : 'ghost'} icon={inRoom ? 'users' : 'qr'} iconOnly={!inRoom} aria-label={label} title={label} data-testid="open-room" data-room={inRoom ? 'active' : 'none'} className={inRoom ? 'px-3' : undefined} onClick={() => setOpen(true)}>
        {inRoom ? (
          <span className="inline-flex items-center gap-1 tabular-nums" aria-hidden="true" data-testid="open-room-count">
            {count}
            {online ? null : <Icon name="alert" className="text-warning" />}
          </span>
        ) : null}
      </Button>
      <RoomDialog open={open} onClose={() => setOpen(false)} kind={kind} />
    </>
  );
}

/** A line under the header while the room cannot be reached: what is shown may be out of date. */
export function RoomStatusBar() {
  const t = useT();
  const phase = useRoom((state) => state.phase);
  const connection = useRoom((state) => state.connection);
  if ((phase !== 'active' && phase !== 'starting') || connection === 'online' || connection === null) return null;
  // The very first connection usually takes a moment: no warning for that.
  if (phase === 'starting' && connection === 'connecting') return null;
  return (
    <Notice tone="warning" testId="room-status-bar" className="mx-3 mt-2 md:mx-auto md:w-full md:max-w-3xl">
      <span data-status={connection}>{connection === 'offline' ? t('room.offlineHint') : t('room.reconnecting')}</span>
    </Notice>
  );
}
