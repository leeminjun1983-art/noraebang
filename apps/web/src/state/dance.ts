'use client';

import { create } from 'zustand';
import {
  BASIC_DANCE_INFO,
  addTap,
  changeBpm,
  emptyProgress,
  markBeat,
  nudgeTempo,
  sanitizeDanceInfo,
  sanitizeTempo,
  tempoFromTaps,
  type DanceInfo,
  type DanceTimeline,
  type PracticeProgress,
  type Tap,
  type Tempo,
} from '@gk/dance-coach';
import { COMMON_ERRORS, isAppError } from '@gk/shared-types';
import { loadDanceTempos, saveDanceTempo } from '@gk/user-prefs';
import { api } from '@/lib/api';
import { browserStore } from './prefs';

/**
 *  idle     no song on screen
 *  loading  asking the server what this song supports
 *  ready    the answer is here
 *  offline  the server could not be asked — the practice routine is offered meanwhile
 *  off      the operator switched the dance coach off
 */
export type DanceStatus = 'idle' | 'loading' | 'ready' | 'offline' | 'off';

interface DanceState {
  videoId: string | null;
  status: DanceStatus;
  info: DanceInfo;
  /** Tempos the dancer set, per video (this browser only). */
  tempos: Record<string, Tempo>;
  taps: Tap[];
  /** The part being repeated (index in the timeline), or null. */
  repeat: number | null;
  /** What was practised of the timeline with this key. */
  progress: PracticeProgress | null;
  progressKey: string | null;
  load: (videoId: string | null, options?: { force?: boolean }) => Promise<void>;
  hydrateTempos: () => void;
  /** The dancer's tempo for a video, or null when none was set. */
  setTempo: (videoId: string, tempo: Tempo | null) => void;
  bpmStep: (videoId: string, current: Tempo, delta: number, positionSec: number) => void;
  nudge: (videoId: string, current: Tempo, beats: number) => void;
  /** One tap on the beat. Returns the tempo once enough taps came in. */
  tap: (videoId: string, tap: Tap) => Tempo | null;
  setRepeat: (sectionIndex: number | null) => void;
  /** Start counting for a timeline (a new song, another difficulty). */
  trackProgress: (key: string, timeline: DanceTimeline) => void;
  mark: (timeline: DanceTimeline, songBeat: number) => void;
  resetProgress: (timeline: DanceTimeline) => void;
}

export const useDance = create<DanceState>((set, get) => ({
  videoId: null,
  status: 'idle',
  info: BASIC_DANCE_INFO,
  tempos: {},
  taps: [],
  repeat: null,
  progress: null,
  progressKey: null,

  load: async (videoId, options = {}) => {
    if (!videoId) {
      if (get().videoId !== null) set({ videoId: null, status: 'idle', info: BASIC_DANCE_INFO, repeat: null, taps: [] });
      return;
    }
    const current = get();
    if (current.videoId === videoId && !options.force && current.status !== 'offline') return;
    set({ videoId, status: 'loading', info: BASIC_DANCE_INFO, repeat: null, taps: [] });
    try {
      const info = sanitizeDanceInfo(await api<unknown>(`/api/dance?videoId=${encodeURIComponent(videoId)}`));
      if (get().videoId === videoId) set({ status: 'ready', info });
    } catch (error) {
      if (get().videoId !== videoId) return;
      const off = isAppError(error) && error.code === COMMON_ERRORS.FEATURE_DISABLED;
      // Without an answer the practice routine still works: it needs nothing from the server.
      set({ status: off ? 'off' : 'offline', info: off ? { support: 'none', choreography: null } : BASIC_DANCE_INFO });
    }
  },

  hydrateTempos: () => {
    const saved = loadDanceTempos(browserStore());
    set({ tempos: Object.fromEntries(Object.entries(saved).map(([id, tempo]) => [id, sanitizeTempo(tempo)])) });
  },

  setTempo: (videoId, tempo) => {
    const saved = saveDanceTempo(browserStore(), videoId, tempo ? sanitizeTempo(tempo) : null);
    set({ tempos: saved, taps: [] });
  },

  bpmStep: (videoId, current, delta, positionSec) => get().setTempo(videoId, changeBpm(current, Math.round(current.bpm) + delta, positionSec)),

  nudge: (videoId, current, beats) => get().setTempo(videoId, nudgeTempo(current, beats)),

  tap: (videoId, tap) => {
    const taps = addTap(get().taps, tap);
    const tempo = tempoFromTaps(taps);
    if (tempo) {
      const saved = saveDanceTempo(browserStore(), videoId, tempo);
      set({ tempos: saved, taps });
    } else set({ taps });
    return tempo;
  },

  setRepeat: (repeat) => set({ repeat }),

  trackProgress: (key, timeline) => {
    if (get().progressKey !== key) set({ progressKey: key, progress: emptyProgress(timeline), repeat: null });
  },

  mark: (timeline, songBeat) => {
    const progress = get().progress;
    if (!progress) return;
    const next = markBeat(progress, timeline, songBeat);
    if (next !== progress) set({ progress: next });
  },

  resetProgress: (timeline) => set({ progress: emptyProgress(timeline) }),
}));
