'use client';

import { create } from 'zustand';
import { initialPlayerState, type PlayerController, type PlayerState } from '@gk/youtube-player';

/**
 * State of the one video player on the page, shared with the controls around it.
 * The player surface owns the controller; other components only call it through this store.
 * On a phone remote the "player" is the screen of the room: a controller that forwards play and
 * pause to it takes this place, so the same controls work there.
 */
interface PlayerStore {
  state: PlayerState;
  controller: PlayerController | null;
  /** The reservation the player was last asked to play (what `state` is about). */
  entryId: string | null;
  attach: (controller: PlayerController) => void;
  detach: (controller: PlayerController) => void;
  setState: (state: PlayerState) => void;
  setEntry: (entryId: string | null) => void;
}

export const usePlayer = create<PlayerStore>((set, get) => ({
  state: initialPlayerState(),
  controller: null,
  entryId: null,
  attach: (controller) => set({ controller, state: controller.getState(), entryId: null }),
  detach: (controller) => {
    if (get().controller === controller) set({ controller: null, state: initialPlayerState(), entryId: null });
  },
  setState: (state) => set({ state }),
  setEntry: (entryId) => set({ entryId }),
}));

/** Play when stopped, pause when playing. */
export function togglePlayback(): void {
  const { controller, state } = usePlayer.getState();
  if (!controller) return;
  if (state.status === 'playing' || state.status === 'buffering') controller.pause();
  else controller.play();
}
