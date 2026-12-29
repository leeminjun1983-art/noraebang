import { isSettingKey } from '@gk/settings';
import { AppError, COMMON_ERRORS } from '@gk/shared-types';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { notFound, parseInput } from '../http/helpers';
import { isAllowedOrigin } from '../http/security';
import { ADMIN_ERRORS } from '../services/admin-auth';
import { registerAdminLyricsRoutes } from './admin-lyrics';
import { registerAdminDanceRoutes } from './dance';
import { registerAdminDanceLearnRoutes } from './dance-learn';
import { registerAdminRoomRoutes } from './rooms';
import { boardParts } from '../services/factory-status';
import { RUN_ENDS, RUNNING_STEPS } from '../services/running-work';

export const ADMIN_COOKIE = 'gk_admin';
const ACTOR = 'admin';

function cookieOf(req: FastifyRequest): string | undefined {
  return (req.cookies as Record<string, string | undefined> | undefined)?.[ADMIN_COOKIE];
}

function cookieOptions(req: FastifyRequest, maxAgeSec: number) {
  return {
    path: '/api/admin',
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: req.protocol === 'https',
    maxAge: maxAgeSec,
  };
}

/** CSRF defence for state-changing admin calls: same-site cookie + allowed Origin + custom header. */
function assertSafeOrigin(req: FastifyRequest, ctx: ServerContext): void {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.origin;
  if (!isAllowedOrigin(typeof origin === 'string' ? origin : undefined, req.headers.host, ctx.env)) {
    throw new AppError(COMMON_ERRORS.FORBIDDEN, 'Origin not allowed', { status: 403, module: 'M14' });
  }
  if (req.headers['x-gk-csrf'] !== '1') {
    throw new AppError(COMMON_ERRORS.FORBIDDEN, 'Missing CSRF header', { status: 403, module: 'M14' });
  }
}

