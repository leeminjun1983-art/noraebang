import type { Translator } from '@gk/i18n';
import type { QueueEntry } from '@gk/queue';
import { toast } from '@gk/ui';
import { roomErrorKey } from '@/features/room/messages';
import { restoreRemoved } from '@/state/session';

/**
 * Say that a reservation was removed and offer to put it back where it was. When putting it back
 * is refused (the list is full, the room is offline), the message says why instead of doing nothing.
 */
export function announceRemoved(t: Translator, entry: QueueEntry, index: number, title: string): void {
  toast.show(t('queue.removed', { title }), {
    action: {
      label: t('common.undo'),
      onClick: () => {
        const result = restoreRemoved(entry, index);
        if (!result.ok) toast.show(t(roomErrorKey(result.error)), { tone: 'warning' });
      },
    },
  });
}
