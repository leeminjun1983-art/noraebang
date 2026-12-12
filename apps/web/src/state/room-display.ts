'use client';

import type { RoomDisplay } from '@gk/rooms';
import { usePrefs } from './prefs';
import { isDanceMode, useUi } from './ui';

/** How this screen shows a song right now — what a room is told when this browser is its screen. */
export function screenDisplay(): RoomDisplay {
  const { lyrics, skin, dance } = usePrefs.getState().prefs;
  return { lyricsMode: lyrics.mode, lyricsTarget: lyrics.target, skin, dance: isDanceMode(useUi.getState()), danceDifficulty: dance.difficulty, danceCharacter: dance.characterId };
}

/** Make this screen show a song the way the room says. */
export function applyScreenDisplay(display: RoomDisplay): void {
  const prefs = usePrefs.getState();
  prefs.updateLyrics({ mode: display.lyricsMode, target: display.lyricsTarget });
  prefs.update({ skin: display.skin });
  prefs.updateDance({ difficulty: display.danceDifficulty, characterId: display.danceCharacter });
  const ui = useUi.getState();
  if (display.dance !== isDanceMode(ui)) ui.show(display.dance ? 'dance' : 'search');
}
