'use client';

import { useEffect } from 'react';
import { sameDisplay, type RoomDisplay } from '@gk/rooms';
import { toast } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useConfig } from '@/state/config';
import { useLibrary } from '@/state/library';
import { usePlayer } from '@/state/player';
import { usePrefs } from '@/state/prefs';
import { applyScreenDisplay, screenDisplay } from '@/state/room-display';
import { externalElapsed, useExternal } from '@/state/external';
import { isDanceMode, useUi } from '@/state/ui';
import { setRoomNotifier, setTransportHandler, useRoom, type RoomPageKind } from '@/state/room';
import { advance, useSession } from '@/state/session';
import { roomClosedKey, roomErrorKey } from '@/lib/room-messages';
import { attachMicrophone } from '@/state/microphone';
import { attachSilentScreen } from '@/state/phone-song';
import { attachSinging, useSinging } from '@/state/singing';
import { createRemoteController, remotePlayerState } from './remote-controller';

/** How often a screen tells the room where the song is while it plays. */
const REPORT_MS = 5000;
/** The same message is not repeated within this time (one press can fail in two ways at once). */
const SAME_MESSAGE_MS = 2000;

/** Refused commands and the end of a room, as messages on screen. */
function useRoomMessages(): void {
  const t = useT();
  useEffect(() => {
    let last = { text: '', at: 0 };
    const say = (text: string, tone: 'info' | 'warning', durationMs?: number) => {
      const now = Date.now();
      if (text === last.text && now - last.at < SAME_MESSAGE_MS) return;
      last = { text, at: now };
      toast.show(text, { tone, ...(durationMs ? { durationMs } : {}) });
    };
    setRoomNotifier((notice) => {
      if (notice.type === 'failed') {
        say(t(roomErrorKey(notice.error)), 'warning');
        return;
      }
      // TV and remote pages show why on the page itself; the start screen goes on singing alone.
      if (notice.kind !== 'stage') return;
      const calm = notice.reason === 'ended' || notice.reason === 'left' || notice.reason === 'unauthorized';
      say(t(notice.reason === 'ended' ? 'room.closedKeptSongs' : roomClosedKey(notice.reason)), calm ? 'info' : 'warning', 8000);
    });
    return () => setRoomNotifier(null);
  }, [t]);
}

