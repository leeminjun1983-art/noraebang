'use client';

import { useState } from 'react';
import { Button } from '@gk/ui';
import { songTitle } from '@/components/SongCard';
import { useT } from '@/i18n/I18nProvider';
import { RoomDialog } from '@/features/room/RoomDialog';
import { useFeature } from '@/state/config';
import { useRoom } from '@/state/room';
import { parkedEntry, useSession } from '@/state/session';
import { useUi } from '@/state/ui';

/**
 * The top of the home screen, under the search box: what is reserved (one tap to the queue) and
 * singing together with a TV and other phones. Shown only where it applies — a phone that already
 * joined a room has nothing to join.
 */
export function HomeShortcuts() {
  const t = useT();
  const roomsOn = useFeature('rooms');
  const inRoom = useRoom((state) => state.phase === 'active');
  // A song parked by a fresh launch (D-097) is the first of the reserved songs here, one tap from playing.
  const parked = useSession(parkedEntry);
  const waiting = useSession((state) => state.queue.items.length) + (parked ? 1 : 0);
  const next = useSession((state) => parked?.video ?? state.queue.items[0]?.video ?? null);
  const [roomOpen, setRoomOpen] = useState(false);

  return (
    <>
      {waiting > 0 && next ? (
        <section className="flex flex-col gap-2 rounded-skin-lg border border-line bg-surface p-3" data-testid="home-continue">
          <h2 className="font-display text-lg font-bold">{t('home.continue.title')}</h2>
          <p className="text-muted [overflow-wrap:anywhere]" dir="auto">
            {t('home.continue.body', { count: waiting, title: songTitle(next, t) })}
          </p>
          <div className="flex flex-wrap gap-2">
            {parked ? (
              <Button variant="primary" icon="play" data-testid="home-continue-play" onClick={() => useSession.getState().unpark()}>
                {t('search.playNow')}
              </Button>
            ) : null}
            <Button icon="queue" data-testid="home-continue-open" onClick={() => useUi.getState().show('queue')}>
              {t('home.continue.open')}
            </Button>
          </div>
        </section>
      ) : null}
      {roomsOn && !inRoom ? (
        <section className="flex flex-col gap-2 rounded-skin-lg border border-line bg-surface p-3" data-testid="home-together">
          <h2 className="font-display text-lg font-bold">{t('home.together.title')}</h2>
          <p className="text-muted">{t('home.together.body')}</p>
          <Button variant="primary" icon="qr" className="self-start" data-testid="home-together-open" onClick={() => setRoomOpen(true)}>
            {t('room.connectPhones')}
          </Button>
          <RoomDialog open={roomOpen} onClose={() => setRoomOpen(false)} kind="stage" />
        </section>
      ) : null}
    </>
  );
}
