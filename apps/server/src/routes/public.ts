import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { parseInput } from '../http/helpers';
import { buildPublicConfig } from '../services/public-config';

const scalar = z.union([z.string().max(300), z.number(), z.boolean(), z.null()]);

const ClientErrorSchema = z.object({
  level: z.enum(['error', 'warn']).default('error'),
  module: z.string().max(16).default(''),
  code: z.string().max(64).default(''),
  message: z.string().trim().min(1).max(1000),
  context: z
    .object({
      path: z.string().max(200).optional(),
      locale: z.string().max(16).optional(),
      skin: z.string().max(32).optional(),
      viewport: z.string().max(32).optional(),
      userAgent: z.string().max(300).optional(),
      stack: z.string().max(2000).optional(),
      extra: z.record(z.string().max(40), scalar).optional(),
    })
    .optional(),
});

export async function registerPublicRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  /** Liveness + readiness: 200 only when the database answers. */
  app.get('/api/health', async (_req, reply) => {
    let db: 'ok' | 'error' = 'ok';
    try {
      await ctx.db.query('SELECT 1 AS ok');
    } catch {
      db = 'error';
    }
    return reply
      .status(db === 'ok' ? 200 : 503)
      .header('Cache-Control', 'no-store')
      .send({ ok: db === 'ok', db, version: ctx.build.version, uptimeSec: Math.floor((ctx.now() - ctx.startedAt) / 1000) });
  });

  app.get('/api/version', async (_req, reply) => reply.header('Cache-Control', 'no-store').send(ctx.build));

  /**
   * How many forwarding proxies stand in front of this server, as this request saw them: only the
   * number of entries and which headers came, never an address. Used to set how many of them the
   * server may trust (TRUST_PROXY) so that a visitor cannot pass for another address (D-089).
   */
  app.get('/api/diag/forwarded', async (req, reply) => {
    const forwarded = req.headers['x-forwarded-for'];
    const entries = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').filter((part) => part.trim()).length;
    return reply
      .header('Cache-Control', 'no-store')
      .send({ forwardedFor: entries, cfConnectingIp: typeof req.headers['cf-connecting-ip'] === 'string', trueClientIp: typeof req.headers['true-client-ip'] === 'string', xRealIp: typeof req.headers['x-real-ip'] === 'string' });
  });

  app.get('/api/config', async (req, reply) => reply.header('Cache-Control', 'no-store').send(await buildPublicConfig(ctx, req)));

  /** M18: browsers report runtime errors here so the operator can see them in the dashboard. */
  app.post(
    '/api/errors',
    { bodyLimit: 8 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parseInput(ClientErrorSchema, req.body);
      await ctx.errorLog.record({
        source: 'client',
        level: body.level,
        module: body.module,
        code: body.code,
        message: body.message,
        context: body.context,
      });
      return reply.status(204).send();
    },
  );
}
