import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError, COMMON_ERRORS } from '@gk/shared-types';
import type { onRequestAsyncHookHandler } from 'fastify';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** For addresses that only read, opened with a key of their own (`Authorization: Bearer <key>`) instead of the operator's password. */
export function requireKey(key: string, message: string): onRequestAsyncHookHandler {
  const expected = digest(`Bearer ${key}`);
  return async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) throw new AppError(COMMON_ERRORS.UNAUTHORIZED, message, { status: 401, module: 'M14' });
  };
}
