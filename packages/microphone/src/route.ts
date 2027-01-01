/**
 * D-255 — the ways a screen can play a phone's voice. Which one is fastest depends on the screen, so
 * the delay measurement tries them and the screen keeps the fastest.
 *
 * "element": the browser's ordinary player. "context": the audio graph of the page, with the same
 * connection. "direct": the sound itself as small numbered pieces over a data channel, played by a
 * buffer of our own that is kept as short as the network allows.
 */
export const MIC_ROUTES = ['element', 'context', 'direct'] as const;
export type MicRoute = (typeof MIC_ROUTES)[number];

/** Names of the two data channels: what to do (every message arrives) and the sound (late pieces are not sent again). */
export const ROUTE_CHANNEL = 'gk-route';
export const SOUND_CHANNEL = 'gk-sound';

/** Phone to screen: play this way; `rate` is that of the sound pieces, `keep` makes it the screen's way from now on. */
export interface RouteRequest {
  route: MicRoute;
  rate: number;
  keep: boolean;
}
/** Screen to phone: this is how it plays now (also right after connecting), with technical values for the record. */
export interface RouteAnswer {
  route: MicRoute;
  note: string;
}

function parse(data: unknown): Record<string, unknown> | null {
  if (typeof data !== 'string' || data.length > 500) return null;
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
export const isMicRoute = (value: unknown): value is MicRoute => MIC_ROUTES.includes(value as MicRoute);

export function readRouteRequest(data: unknown): RouteRequest | null {
  const value = parse(data);
  if (!value || !isMicRoute(value.route)) return null;
  const rate = typeof value.rate === 'number' && value.rate >= 8_000 && value.rate <= 96_000 ? value.rate : 48_000;
  return { route: value.route, rate, keep: value.keep === true };
}
export function readRouteAnswer(data: unknown): RouteAnswer | null {
  const value = parse(data);
  if (!value || !isMicRoute(value.route)) return null;
  // Letters, numbers and simple signs only: this ends up in the operator's list.
  return { route: value.route, note: typeof value.note === 'string' ? value.note.replace(/[^\w .,:/-]/g, '').slice(0, 80) : '' };
}
