import { AppError } from '@gk/shared-types';
import type { YTNamespace } from './api-types';
import { PLAYER_ERRORS } from './errors';

/** The official loader script of the YouTube IFrame Player API. */
export const YOUTUBE_IFRAME_API_URL = 'https://www.youtube.com/iframe_api';

interface ApiWindow {
  YT?: YTNamespace;
  onYouTubeIframeAPIReady?: () => void;
}

export interface LoadApiOptions {
  /** Give up after this long (default 15 s). */
  timeoutMs?: number;
  /** Injected for tests; defaults to the page's `window` and `document`. */
  window?: ApiWindow;
  document?: Pick<Document, 'createElement' | 'head'>;
}

let pending: Promise<YTNamespace> | null = null;

const loadFailed = (reason: string) =>
  new AppError(PLAYER_ERRORS.PLAYER_API_LOAD_FAILED, `The YouTube player could not be loaded (${reason})`, { module: 'M03', retryable: true });

/**
 * Load the YouTube IFrame Player API once per page. All callers share one request. A failure
 * (network error, blocked script, timeout) rejects with PLAYER_API_LOAD_FAILED and forgets the
 * attempt, so calling again retries.
 */
export function loadYouTubeApi(options: LoadApiOptions = {}): Promise<YTNamespace> {
  const win = options.window ?? (globalThis as unknown as ApiWindow);
  const doc = options.document ?? (globalThis as unknown as { document?: Document }).document;
  if (win.YT?.Player) return Promise.resolve(win.YT);
  if (pending) return pending;
  if (!doc) return Promise.reject(loadFailed('no document'));

  const attempt = new Promise<YTNamespace>((resolve, reject) => {
    const script = doc.createElement('script');
    const previous = win.onYouTubeIframeAPIReady;
    let settled = false;
    const settle = (error?: AppError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error || !win.YT?.Player) {
        if (pending === attempt) pending = null;
        script.remove();
        reject(error ?? loadFailed('api missing'));
      } else {
        resolve(win.YT);
      }
    };
    const timer = setTimeout(() => settle(loadFailed('timeout')), options.timeoutMs ?? 15_000);
    win.onYouTubeIframeAPIReady = () => {
      try {
        previous?.();
      } finally {
        settle();
      }
    };
    script.src = YOUTUBE_IFRAME_API_URL;
    script.async = true;
    script.setAttribute('data-gk-youtube-api', '1');
    script.onerror = () => settle(loadFailed('network'));
    doc.head.appendChild(script);
  });
  pending = attempt;
  return attempt;
}

/** Forget a finished or running attempt (tests). */
export function resetYouTubeApiLoader(): void {
  pending = null;
}
