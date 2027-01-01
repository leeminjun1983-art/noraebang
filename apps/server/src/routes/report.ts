import { factoryLine, type Product } from '@gk/dance-board';
import { decodeLearned, reviewDance } from '@gk/dance-coach';
import { AppError, VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { notFound, parseInput } from '../http/helpers';
import { requireKey } from '../http/key-guard';
import { boardParts } from '../services/factory-status';
import { watchStops } from '../services/stop-watch';

/**
 * D-182 — what the scans found, for a check from outside without the operator's password. Only
 * reads: a key of its own (REPORT_KEY) opens these routes and nothing else. Without the key
 * set they do not exist.
 */
export async function registerReportRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  const key = ctx.env.REPORT_KEY;
  if (!key) return;

  await app.register(async (report) => {
    report.addHook('onRequest', requireKey(key, 'Report key required'));
    const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

    // D-198: when the work on the operator's screen began and why it ended, the newest first.
    const factoryRuns = async () =>
      (await ctx.db.query<{ at: Date; action: string; target: string; after_value: { why?: string } | null; note: string }>("SELECT at, action, target, after_value, note FROM audit_log WHERE action IN ('factory.start', 'factory.end') ORDER BY id DESC LIMIT 40")).map((row) => ({
        at: new Date(row.at).toISOString(),
        event: row.action.slice('factory.'.length),
        window: row.target,
        why: row.after_value?.why ?? '',
        text: row.note,
      }));

    // D-199: what went wrong in the last day (without what came with it), and what used the searches of the last two days.
    const errors = async () =>
      (await ctx.errorLog.list({ limit: 200 })).filter((entry) => Date.parse(entry.at) > ctx.now() - 86_400_000).map(({ at, source, level, module, code, message, version }) => ({ at, source, level, module, code, message: message.slice(0, 1000), version }));

    // D-216: the whole sets and what the other songs lack, counted as the operator's screen counts them.
    const stores = async () => {
      const read = boardParts(ctx);
      const [work, finds, learned, links, attempts, repairs, problems] = await Promise.all([read.work(), read.finds(), read.learned(), read.links(), read.attempts(), read.repairs(), read.problems()]);
      const line = factoryLine({ work, finds, learned, links, attempts, repairs, problems, running: ctx.running.list() });
      const told = (songs: readonly Product[]) => songs.map(({ id, name, shown, faults, film }) => ({ songVideoId: id, title: name, shown, lacks: faults.map((fault) => fault.text[0]), film: film?.[0] ?? null }));
      return line && { products: told(line.products), review: told(line.review), held: line.stations.flatMap((station) => station.held.map((song) => ({ songVideoId: song.id, title: song.name, at: station.id, waits: song.text[0] }))) };
    };

    // D-200: what is next for each song, who does it and since when; what was laid aside; and what the server tried.
    report.get('/api/report/dance', limit, async () => {
      const [learned, links, attempts, songs, problems, scans, runs, failures, usage, duties, asides, tries, usageByWork, checks, stuck, line, lists] = await Promise.all([ctx.learned.learnedList(), ctx.learned.songLinks(), ctx.learnQueue.learnAttempts(), ctx.danceFinds.list(), ctx.danceProblems.board(), ctx.scanLog.list(), factoryRuns(), errors(), ctx.apiUsage.list(2), ctx.danceDuties.records(), ctx.danceDuties.asides(), ctx.danceRepair.tries(), ctx.apiUsage.byWork(2), ctx.factoryCheck.list(), ctx.danceRepair.stuck(), stores(), ctx.videoLists.states()]);
      return { build: ctx.build, learned, links, attempts, songs, problems, scans, runs, errors: failures, usage, duties, asides, tries, usageByWork, checks, stuck: stuck.songs, line, lists, songbook: ctx.songbook.state, running: ctx.running.list() };
    });

    // D-234: which work keeps the server from answering, watched for up to a minute.
    report.get('/api/report/stops', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
      const { seconds } = parseInput(z.object({ seconds: z.coerce.number().int().min(1).max(60).default(30) }), req.query);
      const watched = await watchStops(seconds);
      if (!watched) throw new AppError('REPORT_BUSY', 'The server is being watched already', { status: 409, module: 'M12' });
      return { build: ctx.build, uptimeSec: Math.round(process.uptime()), ...watched };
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
