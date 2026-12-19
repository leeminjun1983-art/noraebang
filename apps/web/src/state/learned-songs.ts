'use client';

import { create } from 'zustand';
import { isVideoId } from '@gk/shared-types';
import { api } from '@/lib/api';

/** Songs asked for together: the ones on screen arrive within a moment of each other. */
const GATHER_MS = 120;
const PER_REQUEST = 50;

interface LearnedSongsState {
  /** Per video: true when the dance coach learned its choreography (D-104), false when asked and not. */
  known: Record<string, boolean>;
  /** Ask about these videos (each is asked once per visit). */
  want: (videoIds: readonly string[]) => void;
}

const waiting = new Set<string>();
const asked = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * D-104 — which songs have learned choreography, for the "dance" mark in song lists. Asked in
 * batches from `GET /api/dance/learned-songs`; a failed answer simply shows no mark.
 */
export const useLearnedSongs = create<LearnedSongsState>((set) => {
  const flush = async () => {
    timer = null;
    const ids = [...waiting];
    waiting.clear();
    for (let start = 0; start < ids.length; start += PER_REQUEST) {
      const chunk = ids.slice(start, start + PER_REQUEST);
      let found: string[] = [];
      try {
        const body = await api<{ ids?: unknown }>(`/api/dance/learned-songs?ids=${chunk.join(',')}`);
        found = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : [];
      } catch {
        // No mark: the coach itself still says what it can dance when the song plays.
      }
      set((state) => ({ known: { ...state.known, ...Object.fromEntries(chunk.map((id) => [id, found.includes(id)])) } }));
    }
  };
  return {
    known: {},
    want: (videoIds) => {
      for (const id of videoIds) {
        if (!isVideoId(id) || asked.has(id)) continue;
        asked.add(id);
        waiting.add(id);
      }
      if (waiting.size > 0 && timer === null) timer = setTimeout(() => void flush(), GATHER_MS);
    },
  };
});
