import type { Translator } from '@gk/i18n';
import type { QueueEntry } from '@gk/queue';
import { toast } from '@gk/ui';
import { songTitle } from '@/components/SongCard';
import { roomErrorKey } from '@/lib/room-messages';
import { useRoom } from '@/state/room';
import { playNow } from '@/state/session';

/**
 * Say which song was skipped and offer to sing it again: it plays at once and the song that took
 * its place goes back to the front of the list (see `playNow`). Without the right to play a song
 * now (a guest of a room) the message only says what happened.
 */
export function announceSkipped(t: Translator, entry: QueueEntry): void {
  const mayUndo = useRoom.getState().rights.playNow;
  toast.show(t('queue.skipped', { title: songTitle(entry.video, t) }), {
    ...(mayUndo
      ? {
          action: {
            label: t('common.undo'),
            onClick: () => {
              const result = playNow(entry.video);
              if (!result.ok) toast.show(t(roomErrorKey(result.error)), { tone: 'warning' });
            },
          },
        }
      : {}),
  });
}
