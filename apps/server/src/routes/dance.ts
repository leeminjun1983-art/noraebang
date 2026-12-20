import { coverageOf, coveredShare, parseChoreography } from '@gk/dance-coach';
import { parseAliasLines } from '@gk/search';
import { VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { featureDisabled, notFound, parseInput } from '../http/helpers';
import { LEARN_ATTEMPT_REASONS, LINK_OFFSET_MAX, LEARN_ATTEMPT_STATUSES, SONG_LINKS_MAX, type ChoreographyDetail } from '../services/dance';

const VideoId = z.string().regex(VIDEO_ID_PATTERN, 'invalid video id');
const ChoreographyId = z.string().regex(/^cho_[0-9a-f]{16}$/, 'invalid choreography id');

const ChoreographyInputSchema = z.object({
  title: z.string().trim().min(1, 'the title is empty').max(200),
  artist: z.string().trim().max(200).default(''),
  /** Checked by the dance module itself (every problem is reported with its place). */
  document: z.unknown(),
  rightsNote: z.string().max(300).default(''),
  rightsConfirmed: z.unknown().optional(),
  videoIds: z.array(z.string().trim().max(64)).max(50).default([]),
});

/** M12 public API: what the dance coach offers for one video. Never anything taken from the video itself. */
export async function registerDanceRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  app.get('/api/dance', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ videoId: VideoId }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    return reply.header('Cache-Control', 'no-store').send(await ctx.dance.forVideo(query.videoId));
  });

  // Choreography learned from the song's dance video (D-100, D-101): rig poses only. Asked for by
  // the noraebang video (or the dance video itself); `sourceVideoId` says which dance video it is.
  app.get('/api/dance/learned', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ videoId: VideoId }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    const learned = await ctx.dance.learned(query.videoId);
    if (!learned) throw notFound('Nothing learned for this video');
    return reply.header('Cache-Control', 'public, max-age=300').send(learned);
  });

  // D-104: which of the songs on screen have learned choreography (the "dance" mark in lists).
  app.get('/api/dance/learned-songs', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { ids } = parseInput(z.object({ ids: z.string().max(50 * 12).transform((value) => value.split(',').filter(Boolean)).pipe(VideoId.array().min(1).max(50)) }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    const found = await ctx.dance.learnedAmong(ids);
    return reply.header('Cache-Control', 'public, max-age=60').send({ ids: ids.filter((id) => found.has(id)) });
  });

  // D-105: the songs the coach can dance (learned ones), for the list in the dance tab.
  app.get('/api/dance/songs', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    return reply.header('Cache-Control', 'public, max-age=120').send({ songs: await ctx.dance.learnedSongs() });
  });

  // The song's choreography video (D-095). Asked only when the visitor turns the video on. The
  // song is named by the karaoke video's id alone: the server reads its title from the provider.
  app.get('/api/dance/video', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ videoId: VideoId, country: z.string().regex(/^[A-Za-z]{2}$/).optional() }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    if (!features.danceVideo) throw featureDisabled('danceVideo');
    return reply.header('Cache-Control', 'no-store').send(await ctx.danceVideo.forVideo(query.videoId, query.country ?? null));
  });
}

const auditView = (detail: ChoreographyDetail) => ({
  title: detail.title, artist: detail.artist, bpm: detail.bpm, sections: detail.sections, customMoves: detail.customMoves, coverage: detail.coverage, rightsNote: detail.rightsNote, videoIds: detail.videoIds,
});

/**
 * M12 operator API (work order §17 "안무 데이터 관리"). Registered inside the admin scope: every
 * route already requires a signed-in operator, an allowed Origin and the CSRF header.
 */
