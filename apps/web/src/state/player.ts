'use client';

import { create } from 'zustand';
import { initialPlayerState, type PlayerController, type PlayerState } from '@gk/youtube-player';

/**
 * State of the one video player on the page, shared with the controls around it.
 * The player surface owns the controller; other components only call it through this store.
 */
interface PlayerStore {
  state: PlayerState;
  controller: PlayerController | null;
  attach: (controller: PlayerController) => void;
  detach: (controller: PlayerController) => void;
  setState: (state: PlayerState) => void;
}

export const usePlayer = create<PlayerStore>((set, get) => ({
  state: initialPlayerState(),
  controller: null,
  attach: (controller) => set({ controller, state: controller.getState() }),
  detach: (controller) => {
    if (get().controller === controller) set({ controller: null, state: initialPlayerState() });
  },
  setState: (state) => set({ state }),
}));

/** Play when stopped, pause when playing. */
export function togglePlayback(): void {
  const { controller, state } = usePlayer.getState();
  if (!controller) return;
  if (state.status === 'playing' || state.status === 'buffering') controller.pause();
  else controller.play();
}
