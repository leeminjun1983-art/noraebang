import { AppError, COMMON_ERRORS } from '@gk/shared-types';
import type { z } from 'zod';

/** Validate untrusted input; throws a 400 AppError with field-level issues. */
export function parseInput<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new AppError(COMMON_ERRORS.VALIDATION_FAILED, 'Invalid request', {
    status: 400,
    details: result.error.issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message })),
  });
}

export function notFound(message = 'Not found'): AppError {
  return new AppError(COMMON_ERRORS.NOT_FOUND, message, { status: 404 });
}

export function featureDisabled(feature: string): AppError {
  return new AppError(COMMON_ERRORS.FEATURE_DISABLED, `Feature "${feature}" is turned off`, { status: 403, details: { feature } });
}
