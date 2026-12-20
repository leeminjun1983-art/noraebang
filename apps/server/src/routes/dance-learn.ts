import { parseAliasLines } from '@gk/search';
import { VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { notFound, parseInput } from '../http/helpers';
import { LEARN_ATTEMPT_REASONS, LEARN_ATTEMPT_STATUSES } from '../services/dance-learn-queue';
import { LINK_OFFSET_MAX, SONG_LINKS_MAX } from '../services/dance-learned';

const VideoId = z.string().regex(VIDEO_ID_PATTERN, 'invalid video id');

/**
 * Operator API for choreography learned from dance videos (D-100 – D-111). Registered inside the
 * admin scope: every route already requires a signed-in operator, an allowed Origin and the CSRF header.
 */
export function registerAdminDanceLearnRoutes(admin: FastifyInstance, ctx: ServerContext, actor: string): void {
  // Learned from a dance video on the operator's screen (D-100).
  admin.get('/api/admin/dance/learned', async () => ({ learned: await ctx.learned.learnedList() }));
  admin.get('/api/admin/dance/learned-listing', async () => ({ listing: await ctx.learned.learnedListing() }));

  // Keyed by the dance video it was learned from (D-101).
  admin.put('/api/admin/dance/learned/:danceVideoId', { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(
      z.object({ document: z.unknown(), title: z.string().max(300).optional(), songVideoIds: z.array(VideoId).max(SONG_LINKS_MAX).optional(), autoLinked: z.boolean().optional() }),
      req.body,
    );
    const saved = await ctx.learned.saveLearned(danceVideoId, body.document, body.title ?? '');
    // D-110: the noraebang songs the operator confirmed for this dance video.
    const linked = await ctx.learned.linkSongs(danceVideoId, body.songVideoIds ?? [], body.autoLinked === true);
    await ctx.settings.recordAudit(actor, 'dance.learn', danceVideoId, { after: { title: saved.title, seconds: saved.seconds, coverage: saved.coverage, songVideoIds: body.songVideoIds ?? [] } });
    return { ...saved, linked };
  });

  // The links kept between learned dance videos and noraebang videos, and cutting a wrong one.
  admin.get('/api/admin/dance/learned-links', async () => ({ links: await ctx.learned.songLinks() }));
  admin.delete('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    if (!(await ctx.learned.unlinkSong(danceVideoId, songVideoId))) throw notFound('No such link');
    await ctx.settings.recordAudit(actor, 'dance.unlink', danceVideoId, { note: songVideoId });
    return { ok: true };
  });

  admin.put('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    const body = parseInput(z.object({ offsetSec: z.number().min(-LINK_OFFSET_MAX).max(LINK_OFFSET_MAX) }), req.body);
    if (!(await ctx.learned.setLinkOffset(danceVideoId, songVideoId, body.offsetSec))) throw notFound('No such link');
    await ctx.settings.recordAudit(actor, 'dance.offset', danceVideoId, { after: { songVideoId, offsetSec: body.offsetSec } });
    return { ok: true };
  });

  // D-110: which noraebang song a dance video dances, read from its title (one provider call).
  admin.get('/api/admin/dance/song-match', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.query);
    const lookup = await ctx.search.video(danceVideoId, null);
    const title = lookup.video.title;
    const learn = await ctx.settings.get('dance.learn');
    return { danceVideoId, title, known: lookup.known, songs: title ? await ctx.learned.songsForDance(title, 5, parseAliasLines(learn.nameAliases)) : [] };
  });

  // Automatic learning (D-102): what to learn next, looking up dance videos, what was not kept.
  admin.get('/api/admin/dance/learn-queue', async (req) => {
    const query = parseInput(z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
    const learn = await ctx.settings.get('dance.learn');
    return ctx.learnQueue.learnQueue(query.limit, learn.priorityArtists);
  });

  admin.post('/api/admin/dance/learn-queue/lookup', async (req) => {
    const body = parseInput(z.object({ count: z.number().int().min(1).max(10).default(5) }), req.body ?? {});
    const learn = await ctx.settings.get('dance.learn');
    const { notLookedUp } = await ctx.learnQueue.learnQueue(1, learn.priorityArtists);
    let looked = 0;
    let found = 0;
    let busy = false;
    for (const videoId of notLookedUp.slice(0, body.count)) {
      // The same search and limits as a visitor's dance video (D-095): at most 20 new songs a day.
      const answer = await ctx.danceVideo.forVideo(videoId, null).catch(() => ({ candidates: [], reason: 'unavailable' as const }));
      if (answer.reason === 'busy') {
        busy = true;
        break;
      }
      // D-107: then one person dancing the song (covers), once per song.
      const solo = await ctx.danceVideo.addSolo(videoId).catch(() => 'unavailable' as const);
      if (solo === 'busy') {
        busy = true;
        break;
      }
      looked += 1;
      if (answer.candidates.length > 0 || solo === 'added') found += 1;
    }
    return { looked, found, busy, left: Math.max(0, notLookedUp.length - looked) };
  });

  admin.get('/api/admin/dance/learn-attempts', async () => ({ attempts: await ctx.learnQueue.learnAttempts() }));

  admin.put('/api/admin/dance/learn-attempts/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(
      z.object({
        songVideoId: z.string().regex(VIDEO_ID_PATTERN).or(z.literal('')).default(''),
        title: z.string().max(300).default(''),
        status: z.enum(LEARN_ATTEMPT_STATUSES),
        reason: z.enum(LEARN_ATTEMPT_REASONS),
        coverage: z.number().min(0).max(1).default(0),
      }),
      req.body,
    );
    await ctx.learnQueue.recordAttempt({ danceVideoId, ...body });
    return { ok: true };
  });

  admin.delete('/api/admin/dance/learn-attempts/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    if (!(await ctx.learnQueue.removeAttempt(danceVideoId))) throw notFound('No attempt for this video');
    return { ok: true };
  });

  admin.delete('/api/admin/dance/learned/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    if (!(await ctx.learned.removeLearned(danceVideoId))) throw notFound('Nothing learned for this video');
    await ctx.settings.recordAudit(actor, 'dance.unlearn', danceVideoId);
    return { ok: true };
  });
}
