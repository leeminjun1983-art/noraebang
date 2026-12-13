import { guessCountry } from '@gk/i18n';
import type { PlaybackOutcome } from '@gk/shared-types';
import { useConfig } from '@/state/config';
import { usePrefs } from '@/state/prefs';
import { useSearch } from '@/state/search';
import { api } from './api';

/**
 * Tell the server how playing a video in the official player went (played / refused). The search
 * provider cannot say in advance whether a rights holder blocks playback on other websites, so
 * the result of real playback is what the search ranking learns from. Sent once per video and
 * outcome per page visit; only the video id, the country used for search and the outcome leave
 * the browser. A failed report is dropped silently — it must never disturb playback.
 */
const sent = new Set<string>();

function searchCountry(locale: string): string | null {
  const chosen = usePrefs.getState().prefs.country;
  if (chosen) return chosen;
  const { config, device } = useConfig.getState();
  return guessCountry({ serverHint: config.geo.country, timeZone: device.timeZone, languages: device.languages, locale }).country;
}

export function reportPlayback(videoId: string, outcome: PlaybackOutcome, locale: string, code?: string): void {
  // What the visitor sees must change at once, also when the server cannot be told.
  useSearch.getState().markPlayback(videoId, outcome);
  const key = `${videoId}:${outcome}`;
  if (sent.has(key)) return;
  sent.add(key);
  if (sent.size > 500) sent.clear();
  const country = searchCountry(locale);
  void api('/api/playback', {
    method: 'POST',
    body: { videoId, outcome, ...(country ? { country } : {}), ...(code ? { code } : {}) },
    timeoutMs: 8000,
  }).catch(() => {
    sent.delete(key);
  });
}

/** For tests. */
export function resetPlaybackReports(): void {
  sent.clear();
}
