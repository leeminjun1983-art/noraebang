'use client';

import { create } from 'zustand';
import { COMMON_ERRORS, isAppError, isVideoId } from '@gk/shared-types';
import { DANCE_VIDEO_OFFSET_MAX, loadDanceVideoOffsets, saveDanceVideoOffset } from '@gk/user-prefs';
import { api } from '@/lib/api';
import { browserStore } from './prefs';

export interface DanceVideoCandidate {
  videoId: string;
  title: string;
  channelTitle: string;
  durationSec: number | null;
  /** D-138: the start the operator set (dance time = karaoke time + offsetSec); the visitor's own shift is added. */
  offsetSec: number;
  /** D-147: shifts on top of it for parts of the song, as received (read by the player's panel). */
  sections?: unknown;
  /** D-139: a dance, or the song's music video. */
  kind: 'dance' | 'mv';
}

/**
 *  idle     nothing asked (the video is off, or no song)
 *  loading  asking the server for the song's choreography video
 *  ready    a candidate is shown
 *  none     the song has no usable choreography video (or every candidate was refused)
 *  busy     the server cannot look it up now (its daily limit, the provider) — the coach is shown
 *  offline  the server could not be asked
 *  off      the operator switched the choreography video off
 */
export type DanceVideoStatus = 'idle' | 'loading' | 'ready' | 'none' | 'busy' | 'offline' | 'off';

interface DanceVideoState {
  /** The karaoke video the answer is about. */
  forVideoId: string | null;
  status: DanceVideoStatus;
  candidates: DanceVideoCandidate[];
  /** The candidate on screen. */
  index: number;
  /** Shift per pair "karaoke>dance" chosen on this device, in seconds. */
  offsets: Record<string, number>;
  /** `country` is the visitor's chosen search country, so that videos blocked there are not offered. */
  load: (videoId: string | null, country?: string | null) => Promise<void>;
  /** The player refused the candidate on screen: show the next one. */
  refused: (danceVideoId: string) => void;
  /** The visitor chooses another dance video of the song. */
  choose: (danceVideoId: string) => void;
  hydrate: () => void;
  shift: (deltaSec: number) => void;
  resetShift: () => void;
  /**
   * Shift of any pair, 0 forgetting it (D-104: the coach dancing choreography learned from a
   * dance video keeps to the same shift as that video).
   */
  shiftPair: (songVideoId: string, danceVideoId: string, deltaSec: number | null) => void;
}

const sanitize = (raw: unknown): { candidates: DanceVideoCandidate[]; reason: string | null } => {
  const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(body.candidates) ? body.candidates : [];
  const candidates = list.flatMap((item): DanceVideoCandidate[] => {
    if (typeof item !== 'object' || item === null) return [];
    const c = item as Record<string, unknown>;
    if (typeof c.videoId !== 'string' || !isVideoId(c.videoId)) return [];
    return [
      {
        videoId: c.videoId,
        title: typeof c.title === 'string' ? c.title : '',
        channelTitle: typeof c.channelTitle === 'string' ? c.channelTitle : '',
        durationSec: typeof c.durationSec === 'number' ? c.durationSec : null,
        offsetSec: typeof c.offsetSec === 'number' && Number.isFinite(c.offsetSec) ? c.offsetSec : 0,
        ...(Array.isArray(c.sections) ? { sections: c.sections as unknown } : {}),
        kind: c.kind === 'mv' ? 'mv' : 'dance',
      },
    ];
  });
  return { candidates, reason: typeof body.reason === 'string' ? body.reason : null };
};

export const pairOf = (karaokeId: string, danceId: string) => `${karaokeId}>${danceId}`;

/** Each request has a number, so that an older answer never overwrites a newer one. */
let request = 0;
/** The country of the last request: a new one asks again. */
let askedCountry: string | null = null;

export const useDanceVideo = create<DanceVideoState>((set, get) => ({
  forVideoId: null,
  status: 'idle',
  candidates: [],
  index: 0,
  offsets: {},

  load: async (videoId, country = null) => {
    if (!videoId) {
      request += 1;
      if (get().forVideoId !== null) set({ forVideoId: null, status: 'idle', candidates: [], index: 0 });
      return;
    }
    const current = get();
    if (current.forVideoId === videoId && askedCountry === country && current.status !== 'offline' && current.status !== 'idle') return;
    const mine = (request += 1);
    askedCountry = country;
    set({ forVideoId: videoId, status: 'loading', candidates: [], index: 0 });
    const where = country && /^[A-Za-z]{2}$/.test(country) ? `&country=${country.toUpperCase()}` : '';
    try {
      const answer = sanitize(
        await api<unknown>(`/api/dance/video?videoId=${encodeURIComponent(videoId)}${where}`, { timeoutMs: 15_000 }),
      );
      if (request !== mine) return;
      if (answer.candidates.length > 0) set({ status: 'ready', candidates: answer.candidates, index: 0 });
      else set({ status: answer.reason === 'busy' || answer.reason === 'unavailable' ? 'busy' : 'none' });
    } catch (error) {
      if (request !== mine) return;
      set({ status: isAppError(error) && error.code === COMMON_ERRORS.FEATURE_DISABLED ? 'off' : 'offline' });
    }
  },

  refused: (danceVideoId) => {
    const { candidates, index } = get();
    if (candidates[index]?.videoId !== danceVideoId) return;
    // Taken off the choices: the one after it is shown, another of its kind if there is one.
    const kind = candidates[index]!.kind;
    const left = candidates.filter((candidate) => candidate.videoId !== danceVideoId);
    const next = left.findIndex((candidate, i) => i >= index && candidate.kind === kind);
    const same = next >= 0 ? next : left.findIndex((candidate) => candidate.kind === kind);
    if (left.length > 0) set({ candidates: left, index: same >= 0 ? same : 0 });
    else set({ candidates: [], index: 0, status: 'none' });
  },

  choose: (danceVideoId) => {
    const index = get().candidates.findIndex((candidate) => candidate.videoId === danceVideoId);
    if (index >= 0) set({ index });
  },

  hydrate: () => set({ offsets: loadDanceVideoOffsets(browserStore()) }),

  shift: (deltaSec) => {
    const { forVideoId, candidates, index } = get();
    const dance = candidates[index];
    if (forVideoId && dance) get().shiftPair(forVideoId, dance.videoId, deltaSec);
  },

  resetShift: () => {
    const { forVideoId, candidates, index } = get();
    const dance = candidates[index];
    if (forVideoId && dance) get().shiftPair(forVideoId, dance.videoId, null);
  },

  shiftPair: (songVideoId, danceVideoId, deltaSec) => {
    const now = get().offsets[pairOf(songVideoId, danceVideoId)] ?? 0;
    const next = deltaSec === null ? 0 : Math.round(Math.max(-DANCE_VIDEO_OFFSET_MAX, Math.min(DANCE_VIDEO_OFFSET_MAX, now + deltaSec)) * 10) / 10;
    set({ offsets: saveDanceVideoOffset(browserStore(), songVideoId, danceVideoId, next) });
  },
}));
