import { AppError, COMMON_ERRORS, appErrorFromJSON } from '@gk/shared-types';
import { API_BASE } from './env';

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Abort the request after this long (default 15 s) so the UI never waits forever. */
  timeoutMs?: number;
}

/**
 * Call the API server. Always resolves with parsed JSON or rejects with an `AppError`
 * (server error payloads keep their code; network failures become `NETWORK_ERROR`).
 */
export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), options.timeoutMs ?? 15000);
  const onAbort = () => controller.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers: options.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (cause) {
    // A caller-initiated abort is not an error the user should see.
    if (options.signal?.aborted) throw cause;
    throw new AppError(COMMON_ERRORS.NETWORK_ERROR, 'The server could not be reached', { status: 0, retryable: true, cause });
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }

  if (response.status === 204) return undefined as T;

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  // A web page instead of data means that what answered is not the API server (for example only
  // the screen files are being served): for the user that is "the server cannot be reached".
  const isJson = (response.headers.get('content-type') ?? '').includes('json');
  if (payload === null && !isJson) {
    throw new AppError(COMMON_ERRORS.NETWORK_ERROR, `The API did not answer with data (${response.status})`, { status: response.status, retryable: true });
  }

  if (!response.ok) {
    const errorPayload = (payload as { error?: unknown } | null)?.error;
    if (errorPayload) {
      const error = appErrorFromJSON(errorPayload);
      throw new AppError(error.code, error.message, { module: error.module, status: response.status, retryable: error.retryable, details: error.details });
    }
    throw new AppError(response.status === 429 ? COMMON_ERRORS.RATE_LIMITED : COMMON_ERRORS.INTERNAL_ERROR, `Request failed (${response.status})`, {
      status: response.status,
      retryable: response.status >= 500 || response.status === 429,
    });
  }
  return payload as T;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError');
}
