import { ROUTE_CHANNEL, SOUND_CHANNEL, readRouteAnswer, type MicRoute, type RouteAnswer, type RouteRequest } from '@gk/microphone';

/** The phone's side of D-255: asks the screen to play in another way, and sends the sound pieces of "direct". */
export interface MicLink {
  /** How the screen plays now; "element" until it says something else. */
  route(): MicRoute;
  /** Ask for a way. Null when the screen does not answer (it runs an older version, or is gone). */
  ask(request: RouteRequest): Promise<RouteAnswer | null>;
  sendSound(piece: ArrayBuffer): void;
}

const ANSWER_MS = 4_000;
/** Pieces that wait here are late already: better to leave them out. */
const MOST_WAITING_BYTES = 6_000;

export function createMicLink(peer: RTCPeerConnection, onRoute: () => void): MicLink | null {
  if (typeof peer.createDataChannel !== 'function') return null;
  const control = peer.createDataChannel(ROUTE_CHANNEL);
  const sound = peer.createDataChannel(SOUND_CHANNEL, { ordered: false, maxRetransmits: 0 });
  sound.binaryType = 'arraybuffer';
  let route: MicRoute = 'element';
  let waiting: ((answer: RouteAnswer) => void) | null = null;
  control.onmessage = ({ data }: MessageEvent<unknown>) => {
    const answer = readRouteAnswer(data);
    if (!answer) return;
    route = answer.route;
    if (waiting) waiting(answer);
    else onRoute();
  };
  return {
    route: () => route,
    ask(request) {
      if (control.readyState !== 'open') return Promise.resolve(null);
      return new Promise((resolve) => {
        const end = (answer: RouteAnswer | null) => {
          clearTimeout(timer);
          waiting = null;
          resolve(answer);
        };
        const timer = setTimeout(() => end(null), ANSWER_MS);
        waiting = end;
        control.send(JSON.stringify(request));
      });
    },
    sendSound(piece) {
      if (sound.readyState === 'open' && sound.bufferedAmount < MOST_WAITING_BYTES) sound.send(piece);
    },
  };
}
