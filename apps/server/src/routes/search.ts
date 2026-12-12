import { SEARCH_ERRORS } from '@gk/search';
import { AppError, COMMON_ERRORS, isVideoId } from '@gk/shared-types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { featureDisabled, parseInput } from '../http/helpers';

const Country = z
  .string()
  .regex(/^[A-Za-z]{2}$/, 'expected a 2-letter country code')
  .transform((value) => value.toUpperCase())
  .optional();

const SearchQuerySchema = z.object({
  q: z.string().trim().min(1, 'the search text is empty').max(200),
  country: Country,
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/**
 * Provider states that are part of normal operation (no key yet, quota used up, provider down).
 * They are answered with their code and status but are not "server errors": the search service
 * already wrote one log entry for the cause, so the global error handler must not add one per request.
 */
const EXPECTED: readonly string[] = [SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED, SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, SEARCH_ERRORS.SEARCH_PROVIDER_ERROR];

function replyExpected(error: unknown, reply: FastifyReply): FastifyReply {
  if (error instanceof AppError && EXPECTED.includes(error.code)) {
    return reply.status(error.status).header('Cache-Control', 'no-store').send({ error: error.toJSON() });
  }
  throw error;
}

/** M02 public search API. Every route validates its input and has its own request limit. */
export async function registerSearchRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  // People in one venue often share one network address, so the operator can raise this limit.
  const perMinute = ctx.env.SEARCH_RATE_LIMIT_PER_MINUTE;

  app.get('/api/search', { config: { rateLimit: { max: perMinute, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(SearchQuerySchema, req.query);
    if (!(await ctx.settings.get('features')).search) throw featureDisabled('search');
    try {
      const result = await ctx.search.search({ query: query.q, country: query.country ?? null, limit: query.limit });
      return await reply.header('Cache-Control', 'no-store').send(result);
    } catch (error) {
      return replyExpected(error, reply);
    }
  });

  /** Start screen: quick searches of the country profile and popular songs. */
  app.get('/api/search/home', { config: { rateLimit: { max: perMinute * 2, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ country: Country }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.search) {
      return reply.header('Cache-Control', 'no-store').send({ country: query.country ?? null, quickSearches: [], popular: [], search: await ctx.search.publicStatus() });
    }
    return reply.header('Cache-Control', 'no-store').send(await ctx.search.home(query.country ?? null));
  });

  /** "Add by link": details of one video id (works, with less detail, without a search provider). */
  app.get('/api/videos/:id', { config: { rateLimit: { max: perMinute, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const query = parseInput(z.object({ country: Country }), req.query);
    if (!isVideoId(id)) throw new AppError(COMMON_ERRORS.VALIDATION_FAILED, 'Not a valid video id', { status: 400, module: 'M02' });
    if (!(await ctx.settings.get('features')).addByLink) throw featureDisabled('addByLink');
    return reply.header('Cache-Control', 'no-store').send(await ctx.search.video(id, query.country ?? null));
  });
}