export async function registerAdminRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  // ---- Authentication (not behind the session guard) -----------------------------------
  app.post(
    '/api/admin/login',
    { bodyLimit: 2 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      assertSafeOrigin(req, ctx);
      const body = parseInput(z.object({ password: z.string().min(1).max(256) }), req.body);
      const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
      try {
        const session = await ctx.adminAuth.login(body.password, req.ip, userAgent);
        await ctx.settings.recordAudit(ACTOR, 'admin.login', '', { note: `ip ${req.ip}` });
        reply.setCookie(ADMIN_COOKIE, session.token, cookieOptions(req, ctx.adminAuth.sessionMaxAgeSec));
        return { ok: true, expiresAt: session.expiresAt };
      } catch (error) {
        if (error instanceof AppError && error.code === ADMIN_ERRORS.LOGIN_FAILED) {
          await ctx.settings.recordAudit('anonymous', 'admin.login_failed', '', { note: `ip ${req.ip}` });
        }
        throw error;
      }
    },
  );

  app.post('/api/admin/logout', async (req: FastifyRequest, reply: FastifyReply) => {
    assertSafeOrigin(req, ctx);
    await ctx.adminAuth.logout(cookieOf(req));
    reply.clearCookie(ADMIN_COOKIE, { path: '/api/admin' });
    return { ok: true };
  });

  app.get('/api/admin/session', async (req, reply) => {
    const [configured, authenticated] = await Promise.all([ctx.adminAuth.isConfigured(), ctx.adminAuth.verify(cookieOf(req))]);
    return reply.header('Cache-Control', 'no-store').send({ configured, authenticated });
  });

  // ---- Everything below requires a valid admin session ---------------------------------
  await app.register(async (admin) => {
    admin.addHook('preHandler', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!(await ctx.adminAuth.verify(cookieOf(req)))) {
        throw new AppError(COMMON_ERRORS.UNAUTHORIZED, 'Admin login required', { status: 401, module: 'M14' });
      }
      assertSafeOrigin(req, ctx);
    });

    const status = async () => {
      let dbOk = true;
      try {
        await ctx.db.query('SELECT 1 AS ok');
      } catch {
        dbOk = false;
      }
      const memory = process.memoryUsage();
      return {
        build: ctx.build,
        environment: ctx.env.NODE_ENV,
        node: process.version,
        uptimeSec: Math.floor((ctx.now() - ctx.startedAt) / 1000),
        memoryMb: { rss: Math.round(memory.rss / 1048576), heapUsed: Math.round(memory.heapUsed / 1048576) },
        database: { kind: ctx.db.kind, ok: dbOk },
        errors: dbOk ? await ctx.errorLog.stats(ctx.now()) : { lastHour: 0, last24h: 0, total: 0 },
      };
    };
    admin.get('/api/admin/status', status);

    // D-166: what the operator's windows work at right now; each says so again while it does.
    const { running } = ctx;
    admin.get('/api/admin/running', async () => ({ running: running.list() }));
    admin.put('/api/admin/running', { bodyLimit: 2 * 1024 }, async (req, reply) => {
      const { id, window, step, name, build, renews, song } = parseInput(z.object({ song: z.string().max(40).optional(),  renews: z.boolean().default(false), build: z.string().max(40).default(''), id: z.string().min(1).max(40), window: z.string().min(1).max(40).optional(), step: z.enum(RUNNING_STEPS).nullable(), name: z.string().max(200).default('') }), req.body);
      // D-198: signed in for as long as it works. A sign that cannot be renewed now is renewed by the next one.
      const token = cookieOf(req);
      const renewed = step !== null && (await ctx.adminAuth.renew(token).catch(() => false));
      if (renewed && token) reply.setCookie(ADMIN_COOKIE, token, cookieOptions(req, ctx.adminAuth.sessionMaxAgeSec));
      // D-222: a window that does not say its song is one of before that rule.
      if (song === undefined) ctx.songWork.claims.heard('');
      else if (window && step) ctx.songWork.claims.heard(window, song);
      // D-219: `build` tells the window that there is a newer version to take up.
      return { ok: true, build: ctx.build.fingerprint, stop: running.say(id, step ? { step, name } : null, window, build, renews) };
    });
    // D-198: when the work began and why it ended. A start without an end: the window was closed, or the computer slept.
    admin.post('/api/admin/running/log', { bodyLimit: 4 * 1024 }, async (req) => {
      const { window, event, why, text } = parseInput(z.object({ window: z.string().min(1).max(40), event: z.enum(['start', 'end']), why: z.enum(RUN_ENDS).optional(), text: z.string().max(500).default('') }), req.body);
      if (event === 'end') ctx.songWork.claims.take(window);
      await ctx.settings.recordAudit(ACTOR, `factory.${event}`, window, { ...(why ? { after: { why } } : {}), note: text });
      return { ok: true };
    });
    // D-193: the power switch of the live board: the windows hear it when they speak next.
    admin.post('/api/admin/running/stop', async (req) => ({ windows: running.stopAll(parseInput(z.object({ window: z.string().min(1).max(40).optional() }), req.body ?? {}).window) }));

    // D-148: all the site map shows, in one request (it is read on every screen). What cannot be read is null.
    admin.get('/api/admin/map', async (req) => {
      const part = <T,>(read: () => Promise<T>): Promise<T | null> =>
        Promise.resolve()
          .then(read)
          .catch((error: unknown) => {
            req.log.warn({ err: error }, 'site map: a part could not be read');
            return null;
          });
      const board = boardParts(ctx);
      const [server, search, review, pronunciation, rooms, work, finds, learned, links, attempts, repairs, problems, visitors] = await Promise.all([
        part(status),
        part(() => ctx.search.adminStatus()),
        part(async () => {
          const { totals, channels } = await ctx.review.dashboard();
          return { totals, channels: channels.map(({ channelId, title, lastError, warning }) => ({ channelId, title, lastError, warning })) };
        }),
        part(async () => ({ pendingSuggestions: (await ctx.pronunciation.adminStatus()).pendingSuggestions })),
        part(async () => ({ total: (await ctx.rooms.adminList()).total, enabled: (await ctx.settings.get('features')).rooms })),
        part(board.work),
        part(board.finds),
        part(board.learned),
        part(board.links),
        part(board.attempts),
        part(board.repairs),
        part(board.problems),
        // D-164: what visitors have switched on, and the skin they see first.
        part(async () => {
          const [features, themes] = await Promise.all([ctx.settings.get('features'), ctx.settings.get('themes.config')]);
          return { dance: features.danceCoach, microphone: features.microphone, ads: features.ads, skin: themes.defaultSkin };
        }),
      ]);
      return { status: server, search, review, pronunciation, rooms, work, finds, learned, links, attempts, repairs, problems, visitors, running: running.list() };
    });

    admin.get('/api/admin/settings', async () => ({ settings: await ctx.settings.listMeta() }));

    admin.get('/api/admin/settings/:key', async (req) => {
      const { key } = req.params as { key: string };
      if (!isSettingKey(key)) throw notFound(`Unknown setting "${key}"`);
      return ctx.settings.getMeta(key);
    });

    admin.put('/api/admin/settings/:key', { bodyLimit: 256 * 1024 }, async (req) => {
      const { key } = req.params as { key: string };
      if (!isSettingKey(key)) throw notFound(`Unknown setting "${key}"`);
      const body = parseInput(z.object({ value: z.unknown(), note: z.string().max(200).default('') }), req.body);
      const result = await ctx.settings.set(key, body.value, ACTOR, body.note);
      if (!result.ok) {
        throw new AppError(COMMON_ERRORS.VALIDATION_FAILED, 'The setting value is not valid — nothing was changed', {
          status: 400,
          module: 'M14',
          details: result.issues,
        });
      }
      return ctx.settings.getMeta(key);
    });

    admin.post('/api/admin/settings/:key/reset', async (req) => {
      const { key } = req.params as { key: string };
      if (!isSettingKey(key)) throw notFound(`Unknown setting "${key}"`);
      await ctx.settings.reset(key, ACTOR);
      return ctx.settings.getMeta(key);
    });

    admin.post('/api/admin/settings/reset-all', async (req) => {
      parseInput(z.object({ confirm: z.literal('RESET') }), req.body);
      await ctx.settings.resetAll(ACTOR);
      return { ok: true, settings: await ctx.settings.listMeta() };
    });

    admin.get('/api/admin/audit', async (req) => {
      const query = parseInput(z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), target: z.string().max(64).optional() }), req.query);
      return { entries: await ctx.settings.audit(query.limit, query.target) };
    });

    admin.get('/api/admin/errors', async (req) => {
      const query = parseInput(
        z.object({
          limit: z.coerce.number().int().min(1).max(500).default(100),
          source: z.enum(['server', 'client']).optional(),
          level: z.enum(['error', 'warn']).optional(),
        }),
        req.query,
      );
      return { entries: await ctx.errorLog.list(query), stats: await ctx.errorLog.stats(ctx.now()) };
    });

    admin.delete('/api/admin/errors', async () => {
      await ctx.errorLog.clear();
      await ctx.settings.recordAudit(ACTOR, 'errors.clear');
      return { ok: true };
    });

    // M16 — QA results for the dashboard (work order §1 rule 8, §17).
    admin.get('/api/admin/qa', async () => ctx.qaReport.load());

    // M02 — provider status, ranking preview and cache control for the search settings screen.
    admin.get('/api/admin/search/status', async () => ctx.search.adminStatus());

    admin.get('/api/admin/search/preview', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
      const query = parseInput(z.object({ q: z.string().trim().min(1).max(200), country: z.string().regex(/^[A-Za-z]{2}$/).optional() }), req.query);
      const { outcome, scored } = await ctx.search.preview({ query: query.q, country: query.country?.toUpperCase() ?? null });
      return { query: outcome.query, country: outcome.country, steps: outcome.steps, partial: outcome.partial, sample: outcome.sample, results: scored };
    });

    admin.post('/api/admin/search/cache/clear', async () => {
      const removed = await ctx.search.clearCache();
      await ctx.settings.recordAudit(ACTOR, 'search.cache_clear', '', { note: `${removed} entries` });
      return { ok: true, removed };
    });

    // M03 → M02 — what real players reported (videos / channels that were refused or played).
    admin.get('/api/admin/playback', async () => ctx.playback.adminView());

    admin.post('/api/admin/playback/clear', async (req) => {
      const body = parseInput(z.object({ videoId: z.string().regex(/^[A-Za-z0-9_-]{6,32}$/).optional() }), req.body ?? {});
      const removed = await ctx.playback.clear(body.videoId);
      await ctx.settings.recordAudit(ACTOR, 'playback.clear', body.videoId ?? '', { note: `${removed} rows` });
      return { ok: true, removed };
    });

    // M03 — list for the playback test: a channel's most viewed videos (official Data API, metadata only).
    admin.get('/api/admin/playtest/list', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
      const query = parseInput(
        z
          .object({
            channel: z.string().regex(/^UC[A-Za-z0-9_-]{6,30}$/).optional(),
            video: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
            max: z.coerce.number().int().min(1).max(100).default(100),
          })
          .refine((value) => !!value.channel !== !!value.video, { message: 'Give a channel id or a video id' }),
        req.query,
      );
      const list = await ctx.search.channelTop({ channelId: query.channel, videoId: query.video, max: query.max });
      const status = await ctx.search.adminStatus();
      return {
        channelId: list.channelId,
        channelTitle: list.channelTitle,
        cached: list.cached,
        sample: status.provider === 'fixture',
        unitsToday: status.unitsToday,
        dailyUnitBudget: status.dailyUnitBudget,
        videos: list.videos.map((video) => ({
          videoId: video.videoId,
          title: video.title,
          durationSec: video.durationSec,
          viewCount: video.viewCount,
          embeddable: video.embeddable,
          blockedIn: video.blockedIn,
          allowedIn: video.allowedIn,
        })),
      };
    });

    // Review engine — registered channels, their new uploads, what playback showed per country.
    admin.get('/api/admin/review', async () => ctx.review.dashboard());

    admin.post('/api/admin/review/channels', { bodyLimit: 2 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
      const body = parseInput(
        z
          .object({
            channel: z.string().regex(/^UC[A-Za-z0-9_-]{6,30}$/).optional(),
            video: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
            country: z.string().regex(/^[A-Za-z]{2}$/),
          })
          .refine((value) => !!value.channel !== !!value.video, { message: 'Give a channel id or a video id' }),
        req.body,
      );
      let channelId = body.channel ?? '';
      if (!channelId && body.video) {
        const videoId = body.video;
        const found = await ctx.search.direct(1, (provider) => provider.videos([videoId]));
        channelId = found.ok ? (found.value.videos.find((video) => video.videoId === videoId)?.channelId ?? '') : '';
        if (!channelId) throw notFound('This video does not exist, is private, or the search provider is not available');
      }
      const channel = await ctx.review.addChannel({ channelId, country: body.country });
      await ctx.settings.recordAudit(ACTOR, 'review.channel_add', channel.channelId, { note: `${channel.country} ${channel.title}`.slice(0, 200) });
      return { ok: true, channel };
    });

    admin.delete('/api/admin/review/channels/:id', async (req) => {
      const { id } = req.params as { id: string };
      if (!(await ctx.review.removeChannel(id))) throw notFound('This channel is not registered');
      await ctx.settings.recordAudit(ACTOR, 'review.channel_remove', id);
      return { ok: true };
    });

    admin.post('/api/admin/review/run', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async () => {
      const result = await ctx.review.run({ force: true });
      await ctx.settings.recordAudit(ACTOR, 'review.run', '', { note: `${result.channels} channels, ${result.newVideos} new videos` });
      return { ok: true, ...result };
    });

    admin.get('/api/admin/review/queue', async (req) => {
      const query = parseInput(z.object({ country: z.string().regex(/^[A-Za-z]{2}$/), limit: z.coerce.number().int().min(1).max(200).default(100), offset: z.coerce.number().int().min(0).max(100_000).default(0) }), req.query);
      return { ...(await ctx.review.queue(query.country, query.limit, query.offset)), chart: await ctx.karaokeChart.admin(query.country) };
    });

    // The queue of a country ran empty: list the next older part of its channels (5,000 more each).
    admin.post('/api/admin/review/next-chunk', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
      const body = parseInput(z.object({ country: z.string().regex(/^[A-Za-z]{2}$/), skipped: z.number().int().min(0).max(100_000).default(0) }), req.body);
      const result = await ctx.review.nextChunk(body.country, body.skipped);
      if (result.added > 0) await ctx.settings.recordAudit(ACTOR, 'review.next_chunk', body.country.toUpperCase(), { note: `${result.added} videos` });
      return { ok: true, ...result };
    });

    // What the operator's own device showed for videos of the queue, in the country it is in.
    admin.post('/api/admin/review/results', { bodyLimit: 32 * 1024 }, async (req) => {
      const body = parseInput(
        z.object({
          country: z.string().regex(/^[A-Za-z]{2}$/),
          results: z
            .array(z.object({ videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/), verdict: z.enum(['verified', 'refused']), code: z.string().max(64).regex(/^[A-Za-z0-9_]*$/).optional() }))
            .min(1)
            .max(200),
        }),
        req.body,
      );
      // Results past the daily maximum (setting "review.config") are not taken: `pace.remaining` tells the page to stop.
      return { ok: true, ...(await ctx.review.recordOperator(body.country, body.results)) };
    });

    // M02 — searches remembered for the suggestions shown while typing.
    admin.get('/api/admin/search/terms', async () => ctx.suggest.adminView());

    admin.post('/api/admin/search/terms/clear', async () => {
      const removed = await ctx.suggest.clear();
      await ctx.settings.recordAudit(ACTOR, 'search.terms_clear', '', { note: `${removed} terms` });
      return { ok: true, removed };
    });

    admin.get('/api/admin/usage', async (req) => {
      const query = parseInput(z.object({ days: z.coerce.number().int().min(1).max(90).default(14) }), req.query);
      const [rows, works] = await Promise.all([ctx.apiUsage.list(query.days), ctx.apiUsage.byWork(query.days)]);
      return { rows, works };
    });

    // M05 / M06 — lyrics, pronunciation corrections and suggestions.
    registerAdminLyricsRoutes(admin, ctx, ACTOR);

    // M12 — choreography and videos without dance coach.
    registerAdminDanceRoutes(admin, ctx, ACTOR);
    registerAdminDanceLearnRoutes(admin, ctx, ACTOR);

    // M07 / M08 — rooms.
    registerAdminRoomRoutes(admin, ctx, ACTOR);
  });
}
