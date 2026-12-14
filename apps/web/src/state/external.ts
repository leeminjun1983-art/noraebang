'use client';

import { create } from 'zustand';
import { readJson, writeJson } from '@gk/user-prefs';
import type { QueueEntry } from '@gk/queue';
import { browserStore } from './prefs';

/**
 * "This song is being sung on YouTube itself."
 *
 * Some videos may only be played on YouTube (the owner does not allow other websites, or not in
 * this country). Nothing is worked around: the visitor opens the video on YouTube, and this page
 * keeps the reservation list going. YouTube tells this page nothing about what happens there, so
 * the end of the song is an estimate from the length of the video, counted from the moment the
 * link was opened; the visitor can always say "done" earlier or ask for more time.
 *
 * Kept in the browser's storage so that coming back from the YouTube app (a phone may reload the
 * page meanwhile) continues where it was.
 */
export interface ExternalPlayback {
  entryId: string;
  videoId: string;
  /** When the video was opened on YouTube (epoch milliseconds). */
  startedAt: number;
  /** Seconds until the song is taken to be over; null when the length of the video is unknown. */
  lengthSec: number | null;
}

/** Ads and the time it takes to get there are unknown; a little slack avoids cutting off the end. */
export const EXTERNAL_GRACE_SEC = 5;
export const EXTERNAL_MORE_SEC = 30;
const EXTERNAL_KEY = 'gk.external.v1';
/** A link opened this long ago without the song coming on screen is forgotten. */
const PENDING_MS = 15_000;

interface ExternalStore {
  active: ExternalPlayback | null;
  /** A video opened on YouTube from a list, before its reservation is on screen. */
  pending: { videoId: string; at: number } | null;
}

function restore(): ExternalPlayback | null {
  if (typeof window === 'undefined') return null;
  const raw = readJson(browserStore(), EXTERNAL_KEY) as Partial<ExternalPlayback> | null;
  if (!raw || typeof raw !== 'object') return null;
  if (
    typeof raw.entryId !== 'string' ||
    typeof raw.videoId !== 'string' ||
    typeof raw.startedAt !== 'number' ||
    !Number.isFinite(raw.startedAt)
  )
    return null;
  const lengthSec =
    typeof raw.lengthSec === 'number' && Number.isFinite(raw.lengthSec) && raw.lengthSec > 0
      ? raw.lengthSec
      : null;
  return { entryId: raw.entryId, videoId: raw.videoId, startedAt: raw.startedAt, lengthSec };
}

export const useExternal = create<ExternalStore>(() => ({ active: restore(), pending: null }));

function save(active: ExternalPlayback | null): void {
  if (active) writeJson(browserStore(), EXTERNAL_KEY, active);
  else browserStore().removeItem(EXTERNAL_KEY);
}

/** The reservation was opened on YouTube now. */
export function startExternal(entry: QueueEntry, now = Date.now()): void {
  const duration = entry.video.durationSec;
  const active: ExternalPlayback = {
    entryId: entry.id,
    videoId: entry.video.videoId,
    startedAt: now,
    lengthSec: duration && duration > 0 ? duration + EXTERNAL_GRACE_SEC : null,
  };
  save(active);
  useExternal.setState({ active, pending: null });
}

/** A video was opened on YouTube from a list; its reservation comes on screen in a moment. */
export function expectExternal(videoId: string, now = Date.now()): void {
  useExternal.setState({ pending: { videoId, at: now } });
}

/**
 * Is this reservation being sung on YouTube? Also turns a link opened from a list into the
 * state of the reservation that just came on screen for it.
 */
export function externalFor(entry: QueueEntry, now = Date.now()): ExternalPlayback | null {
  const { active, pending } = useExternal.getState();
  if (active && active.entryId === entry.id) return active;
  if (pending && pending.videoId === entry.video.videoId && now - pending.at < PENDING_MS) {
    startExternal(entry, pending.at);
    return useExternal.getState().active;
  }
  return null;
}

export function stopExternal(): void {
  if (!useExternal.getState().active && !useExternal.getState().pending) return;
  save(null);
  useExternal.setState({ active: null, pending: null });
}

/** The song is still going on (an advertisement came first, it was paused …). */
export function extendExternal(seconds = EXTERNAL_MORE_SEC, now = Date.now()): void {
  const { active } = useExternal.getState();
  if (!active || active.lengthSec === null) return;
  // From "now" when the estimate already ran out, so that the button always gives the full extra time.
  const elapsed = (now - active.startedAt) / 1000;
  const next = { ...active, lengthSec: Math.max(active.lengthSec, elapsed) + seconds };
  save(next);
  useExternal.setState({ active: next });
}

/** Seconds since the video was opened on YouTube. */
export function externalElapsed(active: ExternalPlayback, now = Date.now()): number {
  return Math.max(0, (now - active.startedAt) / 1000);
}

/** Seconds left until the song is taken to be over; null when the length is unknown. */
export function externalRemaining(active: ExternalPlayback, now = Date.now()): number | null {
  return active.lengthSec === null ? null : Math.max(0, active.lengthSec - externalElapsed(active, now));
}
