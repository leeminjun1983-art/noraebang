import { createHash, timingSafeEqual } from 'node:crypto';
import { decodeLearned, reviewDance } from '@gk/dance-coach';
import { AppError, COMMON_ERRORS, VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { notFound, parseInput } from '../http/helpers';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * D-182 — what the scans found, for a check from outside without the operator's password. Only
 * reads: a key of its own (REPORT_KEY) opens these two routes and nothing else. Without the key
 * set they do not exist.
 */
export async function registerReportRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  const key = ctx.env.REPORT_KEY;
  if (!key) return;
  const expected = digest(`Bearer ${key}`);

  await app.register(async (report) => {
    report.addHook('onRequest', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) throw new AppError(COMMON_ERRORS.UNAUTHORIZED, 'Report key required', { status: 401, module: 'M14' });
    });
    const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

    report.get('/api/report/dance', limit, async () => {
      const [learned, links, attempts, songs, problems, scans] = await Promise.all([ctx.learned.learnedList(), ctx.learned.songLinks(), ctx.learnQueue.learnAttempts(), ctx.danceFinds.list(), ctx.danceProblems.board(), ctx.scanLog.list()]);
      return { build: ctx.build, learned, links, attempts, songs, problems, scans };
    });

    // The moves read from one video (shown to visitors or not) and its doubtful stretches.
    report.get('/api/report/dance/:danceVideoId', limit, async (req) => {
      const { danceVideoId } = parseInput(z.object({ danceVideoId: z.string().regex(VIDEO_ID_PATTERN) }), req.params);
      const rows = await ctx.db.query<{ data: unknown }>('SELECT data FROM learned_choreography WHERE dance_video_id = $1', [danceVideoId]);
      const dance = rows[0] ? decodeLearned(rows[0].data) : null;
      if (!dance) throw notFound('Nothing was learned from this video');
      return { review: reviewDance(dance), document: rows[0]!.data };
    });
  });
}