export function registerAdminDanceRoutes(admin: FastifyInstance, ctx: ServerContext, actor: string): void {
  admin.get('/api/admin/dance', async () => ({ choreographies: await ctx.dance.list(), blocked: await ctx.dance.blocked() }));

  admin.get('/api/admin/dance/choreographies/:id', async (req) => {
    const { id } = parseInput(z.object({ id: ChoreographyId }), req.params);
    const detail = await ctx.dance.detail(id);
    if (!detail) throw notFound('No such choreography');
    return detail;
  });

  admin.post('/api/admin/dance/choreographies', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const body = parseInput(ChoreographyInputSchema, req.body);
    const created = await ctx.dance.create(body);
    await ctx.settings.recordAudit(actor, 'dance.create', created.id, { after: auditView(created) });
    return reply.status(201).send(created);
  });

  admin.put('/api/admin/dance/choreographies/:id', { bodyLimit: 1024 * 1024 }, async (req) => {
    const { id } = parseInput(z.object({ id: ChoreographyId }), req.params);
    const body = parseInput(ChoreographyInputSchema, req.body);
    const before = await ctx.dance.detail(id);
    const updated = await ctx.dance.update(id, body);
    if (!before || !updated) throw notFound('No such choreography');
    await ctx.settings.recordAudit(actor, 'dance.update', id, { before: auditView(before), after: auditView(updated) });
    return updated;
  });

  admin.delete('/api/admin/dance/choreographies/:id', async (req) => {
    const { id } = parseInput(z.object({ id: ChoreographyId }), req.params);
    const before = await ctx.dance.detail(id);
    if (!before || !(await ctx.dance.remove(id))) throw notFound('No such choreography');
    await ctx.settings.recordAudit(actor, 'dance.delete', id, { before: auditView(before) });
    return { ok: true };
  });

  /** Check a document without storing it (the editor shows the problems while the operator types). */
  admin.post('/api/admin/dance/validate', { bodyLimit: 1024 * 1024 }, async (req) => {
    const body = parseInput(z.object({ document: z.unknown() }), req.body);
    const parsed = parseChoreography(body.document);
    if (!parsed.ok) return { ok: false, issues: parsed.issues };
    return { ok: true, coverage: coverageOf(parsed.value), covered: Math.round(coveredShare(parsed.value) * 1000) / 1000, sections: parsed.value.sections.length };
  });

  // Learned from a dance video on the operator's screen (D-100).
  admin.get('/api/admin/dance/learned', async () => ({ learned: await ctx.dance.learnedList() }));
  admin.get('/api/admin/dance/learned-listing', async () => ({ listing: await ctx.dance.learnedListing() }));

  // Keyed by the dance video it was learned from (D-101).
  admin.put('/api/admin/dance/learned/:danceVideoId', { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(
      z.object({ document: z.unknown(), title: z.string().max(300).optional(), songVideoIds: z.array(VideoId).max(SONG_LINKS_MAX).optional(), autoLinked: z.boolean().optional() }),
      req.body,
    );
    const saved = await ctx.dance.saveLearned(danceVideoId, body.document, body.title ?? '');
    // D-110: the noraebang songs the operator confirmed for this dance video.
    const linked = await ctx.dance.linkSongs(danceVideoId, body.songVideoIds ?? [], body.autoLinked === true);
    await ctx.settings.recordAudit(actor, 'dance.learn', danceVideoId, { after: { title: saved.title, seconds: saved.seconds, coverage: saved.coverage, songVideoIds: body.songVideoIds ?? [] } });
    return { ...saved, linked };
  });

  // The links kept between learned dance videos and noraebang videos, and cutting a wrong one.
  admin.get('/api/admin/dance/learned-links', async () => ({ links: await ctx.dance.songLinks() }));
  admin.delete('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    if (!(await ctx.dance.unlinkSong(danceVideoId, songVideoId))) throw notFound('No such link');
    await ctx.settings.recordAudit(actor, 'dance.unlink', danceVideoId, { note: songVideoId });
    return { ok: true };
  });

  admin.put('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    const body = parseInput(z.object({ offsetSec: z.number().min(-LINK_OFFSET_MAX).max(LINK_OFFSET_MAX) }), req.body);
    if (!(await ctx.dance.setLinkOffset(danceVideoId, songVideoId, body.offsetSec))) throw notFound('No such link');
    await ctx.settings.recordAudit(actor, 'dance.offset', danceVideoId, { after: { songVideoId, offsetSec: body.offsetSec } });
    return { ok: true };
  });

  // D-110: which noraebang song a dance video dances, read from its title (one provider call).
  admin.get('/api/admin/dance/song-match', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.query);
    const lookup = await ctx.search.video(danceVideoId, null);
    const title = lookup.video.title;
    const learn = await ctx.settings.get('dance.learn');
    return { danceVideoId, title, known: lookup.known, songs: title ? await ctx.dance.songsForDance(title, 5, parseAliasLines(learn.nameAliases)) : [] };
  });

  // Automatic learning (D-102): what to learn next, looking up dance videos, what was not kept.
  admin.get('/api/admin/dance/learn-queue', async (req) => {
    const query = parseInput(z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
    const learn = await ctx.settings.get('dance.learn');
    return ctx.dance.learnQueue(query.limit, learn.priorityArtists);
  });

  admin.post('/api/admin/dance/learn-queue/lookup', async (req) => {
    const body = parseInput(z.object({ count: z.number().int().min(1).max(10).default(5) }), req.body ?? {});
    const learn = await ctx.settings.get('dance.learn');
    const { notLookedUp } = await ctx.dance.learnQueue(1, learn.priorityArtists);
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

  admin.get('/api/admin/dance/learn-attempts', async () => ({ attempts: await ctx.dance.learnAttempts() }));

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
    await ctx.dance.recordAttempt({ danceVideoId, ...body });
    return { ok: true };
  });

  admin.delete('/api/admin/dance/learn-attempts/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    if (!(await ctx.dance.removeAttempt(danceVideoId))) throw notFound('No attempt for this video');
    return { ok: true };
  });

  admin.delete('/api/admin/dance/learned/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    if (!(await ctx.dance.removeLearned(danceVideoId))) throw notFound('Nothing learned for this video');
    await ctx.settings.recordAudit(actor, 'dance.unlearn', danceVideoId);
    return { ok: true };
  });

  admin.put('/api/admin/dance/blocked/:videoId', async (req) => {
    const { videoId } = parseInput(z.object({ videoId: VideoId }), req.params);
    const body = parseInput(z.object({ note: z.string().trim().max(200).default('') }), req.body ?? {});
    await ctx.dance.block(videoId, body.note);
    await ctx.settings.recordAudit(actor, 'dance.block', videoId, { note: body.note });
    return { ok: true };
  });

  admin.delete('/api/admin/dance/blocked/:videoId', async (req) => {
    const { videoId } = parseInput(z.object({ videoId: VideoId }), req.params);
    if (!(await ctx.dance.unblock(videoId))) throw notFound('That video is not switched off');
    await ctx.settings.recordAudit(actor, 'dance.unblock', videoId);
    return { ok: true };
  });
}
