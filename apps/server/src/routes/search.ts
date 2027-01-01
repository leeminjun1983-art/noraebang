import { isLocaleCode } from '@gk/i18n';
import { SEARCH_ERRORS } from '@gk/search';
import { AppError, COMMON_ERRORS, PLAYBACK_OUTCOMES, VIDEO_ID_PATTERN, isVideoId } from '@gk/shared-types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { featureDisabled, parseInput } from '../http/helpers';
import { isAllowedOrigin } from '../http/security';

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
      // A search that found something becomes a suggestion for later typing (text and counter only).
      if (result.results.length > 0) void ctx.suggest.record(result.query).catch((error: unknown) => ctx.log.warn({ err: error }, 'could not store the search for suggestions'));
      return await reply.header('Cache-Control', 'no-store').send(result);
    } catch (error) {
      return replyExpected(error, reply);
    }
  });

  /**
   * D-251 — singers and songs by name, out of the karaoke makers' lists: asked before a search and
   * costs none. `book` is null when it has nothing (the search is next), and for visitors whose
   * songs the Korean makers do not know: another country, and no Hangul in the query.
   */
  app.get('/api/search/book', { config: { rateLimit: { max: perMinute * 2, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(SearchQuerySchema, req.query);
    if (!(await ctx.settings.get('features')).search) throw featureDisabled('search');
    const book = query.country === 'KR' || /\p{Script=Hangul}/u.test(query.q) ? ctx.songbook.find(query.q) : null;
    if (book) void ctx.suggest.record(query.q).catch((error: unknown) => ctx.log.warn({ err: error }, 'could not store the search for suggestions'));
    return reply.header('Cache-Control', 'no-store').send({ book, madeAt: ctx.songbook.state.madeAt });
  });

  /** The karaoke videos of one song of the book that play here, best first. */
  app.get('/api/search/book/song', { config: { rateLimit: { max: perMinute * 2, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ title: z.string().trim().min(1).max(200), artist: z.string().trim().min(1).max(200), country: Country }), req.query);
    if (!(await ctx.settings.get('features')).search) throw featureDisabled('search');
    return reply.header('Cache-Control', 'no-store').send({ videos: await ctx.songbook.videosOf(query, query.country ?? null) });
  });

  /** Start screen: quick searches in the screen language and popular songs of the country. */
  app.get('/api/search/home', { config: { rateLimit: { max: perMinute * 2, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ country: Country, lang: z.string().max(10).optional() }), req.query);
    // An unknown language is not an error: the country's quick searches are offered.
    const locale = query.lang && isLocaleCode(query.lang) ? query.lang : null;
    const features = await ctx.settings.get('features');
    if (!features.search) {
      return reply.header('Cache-Control', 'no-store').send({ country: query.country ?? null, quickSearches: [], popular: [], chart: null, search: await ctx.search.publicStatus() });
    }
    const [home, chart] = await Promise.all([ctx.search.home(query.country ?? null, locale), features.karaokeChart ? ctx.karaokeChart.view(query.country ?? null) : null]);
    return reply.header('Cache-Control', 'no-store').send({ ...home, chart });
  });

  /**
   * Suggestions while typing. Answered from what the server already knows (earlier searches, the
   * start-screen chart) — it never calls the search provider, so typing costs no quota.
   */
  app.get('/api/search/suggest', { config: { rateLimit: { max: perMinute * 8, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ q: z.string().trim().min(1).max(100), country: Country }), req.query);
    if (!(await ctx.settings.get('features')).search) return reply.header('Cache-Control', 'no-store').send({ suggestions: [] });
    return reply.header('Cache-Control', 'no-store').send({ suggestions: await ctx.suggest.suggest(query.q, query.country ?? null) });
  });

  /**
   * A browser tells how playing a video in the official player went: it played, or the player
   * refused it (the rights holder does not allow playback on other websites). The search ranking
   * uses this, because the search provider cannot tell it in advance. Ids and counters only.
   */
  app.post('/api/playback', { bodyLimit: 2 * 1024, config: { rateLimit: { max: perMinute, timeWindow: '1 minute' } } }, async (req, reply) => {
    // Pages of other sites cannot report in the name of their visitors.
    const origin = req.headers.origin;
    if (!isAllowedOrigin(typeof origin === 'string' ? origin : undefined, req.headers.host, ctx.env)) {
      throw new AppError(COMMON_ERRORS.FORBIDDEN, 'Origin not allowed', { status: 403, module: 'M02' });
    }
    const body = parseInput(
      z.object({
        videoId: z.string().regex(VIDEO_ID_PATTERN),
        channelId: z.string().max(64).regex(/^[A-Za-z0-9_-]*$/).default(''),
        country: Country,
        outcome: z.enum(PLAYBACK_OUTCOMES),
        code: z.string().max(64).regex(/^[A-Z0-9_]*$/).optional(),
      }),
      req.body,
    );
    await ctx.playback.report({ videoId: body.videoId, channelId: body.channelId || ctx.search.channelIdOf(body.videoId), country: body.country ?? null, outcome: body.outcome, code: body.code, reporter: req.ip });
    // A video of a registered channel: the review learns what this country's player showed.
    // "Played" becomes a reviewed result only once different visitors saw it (D-089).
    const status = ctx.playback.own(body.videoId, body.country ?? null);
    await ctx.review.noteVisitor(body.videoId, body.country ?? null, status === 'ok' && !ctx.playback.playedForOthers(body.videoId, body.country ?? null) ? null : status);
    return reply.status(204).send();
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
