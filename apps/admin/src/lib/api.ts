import { AppError, COMMON_ERRORS, appErrorFromJSON } from '@gk/shared-types';

export const API_BASE: string = (process.env.NEXT_PUBLIC_API_BASE ?? '').replace(/\/+$/, '');
export const APP_VERSION: string = process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0';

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
      headers: { 'x-gk-csrf': '1', ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: API_BASE ? 'include' : 'same-origin',
      cache: 'no-store',
      signal: options.signal,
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
