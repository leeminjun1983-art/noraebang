/** Build-time constants (inlined by Next.js). */
export const APP_VERSION: string = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0';

/** Base URL of the API server; empty string = same origin. */
export const API_BASE: string = (process.env.NEXT_PUBLIC_API_BASE ?? '').replace(/\/+$/, '');

/** WebSocket endpoint for rooms, derived from the API base (or the page origin). */
export function wsUrl(path = '/ws'): string {
  const base = API_BASE || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
  const url = new URL(path, base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}