/** Come back at once when the network returns or the page is looked at again (work order §9.2). */
function useRoomNetwork(): void {
  useEffect(() => {
    const wake = () => useRoom.getState().wake();
    const sleep = () => useRoom.getState().sleep();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') wake();
    };
    window.addEventListener('online', wake);
    window.addEventListener('offline', sleep);
    window.addEventListener('pageshow', wake);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', sleep);
      window.removeEventListener('pageshow', wake);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
}


/**
 * What a screen (the TV, or the browser that opened the room) does for the room:
 *  - plays, pauses and restarts when a member asks for it;
 *  - tells the room what its player is doing, so remotes can show it and follow the lyrics;
 *  - shows lyrics and skin the way the room says, and tells the room when they are changed here;
 *  - moves on to the next song once the connection is back, if a song ended while it was away.
 */
function useScreenDuties(): void {
  const isScreen = useRoom((state) => state.phase === 'active' && state.me?.device === 'screen');

  useEffect(() => {
    if (!isScreen) return;

    const report = () => {
      const { controller, state, entryId } = usePlayer.getState();
      const current = useSession.getState().queue.current;
      // What the player says belongs to the song on screen only once it was asked to play it.
      const loaded = current !== null && controller !== null && entryId === current.id;
      const { active: external } = useExternal.getState();
      if (current && external && external.entryId === current.id) {
        useRoom.getState().report({ entryId: current.id, status: 'external', positionSec: Math.min(86_400, externalElapsed(external)), rate: 1 });
        return;
      }
      useRoom.getState().report({
        entryId: current?.id ?? null,
        status: !current ? 'idle' : loaded ? state.status : 'loading',
        positionSec: loaded ? controller.getCurrentTime() : 0,
        rate: loaded ? controller.getPlaybackRate() : 1,
      });
    };

    setTransportHandler((action, positionSec) => {
      const controller = usePlayer.getState().controller;
      if (!controller) return;
      if (action === 'play') controller.play();
      else if (action === 'pause') controller.pause();
      else if (action === 'restart') controller.restart();
      else if (positionSec !== undefined) controller.seekTo(positionSec);
      // A seek changes the position without changing the status: say so once the player has moved.
      setTimeout(report, 400);
    });

    report();
    const stopPlayer = usePlayer.subscribe((next, previous) => {
      if (next.state.status !== previous.state.status || next.entryId !== previous.entryId || next.controller !== previous.controller) report();
    });
    const stopExternal = useExternal.subscribe(report);
    const stopRoom = useRoom.subscribe((next, previous) => {
      if (next.connection !== 'online' || previous.connection === 'online') return;
      // After the state the server sent with its welcome was applied.
      setTimeout(() => {
        report();
        const { state, entryId } = usePlayer.getState();
        const current = useSession.getState().queue.current;
        // The song ended while this screen was not connected: the room is still waiting for the next one.
        // (Unless its score is on screen: that moves on by itself.)
        if (state.status === 'ended' && !useSinging.getState().show && current && entryId === current.id) advance('ended', current.id);
      }, 0);
    });
    const timer = setInterval(() => {
      if (usePlayer.getState().state.status === 'playing') report();
    }, REPORT_MS);

    return () => {
      setTransportHandler(null);
      stopExternal();
      stopPlayer();
      stopRoom();
      clearInterval(timer);
    };
  }, [isScreen]);

  // Lyrics mode, pronunciation script, skin and the dance coach of the screen belong to the room.
  useEffect(() => {
    if (!isScreen) return;
    const same = sameDisplay;
    const displayOfPrefs = screenDisplay;

    // True while the room's values are being written here: that is not a change made on this screen.
    let applying = false;
    const applyRoom = (display: RoomDisplay) => {
      if (same(display, displayOfPrefs())) return;
      applying = true;
      try {
        applyScreenDisplay(display);
      } finally {
        applying = false;
      }
    };
    const first = useRoom.getState().snapshot?.display;
    if (first) applyRoom(first);

    const stopRoom = useRoom.subscribe((next, previous) => {
      const display = next.snapshot?.display;
      if (display && display !== previous.snapshot?.display) applyRoom(display);
    });
    // Changed on this screen (its own lyrics switch, the skin dialog): the room learns it.
    const tellRoom = () => {
      if (applying) return;
      const room = useRoom.getState().snapshot?.display;
      const mine = displayOfPrefs();
      if (!room || same(room, mine)) return;
      const patch: Partial<RoomDisplay> = {};
      if (mine.lyricsMode !== room.lyricsMode) patch.lyricsMode = mine.lyricsMode;
      if (mine.lyricsTarget !== room.lyricsTarget) patch.lyricsTarget = mine.lyricsTarget;
      if (mine.skin !== room.skin) patch.skin = mine.skin;
      if (mine.dance !== room.dance) patch.dance = mine.dance;
      if (mine.danceCharacter !== room.danceCharacter) patch.danceCharacter = mine.danceCharacter;
      void useRoom.getState().send({ type: 'display', patch });
    };
    const stopPrefs = usePrefs.subscribe((next, previous) => {
      const a = next.prefs;
      const b = previous.prefs;
      if (a.lyrics.mode === b.lyrics.mode && a.lyrics.target === b.lyrics.target && a.skin === b.skin && a.dance.characterId === b.dance.characterId) return;
      tellRoom();
    });
    // Dance mode switched on or off on this screen.
    const stopUi = useUi.subscribe((next, previous) => {
      if (isDanceMode(next) !== isDanceMode(previous)) tellRoom();
    });
    return () => {
      stopRoom();
      stopPrefs();
      stopUi();
    };
  }, [isScreen]);
}

/** A remote has no video: its "player" is the screen of the room. */
function useRemotePlayer(kind: RoomPageKind): void {
  useEffect(() => {
    if (kind !== 'remote') return;
    const controller = createRemoteController();
    usePlayer.getState().attach(controller);
    const sync = () => {
      const next = remotePlayerState();
      const current = usePlayer.getState().state;
      if (next.status !== current.status || next.videoId !== current.videoId) usePlayer.getState().setState(next);
    };
    const stopRoom = useRoom.subscribe(sync);
    const stopSession = useSession.subscribe(sync);
    return () => {
      stopRoom();
      stopSession();
      usePlayer.getState().detach(controller);
    };
  }, [kind]);

  // "Recently sung" of a guest: the songs they reserved, once they are on screen.
  useEffect(() => {
    if (kind !== 'remote') return;
    let noted: string | null = null;
    return useSession.subscribe((next) => {
      const current = next.queue.current;
      const me = useRoom.getState().me;
      if (!current || !me || current.id === noted || current.addedBy.id !== me.id || !current.video.title) return;
      if (!useConfig.getState().config.features.favorites) return;
      noted = current.id;
      useLibrary.getState().addHistory(current.video);
    });
  }, [kind]);
}

/** The name in the settings is the name in the room: changing it there renames the member. */
function useNicknameSync(): void {
  useEffect(
    () =>
      usePrefs.subscribe((next, previous) => {
        const name = next.prefs.nickname;
        if (name === previous.prefs.nickname || !name) return;
        const { phase, me } = useRoom.getState();
        if (phase === 'active' && me && me.name !== name) void useRoom.getState().send({ type: 'rename', name });
      }),
    [],
  );
}

/**
 * Everything a page in a room does in the background. Mounted once by the start screen, the
 * remote and the TV screen; it draws nothing.
 */
/** M09: the microphone code listens to the room for as long as the page is open. */
function useMicrophone(): void {
  useEffect(() => attachMicrophone(), []);
}

/** D-254: phones listen to the singing, the screen shows the score. */
function useSingingScore(): void {
  useEffect(() => attachSinging(), []);
}

/** D-262: silent while a phone plays the song over Bluetooth. */
function useSilentScreen(): void {
  useEffect(() => attachSilentScreen(), []);
}

export function RoomRuntime({ kind }: { kind: RoomPageKind }) {
  useRoomMessages();
  useMicrophone();
  useSingingScore();
  useSilentScreen();
  useRoomNetwork();
  useScreenDuties();
  useRemotePlayer(kind);
  useNicknameSync();
  return null;
}
