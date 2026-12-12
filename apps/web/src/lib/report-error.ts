import { isAppError, scrubSecrets } from '@gk/shared-types';
import { API_BASE } from './env';

/**
 * M18 — report browser errors to the server so the operator can see them in the dashboard.
 * Privacy: only technical context is sent (path, language, skin, viewport, browser name);
 * never nicknames, search text, tokens or anything typed by the user.
 */

const sent = new Map<string, number>();
const MAX_PER_SESSION = 20;
const DEDUPE_MS = 60_000;
let total = 0;

export interface ReportOptions {
  module?: string;
  code?: string;
  level?: 'error' | 'warn';
  extra?: Record<string, string | number | boolean | null>;
}

/** Strip query strings and fragments: room tokens and search text must never reach the log. */
function safePath(): string {
  try {
    return window.location.pathname.slice(0, 200);
  } catch {
    return '';
  }
}

const scrub = (text: string): string => scrubSecrets(text).slice(0, 1000);

export function reportError(error: unknown, options: ReportOptions = {}): void {
  if (typeof window === 'undefined') return;
  try {
    const message = scrub(error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error');
    const code = options.code ?? (isAppError(error) ? error.code : '');
    const key = `${options.module ?? ''}|${code}|${message}`;
    const now = Date.now();
    const last = sent.get(key);
    if ((last && now - last < DEDUPE_MS) || total >= MAX_PER_SESSION) return;
    sent.set(key, now);
    total += 1;

    const root = document.documentElement;
    const body = JSON.stringify({
      level: options.level ?? 'error',
      module: options.module ?? (isAppError(error) ? (error.module ?? '') : ''),
      code,
      message,
      context: {
        path: safePath(),
        locale: root.lang || undefined,
        skin: root.dataset.skin || undefined,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        userAgent: navigator.userAgent.slice(0, 300),
        stack: error instanceof Error && error.stack ? scrub(error.stack).slice(0, 2000) : undefined,
        extra: options.extra,
      },
    });
    void fetch(`${API_BASE}/api/errors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
  } catch {
    // Reporting must never throw.
  }
}

/** Install global handlers once. Returns a cleanup function. */
export function installGlobalErrorReporting(): () => void {
  // Errors that happened before the app code was running were kept by the inline boot script.
  const early = (window as unknown as { __gkEarly?: string[] | null }).__gkEarly;
  (window as unknown as { __gkEarly?: string[] | null }).__gkEarly = null;
  for (const message of early ?? []) {
    if (message !== 'Script error.') reportError(message, { module: 'CORE', code: 'EARLY_ERROR' });
  }
  const onError = (event: ErrorEvent) => {
    // Cross-origin script errors (e.g. inside the YouTube iframe API) arrive as "Script error." with no detail.
    if (!event.error && event.message === 'Script error.') return;
    reportError(event.error ?? event.message, { module: 'CORE', code: 'UNCAUGHT' });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason as unknown;
    if (reason instanceof DOMException && (reason.name === 'AbortError' || reason.name === 'TimeoutError')) return;
    reportError(reason, { module: 'CORE', code: 'UNHANDLED_REJECTION' });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
