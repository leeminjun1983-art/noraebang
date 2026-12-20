'use client';

import { create } from 'zustand';
import {
  BASIC_DANCE_INFO,
  NO_DANCE_INFO,
  addTap,
  changeBpm,
  cleanLearned,
  decodeLearned,
  learnedScore,
  emptyProgress,
  markBeat,
  nudgeTempo,
  sanitizeDanceInfo,
  sanitizeTempo,
  tempoFromTaps,
  type DanceInfo,
  type DanceTimeline,
  type LearnedDance,
  type PracticeProgress,
  type Tap,
  type Tempo,
} from '@gk/dance-coach';
import { COMMON_ERRORS, isAppError } from '@gk/shared-types';
import { loadDanceTempos, saveDanceTempo } from '@gk/user-prefs';
import { api } from '@/lib/api';
import { useConfig } from './config';
import { browserStore } from './prefs';

/**
 *  idle     no song on screen
 *  loading  asking the server what this song supports
 *  ready    the answer is here
 *  offline  the server could not be asked — the practice routine is offered meanwhile (none
 *           when the coach dances learned choreography only, D-104)
 *  off      the operator switched the dance coach off
 */
export type DanceStatus = 'idle' | 'loading' | 'ready' | 'offline' | 'off';

interface DanceState {
  videoId: string | null;
  status: DanceStatus;
  info: DanceInfo;
  /** D-104: the choreography learned from the song's dance video, when `info.learned`. */
  learned: LearnedDance | null;
  /** D-118: how accurately it was learned (0-100), shown to the dancer; null when not measured. */
  skillScore: number | null;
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
  learned: null,
  skillScore: null,
  tempos: {},
  taps: [],
  repeat: null,
  progress: null,
  progressKey: null,

  load: async (videoId, options = {}) => {
    if (!videoId) {
      if (get().videoId !== null) set({ videoId: null, status: 'idle', info: BASIC_DANCE_INFO, learned: null, skillScore: null, repeat: null, taps: [] });
      return;
    }
    const current = get();
    if (current.videoId === videoId && !options.force && current.status !== 'offline') return;
    set({ videoId, status: 'loading', info: BASIC_DANCE_INFO, learned: null, skillScore: null, repeat: null, taps: [] });
    // Without an answer the practice routine still works: it needs nothing from the server. When
    // only learned choreography is danced (D-104) there is nothing to dance without one.
    const unanswered = () => (useConfig.getState().config.dance.learnedOnly ? NO_DANCE_INFO : BASIC_DANCE_INFO);
    let info: DanceInfo;
    try {
      info = sanitizeDanceInfo(await api<unknown>(`/api/dance?videoId=${encodeURIComponent(videoId)}`));
    } catch (error) {
      if (get().videoId !== videoId) return;
      const off = isAppError(error) && error.code === COMMON_ERRORS.FEATURE_DISABLED;
      set({ status: off ? 'off' : 'offline', info: off ? NO_DANCE_INFO : unanswered() });
      return;
    }
    if (get().videoId !== videoId) return;
    if (!info.learned) {
      set({ status: 'ready', info });
      return;
    }
    try {
      const learned = decodeLearned(await api<unknown>(`/api/dance/learned?videoId=${encodeURIComponent(videoId)}`));
      if (get().videoId !== videoId) return;
      // D-105: cleaned again here, so what was learned before the clean-up was added dances steadily too.
      // D-118: the score is that of the moves as stored (the same number the operator sees).
      if (learned) set({ status: 'ready', info, learned: cleanLearned(learned), skillScore: learnedScore(learned)?.score ?? null });
      else set({ status: 'ready', info: NO_DANCE_INFO });
    } catch {
      if (get().videoId === videoId) set({ status: 'offline', info: unanswered() });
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
