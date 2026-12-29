import type { Env } from '../env';

/**
 * Content-Security-Policy for the static web / admin apps.
 * Only the origins the product actually needs are allowed:
 *  - YouTube IFrame Player API (script + iframe) and its thumbnails;
 *  - Google-hosted pose model for the optional on-device camera analysis.
 */
export function buildCspDirectives(env: Pick<Env, 'PUBLIC_BASE_URL' | 'CORS_ORIGINS' | 'NODE_ENV'>): Record<string, string[]> {
  const connect = new Set<string>(["'self'", 'https://storage.googleapis.com']);
  const addOrigin = (value: string | undefined) => {
    if (!value) return;
    try {
      const url = new URL(value);
      connect.add(url.origin);
      connect.add(`${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`);
    } catch {
      // ignore malformed origins — they are reported by env validation
    }
  };
  addOrigin(env.PUBLIC_BASE_URL);
  for (const origin of env.CORS_ORIGINS) addOrigin(origin);
  if (!env.PUBLIC_BASE_URL) {
    // The public host is unknown (e.g. local network use by IP), so same-host WebSockets
    // cannot be listed precisely. Some browsers do not treat ws/wss as 'self'.
    connect.add('ws:');
    connect.add('wss:');
  }

  return {
    'default-src': ["'self'"],
    // Next.js static export emits inline bootstrap scripts; see docs/KNOWN_ISSUES.md (CSP hashes).
    'script-src': ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", 'https://www.youtube.com', 'https://s.ytimg.com'],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': [...connect],
    'frame-src': ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],
    'media-src': ["'self'", 'blob:', 'mediastream:'],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
}

/**
 * D-219: the page that keeps the operator's shared tab shows the newer admin in a frame of its own:
 * the admin, and nothing else, may be framed, and only by this site.
 */
export const isAdminPage = (url: string): boolean => /^\/admin(\/|$|\?)/.test(url);
export const frameSameSite = (csp: string): string => csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'").replace('frame-src ', "frame-src 'self' ");

export const PERMISSIONS_POLICY = [
  'camera=(self)',
  'microphone=(self)',
  'autoplay=(self "https://www.youtube.com")',
  'fullscreen=(self "https://www.youtube.com")',
  'encrypted-media=(self "https://www.youtube.com")',
  'picture-in-picture=(self "https://www.youtube.com")',
  'screen-wake-lock=(self)',
  'geolocation=()',
  'payment=()',
  'usb=()',
].join(', ');

/** Is this request's Origin allowed to call state-changing endpoints / open WebSockets? */
export function isAllowedOrigin(origin: string | undefined, host: string | undefined, env: Pick<Env, 'CORS_ORIGINS' | 'PUBLIC_BASE_URL'>): boolean {
  // Non-browser clients send no Origin; browsers always do for cross-origin and WebSocket requests.
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (host && parsed.host === host) return true;
  if (env.PUBLIC_BASE_URL) {
    try {
      if (new URL(env.PUBLIC_BASE_URL).origin === parsed.origin) return true;
    } catch {
      // ignore
    }
  }
  return env.CORS_ORIGINS.includes(parsed.origin);
}
