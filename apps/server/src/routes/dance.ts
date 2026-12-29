import { coverageOf, coveredShare, parseChoreography } from '@gk/dance-coach';
import { VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { featureDisabled, notFound, parseInput } from '../http/helpers';
import type { ChoreographyDetail } from '../services/dance';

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
    const learned = await ctx.learned.learned(query.videoId);
    if (!learned) throw notFound('Nothing learned for this video');
    return reply.header('Cache-Control', 'public, max-age=300').send(learned);
  });

  // D-104: which of the songs on screen have learned choreography (the "dance" mark in lists).
  app.get('/api/dance/learned-songs', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { ids } = parseInput(z.object({ ids: z.string().max(50 * 12).transform((value) => value.split(',').filter(Boolean)).pipe(VideoId.array().min(1).max(50)) }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    const found = await ctx.learned.learnedAmong(ids);
    return reply.header('Cache-Control', 'public, max-age=60').send({ ids: ids.filter((id) => found.has(id)) });
  });

  // D-105: the songs the coach can dance (learned ones), for the list in the dance tab.
  // D-128 — a read-only check of the automatic learning (counts only: no titles, ids or people),
  // so that what the operator's queue holds can be checked on the live site without signing in.
  // Read at most every 20 seconds, whoever asks: the queue is built from several tables.
  // A changed setting is read at once.
  let statusCache: { at: number; key: string; value: Promise<unknown> } | null = null;
  app.get('/api/dance/learn-status', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const key = JSON.stringify(await ctx.settings.get('dance.learn'));
    if (!statusCache || statusCache.key !== key || ctx.now() - statusCache.at > 20_000) {
      const value = learnStatus();
      statusCache = { at: ctx.now(), key, value };
      value.catch(() => (statusCache = null));
    }
    return reply.header('Cache-Control', 'no-store').send(await statusCache.value);
  });
  const learnStatus = async () => {
    const learn = await ctx.settings.get('dance.learn');
    const queue = await ctx.learnQueue.learnQueue(50, learn.priorityArtists, undefined, learn.searchSungSongs);
    const tally = async (sql: string) =>
      Object.fromEntries((await ctx.db.query<{ key: string; n: string | number }>(sql)).map((row) => [row.key || '-', Number(row.n)]));
    return {
      searchSungSongs: learn.searchSungSongs,
      queue: {
        total: queue.items.length,
        pastedOrChannel: queue.items.filter((item) => item.inbox === true).length,
        songSearch: queue.items.filter((item) => item.inbox !== true).length,
        prioritySinger: queue.items.filter((item) => item.priority).length,
        notLookedUp: queue.notLookedUp.length,
      },
      inbox: await tally("SELECT status AS key, COUNT(*) AS n FROM dance_inbox GROUP BY status"),
      inboxSkipped: await tally("SELECT reason AS key, COUNT(*) AS n FROM dance_inbox WHERE status = 'skipped' GROUP BY reason"),
      // D-130: of the videos the song search was asked for, how many found their song (ready) and how many still wait (no_song).
      inboxSongSearched: await tally("SELECT status AS key, COUNT(*) AS n FROM dance_inbox WHERE song_searched_at IS NOT NULL GROUP BY status"),
      // D-131: why the search did not settle the song of those still waiting.
      inboxSongMiss: await tally("SELECT song_miss AS key, COUNT(*) AS n FROM dance_inbox WHERE status = 'no_song' AND song_searched_at IS NOT NULL GROUP BY song_miss"),
      // D-133: the noraebang songs the search could not tell apart (public song names only, no dance video).
      inboxSongMissSongs: (await ctx.db.query<{ detail: string }>("SELECT song_miss_detail AS detail FROM dance_inbox WHERE status = 'no_song' AND song_miss_detail <> '' ORDER BY song_searched_at DESC LIMIT 20")).map((row) => row.detail),
      // D-133: the second look at each match found from a title (sure / check), and the pairs
      // (dance video title → noraebang video title, public YouTube titles) to look at.
      inboxSongCheck: await tally("SELECT song_check AS key, COUNT(*) AS n FROM dance_inbox WHERE status = 'ready' AND song_label <> '' GROUP BY song_check"),
      inboxMatched: (await ctx.db.query<{ dance: string; song: string; check: string }>("SELECT title AS dance, song_label AS song, song_check AS check FROM dance_inbox WHERE status = 'ready' AND song_label <> '' AND title <> '' ORDER BY song_check, dance_video_id LIMIT 60")).map((row) => ({ dance: row.dance, song: row.song, check: row.check })),
      // D-143: songs on the dance list, and how many of them have no karaoke video that plays here.
      findSongs: await ctx.danceFinds.list().then((songs) => ({ total: songs.length, unplayable: songs.filter((song) => !song.playable).length })),
      attempts: await tally("SELECT reason AS key, COUNT(*) AS n FROM learn_attempts GROUP BY reason"),
      channels: Number((await ctx.db.query<{ n: string | number }>('SELECT COUNT(*) AS n FROM dance_channels'))[0]?.n ?? 0),
      // D-130: noraebang videos with a known song in the reviewed channels' lists (where songs are matched first).
      catalogue: Number((await ctx.db.query<{ n: string | number }>("SELECT COUNT(*) AS n FROM review_videos WHERE gone_at IS NULL AND song_key <> ''"))[0]?.n ?? 0),
    };
  };

  app.get('/api/dance/songs', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    return reply.header('Cache-Control', 'public, max-age=120').send({ songs: await ctx.learned.learnedSongs() });
  });

  // The song's choreography video (D-095). Asked only when the visitor turns the video on. The
  // song is named by the karaoke video's id alone: the server reads its title from the provider.
  app.get('/api/dance/video', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(z.object({ videoId: VideoId, country: z.string().regex(/^[A-Za-z]{2}$/).optional() }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.danceCoach) throw featureDisabled('danceCoach');
    if (!features.danceVideo) throw featureDisabled('danceVideo');
    // D-138: what the operator matched to the song comes instead of a search.
    const matched = await ctx.danceFinds.matched(query.videoId, query.country ?? null);
    if (matched.some((item) => item.kind !== 'mv')) return reply.header('Cache-Control', 'no-store').send({ candidates: matched, reason: null });
    // D-139: with only a music video matched, the dances are those the search finds.
    const found = await ctx.danceVideo.forVideo(query.videoId, query.country ?? null).catch((error: unknown) => {
      if (matched.length === 0) throw error;
      return { candidates: [], reason: null };
    });
    // D-231: what was left out or refused before does not come back by its title.
    const out = await ctx.danceFinds.leftOut(query.videoId, found.candidates.map((item) => item.videoId));
    found.candidates = found.candidates.filter((item) => !out.has(item.videoId));
    if (found.candidates.length === 0 && out.size > 0) found.reason = 'no_match';
    return reply.header('Cache-Control', 'no-store').send(matched.length > 0 ? { candidates: [...found.candidates, ...matched], reason: null } : found);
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
