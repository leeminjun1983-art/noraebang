/**
 * Common error model shared by every module.
 * Each module defines its own error codes (see `errors.ts` in each package) and
 * throws/returns `AppError` so that UI, server and logs can treat errors uniformly.
 */

export type ModuleId =
  | 'M01' | 'M02' | 'M03' | 'M04' | 'M05' | 'M06' | 'M07' | 'M08' | 'M09' | 'M10'
  | 'M11' | 'M12' | 'M13' | 'M14' | 'M15' | 'M16' | 'M17' | 'M18' | 'M19' | 'CORE';

export interface AppErrorShape {
  /** Stable machine-readable code, e.g. `SEARCH_QUOTA_EXCEEDED`. */
  code: string;
  /** Developer-facing message (English). UI text comes from i18n using `code`. */
  message: string;
  module?: ModuleId;
  /** Suggested HTTP status when the error crosses the API boundary. */
  status?: number;
  /** Whether retrying the same operation later can succeed. */
  retryable?: boolean;
  details?: unknown;
}

export class AppError extends Error implements AppErrorShape {
  readonly code: string;
  readonly module?: ModuleId;
  readonly status: number;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor(code: string, message: string, opts: Omit<AppErrorShape, 'code' | 'message'> & { cause?: unknown } = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'AppError';
    this.code = code;
    this.module = opts.module;
    this.status = opts.status ?? 500;
    this.retryable = opts.retryable ?? false;
    this.details = opts.details;
  }

  toJSON(): AppErrorShape {
    return {
      code: this.code,
      message: this.message,
      module: this.module,
      status: this.status,
      retryable: this.retryable,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError || (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AppError');
}

/** Wrap anything thrown into an AppError without losing the original cause. */
export function toAppError(e: unknown, fallbackCode = 'INTERNAL_ERROR', module?: ModuleId): AppError {
  if (e instanceof AppError) return e;
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Unknown error';
  return new AppError(fallbackCode, message, { module, cause: e });
}

/** Parse an error payload received over HTTP / WebSocket back into an AppError. */
export function appErrorFromJSON(value: unknown, fallbackCode = 'INTERNAL_ERROR'): AppError {
  if (typeof value === 'object' && value !== null) {
    const v = value as Partial<AppErrorShape>;
    if (typeof v.code === 'string') {
      return new AppError(v.code, typeof v.message === 'string' ? v.message : v.code, {
        module: v.module,
        status: typeof v.status === 'number' ? v.status : undefined,
        retryable: v.retryable === true,
        details: v.details,
      });
    }
  }
  return new AppError(fallbackCode, 'Unexpected error payload');
}

export const COMMON_ERRORS = {
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NETWORK_ERROR: 'NETWORK_ERROR',
  FEATURE_DISABLED: 'FEATURE_DISABLED',
} as const;
