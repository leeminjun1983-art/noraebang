import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context';
import { requireKey } from '../http/key-guard';
import { FactoryStatusService } from '../services/factory-status';

/**
 * D-195 — the live board of the factory for another site's server. Only reads, and only this: its
 * key (STATUS_KEY) opens neither the scan report nor the dashboard. Without the key set it does not exist.
 */
export async function registerFactoryStatusRoute(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  const key = ctx.env.STATUS_KEY;
  if (!key) return;
  const status = new FactoryStatusService(ctx);
  app.get('/api/status/factory', { onRequest: requireKey(key, 'Status key required'), config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    try {
      return await status.read();
    } catch (error) {
      // Asked every few seconds: not one entry of the error log each time.
      req.log.warn({ err: error }, 'factory status could not be read');
      return reply.status(503).send({ error: { code: 'STATUS_UNAVAILABLE', message: 'The factory status could not be read', retryable: true, status: 503 } });
    }
  });
}
