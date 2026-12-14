import type { PlayerController, PlayerState } from '@gk/youtube-player';
import { hasScreen, roomPosition, sendRoomCommand, useRoom } from '@/state/room';
import { useSession } from '@/state/session';

/**
 * The "player" of a phone remote: there is no video here — the screen of the room plays it.
 * This controller reports what the screen says it is doing and forwards play / pause / restart
 * to it, so the controls and the lyrics of the start screen work on a remote unchanged.
 * The position is an estimate from the screen's last report (see `estimatePosition`).
 */
export function remotePlayerState(): PlayerState {
  const { playback, snapshot } = useRoom.getState();
  const current = useSession.getState().queue.current;
  const base = { error: null, apiReady: true, loadCount: 0 };
  // Without a screen nothing plays, whatever the queue says.
  if (!current || !hasScreen(snapshot)) return { ...base, status: 'idle', videoId: current?.video.videoId ?? null };
  const known = playback !== null && playback.entryId === current.id;
  // Sung on YouTube itself: for this remote the song is going on (the screen estimates the position).
  const status = !known ? 'loading' : playback.status === 'external' ? 'playing' : playback.status;
  return { ...base, status, videoId: current.video.videoId };
}

export function createRemoteController(): PlayerController {
  return {
    getState: remotePlayerState,
    load: () => undefined,
    play: () => void sendRoomCommand({ type: 'transport', action: 'play' }),
    pause: () => void sendRoomCommand({ type: 'transport', action: 'pause' }),
    restart: () => void sendRoomCommand({ type: 'transport', action: 'restart' }),
    seekTo: (seconds) => void sendRoomCommand({ type: 'transport', action: 'seek', positionSec: Math.max(0, seconds) }),
    getCurrentTime: () => roomPosition(),
    getDuration: () => useSession.getState().queue.current?.video.durationSec ?? 0,
    setPlaybackRate: () => undefined,
    getPlaybackRate: () => useRoom.getState().playback?.rate ?? 1,
    getAvailablePlaybackRates: () => [1],
    getVideoData: () => null,
    retry: () => undefined,
    stop: () => undefined,
    destroy: () => undefined,
  };
}
