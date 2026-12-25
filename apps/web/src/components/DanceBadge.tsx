'use client';

import { useEffect } from 'react';
import { Badge, Icon } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { useLearnedSongs } from '@/state/learned-songs';

/** Ask whether the coach learned this song (once per visit, in batches with the others on screen). */
export function useWantDanceMark(videoId: string): void {
  const on = useFeature('danceCoach');
  useEffect(() => {
    if (on) useLearnedSongs.getState().want([videoId]);
  }, [on, videoId]);
}

/**
 * D-104 — "Dance": the dance coach learned this song's choreography. Nothing for other songs.
 * Not selectable: a tap on the word would make Chrome on Android open its dictionary sheet (D-159).
 */
export function DanceBadge({ videoId }: { videoId: string }) {
  const t = useT();
  const on = useFeature('danceCoach');
  const learned = useLearnedSongs((state) => state.known[videoId] === true);
  useWantDanceMark(videoId);
  if (!on || !learned) return null;
  return (
    <span data-testid="song-dance-badge" title={t('dance.badge.label')} className="inline-flex select-none">
      <Badge tone="accent">
        <Icon name="dance" size="1em" aria-hidden="true" />
        {t('dance.badge')}
        <span className="sr-only">{` — ${t('dance.badge.label')}`}</span>
      </Badge>
    </span>
  );
}
