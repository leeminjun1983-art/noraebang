import { AppError, COMMON_ERRORS, appErrorFromJSON } from '@gk/shared-types';

export const API_BASE: string = (process.env.NEXT_PUBLIC_API_BASE ?? '').replace(/\/+$/, '');
export const APP_VERSION: string = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0';

/** This window, for as long as its page is open: the server gives a song to one window only (D-222). */
export const WINDOW = Math.random().toString(36).slice(2, 14);

const unauthorizedListeners = new Set<() => void>();

/** Called when any admin request comes back 401 (session expired / logged out elsewhere). */
export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export interface AdminApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Sent to the end also when the page is left right after. */
  keepalive?: boolean;
}

/**
 * Call an authenticated admin endpoint (`/api/admin/*`).
 * The session lives in an httpOnly cookie; the custom header is part of the CSRF defence.
 */
export async function adminApi<T>(path: string, options: AdminApiOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/admin${path}`, {
      method: options.method ?? 'GET',
      headers: { 'x-gk-csrf': '1', 'x-gk-window': WINDOW, ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: API_BASE ? 'include' : 'same-origin',
      cache: 'no-store',
      signal: options.signal,
      ...(options.keepalive ? { keepalive: true } : {}),
    });
  } catch (cause) {
    if (options.signal?.aborted) throw cause;
    throw new AppError(COMMON_ERRORS.NETWORK_ERROR, 'The server could not be reached', { status: 0, retryable: true, cause });
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errorPayload = (payload as { error?: unknown } | null)?.error;
    const parsed = errorPayload ? appErrorFromJSON(errorPayload) : null;
    const error = new AppError(parsed?.code ?? COMMON_ERRORS.INTERNAL_ERROR, parsed?.message ?? `Request failed (${response.status})`, {
      status: response.status,
      details: parsed?.details,
      retryable: response.status >= 500 || response.status === 429,
    });
    if (response.status === 401 && path !== '/login') for (const listener of unauthorizedListeners) listener();
    throw error;
  }
  return payload as T;
}

/** The server restarts (a new version, a free server waking up) or the connection drops: over in a minute or two. */
const AWAY: readonly number[] = [0, 429, 502, 503, 504];
const WAITS_SEC: readonly number[] = [2, 5, 10, 20, 30, 60, 60, 60, 60];

/**
 * D-170 — for work that runs by itself for hours: a call the server could not be reached for is made
 * again, for about five minutes, while `goOn` says so. Only for calls that may be made twice.
 */
export async function patientApi<T>(path: string, options: AdminApiOptions, goOn: () => boolean, away: (waiting: boolean) => void = () => undefined): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try {
      const answer = await adminApi<T>(path, options);
      if (tries > 0) away(false);
      return answer;
    } catch (error) {
      const wait = WAITS_SEC[tries];
      if (!(error instanceof AppError) || !AWAY.includes(error.status) || wait === undefined || !goOn()) {
        if (tries > 0) away(false);
        throw error;
      }
      away(true);
      for (let sec = 0; sec < wait && goOn(); sec += 1) await new Promise((next) => setTimeout(next, 1000));
    }
  }
}
