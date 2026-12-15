'use client';

import type { QueueEntry } from '@gk/queue';
import { useT } from '@/i18n/I18nProvider';

/** Who reserved the song, as shown next to it (now playing, the queue, the TV). */
export function useReserverName(): (entry: QueueEntry) => string {
  const t = useT();
  return (entry) => entry.addedBy.name || t('settings.nicknameDefault');
}
