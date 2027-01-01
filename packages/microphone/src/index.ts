/**
 * M09 — experimental phone microphone (work order §11).
 *
 * A phone in a room sends its microphone to the room's screen over a direct WebRTC audio
 * connection; the room connection only carries the set-up messages (`@gk/rooms` signals). This
 * module is the logic of both ends without any browser API in it — the browser parts (microphone,
 * RTCPeerConnection, audio element) are handed in, so the logic runs in tests as it is.
 *
 * What it does not promise: the delay depends on the devices, the network and the speakers, and
 * without a relay (TURN) server two devices on different networks often cannot connect at all.
 */

export * from './config';
export * from './support';
export * from './latency';
export * from './signals';
export * from './sender';
export * from './receiver';
export * from './singing/listen';
export * from './singing/score';
export * from './singing/band';
export * from './singing/song';
export * from './echo-delay';
export * from './route';
