import { FIND_LOOKS, FIND_REASONS, readScanChecks, readSections } from '@gk/dance-coach';
import { parseAliasLines } from '@gk/search';
import { AppError, VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { notFound, parseInput } from '../http/helpers';
import { asWork } from '../services/api-usage';
import { DanceInboxService, INBOX_PASTE_MAX } from '../services/dance-inbox';
import { NOT_KARAOKE } from '../services/playback';
import { FIND_KINDS, FIND_SOUNDS } from '../services/dance-finds';
import { DANCE_PROBLEMS } from '../services/dance-problems';
import { TAG_MAX } from '../services/dance-songs';
import { SCAN_RESULTS } from '../services/scan-log';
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
  admin.put('/api/admin/dance/learned/:danceVideoId', { bodyLimit: 7 * 1024 * 1024 }, async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(
      z.object({ document: z.unknown(), title: z.string().max(300).optional(), songVideoIds: z.array(VideoId).max(SONG_LINKS_MAX).optional(), autoLinked: z.boolean().optional() }),
      req.body,
    );
    // D-221: a window opened before D-220 sends any scan good enough for visitors.
    const kept = await ctx.learned.keepsEarlier(danceVideoId, body.document);
    if (kept) {
      await ctx.settings.recordAudit(actor, 'dance.learn_kept', danceVideoId, { after: kept.scores });
      return { ...kept.summary, linked: [], upgrade: { status: 'alone', baseVideoId: danceVideoId, compare: null }, votes: kept.summary.votes, kept: true };
    }
    // D-116: the channel, so that one person's videos are counted apart from other people's.
    let channelId = await ctx.learned.knownChannel(danceVideoId);
    if (!channelId) channelId = await ctx.search.video(danceVideoId, null).then((lookup) => lookup.video.channelId ?? '', () => '');
    const saved = await ctx.learned.saveLearned(danceVideoId, body.document, body.title ?? '', channelId);
    // D-110: the noraebang songs the operator confirmed for this dance video.
    const linked = await ctx.learned.linkSongs(danceVideoId, body.songVideoIds ?? [], body.autoLinked === true);
    // D-116: compared with the song's other learned dances; merged when they agree.
    const upgrade = await ctx.learned.upgradeWith(danceVideoId);
    // D-157: with three videos or more, what most of them show.
    const votes = await ctx.learned.vote(danceVideoId);
    await ctx.settings.recordAudit(actor, 'dance.learn', danceVideoId, { after: { title: saved.title, seconds: saved.seconds, coverage: saved.coverage, songVideoIds: body.songVideoIds ?? [], upgrade: upgrade.status, base: upgrade.baseVideoId } });
    return { ...saved, linked, upgrade, votes };
  });

  // D-157: the operator lets the song's other videos put right a dance visitors have.
  admin.post('/api/admin/dance/learned/:danceVideoId/vote', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const votes = await ctx.learned.vote(danceVideoId, true);
    if (!votes) throw notFound('Nothing was learned from this video');
    await ctx.settings.recordAudit(actor, 'dance.learn_vote', danceVideoId, { after: votes });
    return { votes };
  });

  // D-157: what the program found wrong with a dance, what the operator pressed, and what is left.
  const Problem = z.enum(DANCE_PROBLEMS);
  const PairParams = z.object({ danceVideoId: VideoId });
  const songOrNone = z.string().regex(VIDEO_ID_PATTERN).or(z.literal('')).default('');
  admin.get('/api/admin/dance/problems', async () => ctx.danceProblems.board());
  admin.put('/api/admin/dance/problems/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(PairParams, req.params);
    const body = parseInput(z.object({ songVideoId: songOrNone, found: z.array(Problem).max(DANCE_PROBLEMS.length), looked: z.array(Problem).max(DANCE_PROBLEMS.length) }), req.body);
    await ctx.danceProblems.found(body.songVideoId, danceVideoId, body.found, body.looked);
    return ctx.danceProblems.board();
  });
  admin.post('/api/admin/dance/problems/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(PairParams, req.params);
    const body = parseInput(z.object({ songVideoId: songOrNone, problem: Problem, fixed: z.boolean().default(false) }), req.body);
    const tries = await ctx.danceProblems.pressed(body.songVideoId, danceVideoId, body.problem, body.fixed);
    await ctx.settings.recordAudit(actor, 'dance.problem', danceVideoId, { note: body.songVideoId, after: { problem: body.problem, tries } });
    return { tries };
  });

  // The operator finished the dance: what was said of it is behind it.
  admin.delete('/api/admin/dance/problems/:danceVideoId', async (req) => {
    await ctx.danceProblems.settled(parseInput(PairParams, req.params).danceVideoId);
    return { ok: true };
  });

  // D-157: a person says that the dance video is mirrored, or that it is not: what was read from it is turned round.
  admin.put('/api/admin/dance/mirrored/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(PairParams, req.params);
    const { mirrored } = parseInput(z.object({ mirrored: z.boolean() }), req.body);
    const before = await ctx.danceFinds.isMirrored(danceVideoId);
    await ctx.danceFinds.setMirrored(danceVideoId, mirrored);
    if (before !== mirrored) await ctx.learned.turnRound(danceVideoId);
    await ctx.settings.recordAudit(actor, 'dance.mirrored', danceVideoId, { after: { mirrored } });
    return { ok: true };
  });

  // D-158: the finished dance songs, one entry a song, with the operator's groups; songs that came in once more.
  const doneSongs = async () => ctx.danceSongs.list();
  admin.get('/api/admin/dance/songs', doneSongs);
  admin.put('/api/admin/dance/songs/tags', async (req) => {
    const body = parseInput(z.object({ keys: z.array(z.string().min(1).max(500)).min(1).max(500), tag: z.string().trim().min(1).max(TAG_MAX), on: z.boolean() }), req.body);
    await ctx.danceSongs.tag(body.keys, body.tag, body.on);
    await ctx.settings.recordAudit(actor, 'dance.song_tag', body.tag, { after: { songs: body.keys.length, on: body.on } });
    return doneSongs();
  });
  admin.post('/api/admin/dance/songs/again/:songVideoId', async (req) => {
    const { songVideoId } = parseInput(z.object({ songVideoId: VideoId }), req.params);
    const { same } = parseInput(z.object({ same: z.boolean() }), req.body);
    const into = same ? await ctx.danceSongs.merge(songVideoId) : null;
    if (!same) await ctx.danceSongs.apart(songVideoId);
    await ctx.settings.recordAudit(actor, 'dance.song_again', songVideoId, { note: into ?? 'apart' });
    return { into, ...(await doneSongs()) };
  });

  // D-129: whether the dance video is mirrored: what is learned from it is turned back before saving.
  admin.get('/api/admin/dance/mirrored', async (req) => {
    const { videoId } = parseInput(z.object({ videoId: VideoId }), req.query);
    return { mirrored: await ctx.danceInbox.mirrored(videoId) };
  });

  // The links kept between learned dance videos and noraebang videos, and cutting a wrong one.
  admin.get('/api/admin/dance/learned-links', async () => ({ links: await ctx.learned.songLinks() }));
  admin.delete('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    if (!(await ctx.learned.unlinkSong(danceVideoId, songVideoId))) throw notFound('No such link');
    await ctx.settings.recordAudit(actor, 'dance.unlink', danceVideoId, { note: songVideoId });
    return { ok: true };
  });

  // D-113: a noraebang video linked to what was learned, by the operator (its start is checked after).
  admin.post('/api/admin/dance/learned/:danceVideoId/songs', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(z.object({ songVideoId: VideoId }), req.body);
    if ((await ctx.learned.linkSongs(danceVideoId, [body.songVideoId])) === 0) throw notFound('Nothing learned for this video');
    await ctx.settings.recordAudit(actor, 'dance.link', danceVideoId, { note: body.songVideoId });
    return { ok: true };
  });

  admin.put('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    // D-113: `timingConfirmed` — the operator checked where the moves start (only then shown to visitors).
    // D-156: `keepShown` — a start the program is not sure of: a dance visitors have keeps its own.
    const body = parseInput(
      z
        .object({ offsetSec: z.number().min(-LINK_OFFSET_MAX).max(LINK_OFFSET_MAX).optional(), timingConfirmed: z.boolean().optional(), keepShown: z.boolean().optional(), byProgram: z.boolean().optional() })
        .refine((value) => value.offsetSec !== undefined || value.timingConfirmed !== undefined, { message: 'Give offsetSec or timingConfirmed' }),
      req.body,
    );
    if (!(await ctx.learned.setLink(danceVideoId, songVideoId, body))) throw notFound('No such link');
    await ctx.settings.recordAudit(actor, 'dance.offset', danceVideoId, { after: { songVideoId, ...body } });
    return { ok: true };
  });

  // D-181: a scanned dance is finished without a press; the operator looks at it later.
  admin.post('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId/finish', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    const why = (await ctx.settings.get('dance.learn')).autoFinish ? await ctx.learned.finishByItself(danceVideoId, songVideoId) : 'off';
    if (why === null) await ctx.settings.recordAudit(actor, 'dance.finish', danceVideoId, { note: songVideoId, after: { byProgram: true } });
    return { finished: why === null, why };
  });
  // All that wait; the server also does it by itself every few minutes.
  admin.post('/api/admin/dance/finish-scanned', async () => {
    const finished = await ctx.danceRepair.finishScanned();
    for (const one of finished) await ctx.settings.recordAudit(actor, 'dance.finish', one.danceVideoId, { note: one.songVideoId, after: { byProgram: true } });
    return { finished: finished.length };
  });
  // What the operator says of it: right; to be scanned again; or not this dance video (`poor`: the scans' answer, no better).
  admin.post('/api/admin/dance/learned/:danceVideoId/songs/:songVideoId/review', async (req) => {
    const { danceVideoId, songVideoId } = parseInput(z.object({ danceVideoId: VideoId, songVideoId: VideoId }), req.params);
    const { answer } = parseInput(z.object({ answer: z.enum(['ok', 'scan', 'poor', 'video']) }), req.body);
    if (!(await ctx.learned.review(danceVideoId, songVideoId, answer === 'video' ? 'scan' : answer))) throw notFound('No such link');
    if (answer === 'ok') {
      await ctx.danceFinds.confirm(songVideoId, danceVideoId);
      await ctx.danceProblems.settled(danceVideoId);
    }
    // Known only from its scan: off every list for good (D-122).
    if (answer === 'video' && !(await ctx.danceFinds.change(songVideoId, danceVideoId, { verdict: 'drop', reasons: ['other'] }))) {
      await ctx.learned.removeLearned(danceVideoId);
      await ctx.danceInbox.exclude(danceVideoId);
      await ctx.learnQueue.recordAttempt({ danceVideoId, songVideoId, title: '', status: 'skipped', reason: 'excluded', coverage: 0 });
    }
    // Next on the work list, with the videos that are there.
    const listed = answer === 'scan' || answer === 'video' ? (await ctx.songWork.takeUp(songVideoId)) !== null : false;
    await ctx.settings.recordAudit(actor, 'dance.review', danceVideoId, { note: songVideoId, after: { answer } });
    return { ok: true, listed };
  });

  // D-110: which noraebang song a dance video dances, read from its title (one provider call).
  admin.get('/api/admin/dance/song-match', async (req) => {
    // D-122: `q` — words the operator typed ("비슷한 곡 더 찾기") instead of the video's title; `limit` up to 20.
    const { danceVideoId, q, limit } = parseInput(z.object({ danceVideoId: VideoId, q: z.string().trim().max(200).optional(), limit: z.coerce.number().int().min(1).max(20).default(5) }), req.query);
    const learn = await ctx.settings.get('dance.learn');
    const aliases = parseAliasLines(learn.nameAliases);
    // D-130: when the reviewed channels' lists name no song, the song search is asked (one search).
    const songsFor = async (text: string) => {
      const listed = await ctx.learned.songsForDance(text, limit, aliases);
      return listed.length > 0 ? listed : ctx.danceInbox.searchSongs(text, aliases, limit);
    };
    if (q) return { danceVideoId, title: q, known: true, songs: await songsFor(q) };
    const lookup = await ctx.search.video(danceVideoId, null);
    const title = lookup.video.title;
    return { danceVideoId, title, known: lookup.known, songs: title ? await songsFor(title) : [] };
  });

  // Automatic learning (D-102): what to learn next, looking up dance videos, what was not kept.
  admin.get('/api/admin/dance/learn-queue', async (req) => {
    const ids = (value: string | undefined) => (value ? value.split(',').filter(Boolean) : []);
    const query = parseInput(
      z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), videos: z.string().max(1300).optional(), channels: z.string().max(700).optional() }),
      req.query,
    );
    const learn = await ctx.settings.get('dance.learn');
    // D-118: what the operator just put in (videos, channels) is learned on its own, first.
    const focus = query.videos !== undefined || query.channels !== undefined ? { videos: ids(query.videos), channels: ids(query.channels) } : undefined;
    // D-128: off (the default), the queue holds only pasted videos and registered channels' videos.
    return ctx.learnQueue.learnQueue(query.limit, learn.priorityArtists, focus, learn.searchSungSongs);
  });

  // D-113 — video first: pasted dance video links and registered channels of one person dancing.
  const quotaRefusal = (reason: 'budget' | 'not_configured' | 'paused') =>
    new AppError(reason === 'budget' ? 'DANCE_QUOTA_EXCEEDED' : 'DANCE_PROVIDER_UNAVAILABLE', reason === 'budget' ? "Today's API budget is used up" : 'The search provider is not available', {
      status: 503,
      module: 'M12',
      retryable: true,
      details: { reason },
    });

  // D-138: 안무영상검수 — the dance videos of each karaoke song, their start and what visitors get.
  const SongParams = z.object({ songVideoId: VideoId });
  const findList = async () => ({ songs: await ctx.danceFinds.list() });

  admin.get('/api/admin/dance/finds', findList);

  // The karaoke songs matching what the operator typed: the reviewed channels' lists, then one song search.
  admin.get('/api/admin/dance/finds/songs', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { q } = parseInput(z.object({ q: z.string().trim().min(1).max(200) }), req.query);
    const aliases = parseAliasLines((await ctx.settings.get('dance.learn')).nameAliases);
    const listed = await ctx.search.playableSongs(await ctx.learned.songsForDance(q, 8, aliases));
    return { songs: listed.length > 0 ? listed : await ctx.danceInbox.searchSongs(q, aliases, 8) };
  });

  // One step of the automatic matching: the dance videos already paired with a song, then the next song.
  admin.post('/api/admin/dance/finds/auto', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async () => {
    const step = await ctx.danceFinds.autoStep((await ctx.settings.get('dance.learn')).priorityArtists);
    if (step.added > 0) await ctx.settings.recordAudit(actor, 'dance.find_auto', step.songVideoId, { after: step });
    return { step, ...(await findList()) };
  });

  // D-144: one song after another: what the operator put in, and the step the server can do.
  const WorkParams = z.object({ id: z.coerce.number().int().positive() });
  // D-222: the window that asks, by its own word ('': one of before that rule), and what the others are at.
  const windowOf = (req: FastifyRequest) => String(req.headers['x-gk-window'] ?? '').slice(0, 40);
  const board = async (req: FastifyRequest) => ({ work: { ...(await ctx.songWork.board()), elsewhere: ctx.songWork.claims.elsewhere(windowOf(req)) } });
  admin.get('/api/admin/dance/work', async (req) => board(req));
  // D-222: the window takes this song; false: another one is at it. '': it is at none now.
  admin.post('/api/admin/dance/work/claim', async (req) => {
    const { songVideoId } = parseInput(z.object({ songVideoId: z.union([VideoId, z.literal('')]) }), req.body);
    return { mine: ctx.songWork.claims.take(windowOf(req), songVideoId) };
  });
  admin.post('/api/admin/dance/work', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { text, song } = parseInput(z.object({ text: z.string().trim().min(1).max(20_000), song: z.literal(true).optional() }), req.body);
    const before = new Set((await ctx.songWork.board()).items.map((item) => item.songVideoId));
    // `song`: the video is the karaoke video of a listed song, whatever its title says.
    const intake = await (song ? ctx.songWork.addSong(text) : ctx.songWork.add(text));
    if (typeof intake === 'string') throw quotaRefusal(intake);
    await ctx.settings.recordAudit(actor, 'dance.work_add', '', { after: intake });
    const now = await board(req);
    // D-158: songs put in that have their dance already.
    const finished = await ctx.danceSongs.againOf(now.work.items.filter((item) => item.id > 0 && !before.has(item.songVideoId)).map((item) => item.songVideoId));
    return { intake: { ...intake, finished }, ...now };
  });
  // D-168: the run through all stuck songs takes up one of the list.
  admin.post('/api/admin/dance/work/listed', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const id = await ctx.songWork.takeUp(parseInput(z.object({ songVideoId: VideoId }), req.body).songVideoId, windowOf(req));
    if (id === null) throw notFound('This song is not on the list');
    return { id, ...(await board(req)) };
  });
  // D-217: nothing is left to do for the songs of the list: one of a registered channel.
  admin.post('/api/admin/dance/work/channel', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async () => ({ id: await ctx.songWork.takeFromChannel() }));
  admin.post('/api/admin/dance/work/step', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { id } = parseInput(z.object({ id: z.number().int().positive().optional() }), req.body);
    const step = await ctx.songWork.step(id, windowOf(req));
    return { step, ...(await board(req)), ...(await findList()) };
  });
  admin.post('/api/admin/dance/work/:id/finish', async (req) => {
    const { noMoves } = parseInput(z.object({ noMoves: z.boolean().optional() }), req.body ?? {});
    const item = await ctx.songWork.finish(parseInput(WorkParams, req.params).id, noMoves);
    if (!item) throw notFound('This song is not on the work list');
    return { item, ...(await board(req)) };
  });
  admin.put('/api/admin/dance/work/:id', async (req) => {
    const { id } = parseInput(WorkParams, req.params);
    const { name, status } = parseInput(z.object({ name: z.string().trim().min(1).max(500).optional(), status: z.enum(['waiting', 'held']).optional() }), req.body);
    const done = name ? await ctx.songWork.name(id, name) : status ? await ctx.songWork.change(id, status) : false;
    if (!done) throw notFound('This song is not on the work list');
    return board(req);
  });
  admin.delete('/api/admin/dance/work/:id', async (req) => {
    if (!(await ctx.songWork.remove(parseInput(WorkParams, req.params).id))) throw notFound('This song is not on the work list');
    return board(req);
  });

  admin.put('/api/admin/dance/finds/songs/:songVideoId', async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    await ctx.danceFinds.addSong(songVideoId);
    await ctx.settings.recordAudit(actor, 'dance.find_song_add', songVideoId);
    return findList();
  });

  admin.delete('/api/admin/dance/finds/songs/:songVideoId', async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    if (!(await ctx.danceFinds.removeSong(songVideoId))) throw notFound('This song is not on the list');
    await ctx.settings.recordAudit(actor, 'dance.find_song_remove', songVideoId);
    return findList();
  });

  // D-143: the operator's player was refused this karaoke video: known from now on, everywhere.
  admin.post('/api/admin/dance/finds/songs/:songVideoId/refused', async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { code } = parseInput(z.object({ code: z.enum(['PLAYER_EMBED_BLOCKED', 'PLAYER_VIDEO_NOT_FOUND', 'PLAYER_INVALID_VIDEO']) }), req.body);
    await ctx.playback.report({ videoId: songVideoId, channelId: '', country: 'KR', outcome: 'blocked', code, reporter: 'operator', trusted: true });
    return findList();
  });

  // Another karaoke video of the song in place of one that does not play: the link given, or one looked for.
  admin.post('/api/admin/dance/finds/songs/:songVideoId/swap', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { link, sure } = parseInput(z.object({ link: z.string().max(500).optional(), /** D-231: it is a karaoke video, the operator says. */ sure: z.boolean().default(false) }), req.body);
    const chosen = link ? DanceInboxService.videoIds(link)[0] : undefined;
    if (link && !chosen) throw new AppError('VALIDATION_ERROR', 'No video link was found', { status: 400, module: 'M12' });
    // D-231: a link nothing vouches for is asked about, not taken in silence.
    if (chosen && sure) await ctx.karaokeGate.approve(chosen);
    else if (chosen && !(await ctx.danceRepair.vouched(chosen))) return { swapped: null, unsure: true, ...(await findList()) };
    const swapped = await ctx.danceFinds.swap(songVideoId, chosen);
    if (swapped === 'busy') throw quotaRefusal('budget');
    if (swapped) await ctx.settings.recordAudit(actor, 'dance.find_song_swap', songVideoId, { note: swapped });
    return { swapped, ...(await findList()) };
  });

  // D-225: the operator passed over the videos of a song: others of the same song are looked for at once.
  admin.post('/api/admin/dance/finds/songs/:songVideoId/more', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { kind } = parseInput(z.object({ kind: z.enum(FIND_KINDS).default('dance') }), req.body ?? {});
    const state = await asWork('operator', () => ctx.danceRepair.more(songVideoId, kind));
    await ctx.settings.recordAudit(actor, 'dance.find_more', songVideoId, { after: { kind, state } });
    return { state, ...(await findList()) };
  });

  // D-225: seen while it was timed: no karaoke video. It is not offered any more, and another one takes its place.
  admin.post('/api/admin/dance/finds/songs/:songVideoId/not-karaoke', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    await ctx.playback.report({ videoId: songVideoId, channelId: '', country: 'KR', outcome: 'blocked', code: NOT_KARAOKE, reporter: 'operator', trusted: true });
    await ctx.karaokeGate.withdraw(songVideoId);
    const answer = await asWork('operator', () => ctx.danceRepair.notKaraoke(songVideoId));
    await ctx.settings.recordAudit(actor, 'dance.find_song_swap', songVideoId, { note: answer.swapped ?? '', after: { notKaraoke: true, ...answer } });
    return { ...answer, ...(await findList()) };
  });

  const vouch = async (videoId: string): Promise<void> => {
    // Said to be none before: the last word stands.
    if (ctx.playback.isNotKaraoke(videoId)) await ctx.playback.clear(videoId);
    await ctx.karaokeGate.approve(videoId);
    await ctx.settings.recordAudit(actor, 'dance.karaoke_ok', videoId, {});
  };
  // D-231: nothing vouched for the song's karaoke video; the operator does.
  admin.post('/api/admin/dance/finds/songs/:songVideoId/karaoke-ok', async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    await vouch(songVideoId);
    return findList();
  });
  admin.post('/api/admin/dance/stuck/:songVideoId/keep', async (req) => {
    await vouch(parseInput(SongParams, req.params).songVideoId);
    return ctx.danceRepair.stuck();
  });

  // D-201: it begins with it now: only then can the clock say that nothing came of it.
  const LaptopDuty = z.object({ songVideoId: VideoId, step: z.enum(['look', 'time', 'scan', 'watch', 'time_mv', 'hear', 'renew']), videoId: VideoId });
  admin.post('/api/admin/dance/duties/begun', async (req) => {
    const { songVideoId, step, videoId } = parseInput(LaptopDuty, req.body);
    return { begun: await ctx.danceDuties.begun(songVideoId, step, videoId) };
  });
  // D-200: the program on the operator's screen did what it could; whether the song goes on without that video now.
  admin.post('/api/admin/dance/duties/tried', async (req) => {
    const { songVideoId, step, videoId } = parseInput(LaptopDuty, req.body);
    return { aside: await ctx.danceDuties.tried(songVideoId, step, videoId) };
  });

  // D-183: the songs the server found nothing for: the operator gives a link, or takes the song off for good.
  admin.get('/api/admin/dance/stuck', async () => ctx.danceRepair.stuck());
  admin.post('/api/admin/dance/stuck/:songVideoId/link', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { text, sure } = parseInput(z.object({ text: z.string().max(2000), sure: z.boolean().default(false) }), req.body);
    const ids = DanceInboxService.videoIds(text);
    if (ids.length === 0) throw new AppError('VALIDATION_ERROR', 'No video link was found', { status: 400, module: 'M12' });
    const given = await ctx.danceRepair.give(songVideoId, ids.slice(0, INBOX_PASTE_MAX), sure);
    if (given.result === 'busy') throw quotaRefusal('budget');
    // Next on the work list, with what was given.
    if (given.result === 'taken') await ctx.songWork.takeUp(given.songVideoId);
    // D-225: whoever danced this one alone has more of them.
    const channels = given.result === 'taken' ? await ctx.songWork.channelsOf(ids.slice(0, INBOX_PASTE_MAX)) : [];
    await ctx.settings.recordAudit(actor, 'dance.stuck_link', songVideoId, { after: { ...given, ids } });
    return { result: given.result, songVideoId: given.songVideoId, channels, ...(await ctx.danceRepair.stuck()) };
  });
  // `on: false`: not a dance song; `on: true`: put back after all.
  admin.put('/api/admin/dance/stuck/:songVideoId/listed', async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { on } = parseInput(z.object({ on: z.boolean() }), req.body);
    if (on) {
      await ctx.danceFinds.addSong(songVideoId);
      await ctx.songWork.takeUp(songVideoId);
    } else {
      if (!(await ctx.danceFinds.removeSong(songVideoId))) throw notFound('This song is not on the list');
      await ctx.songWork.removeSong(songVideoId);
    }
    await ctx.settings.recordAudit(actor, on ? 'dance.find_song_add' : 'dance.find_song_remove', songVideoId, { note: 'not a dance song' });
    return ctx.danceRepair.stuck();
  });

  // D-157: the ordinary backing track in place of another version; other songs with the same trouble are put right at once.
  admin.post('/api/admin/dance/finds/songs/:songVideoId/standard', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const answer = await ctx.danceFinds.wantStandard(songVideoId);
    if (answer === 'busy') throw quotaRefusal('budget');
    if (answer.swapped) await ctx.settings.recordAudit(actor, 'dance.find_song_swap', songVideoId, { note: answer.swapped });
    return { ...answer, others: await ctx.danceFinds.standardFirst(), ...(await findList()) };
  });

  admin.post('/api/admin/dance/finds/songs/:songVideoId/search', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { busy, ...intake } = await ctx.danceFinds.find(songVideoId, true);
    if (busy && intake.added === 0) throw quotaRefusal('budget');
    return { intake, ...(await findList()) };
  });

  admin.post('/api/admin/dance/finds/songs/:songVideoId/videos', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { songVideoId } = parseInput(SongParams, req.params);
    const { text, kind } = parseInput(z.object({ text: z.string().max(20_000), kind: z.enum(FIND_KINDS).default('dance') }), req.body);
    const ids = DanceInboxService.videoIds(text);
    if (ids.length === 0) throw new AppError('VALIDATION_ERROR', 'No video link was found', { status: 400, module: 'M12' });
    if (ids.length > INBOX_PASTE_MAX) throw new AppError('VALIDATION_ERROR', `At most ${INBOX_PASTE_MAX} links at once`, { status: 400, module: 'M12', details: { max: INBOX_PASTE_MAX } });
    const intake = await ctx.danceFinds.paste(songVideoId, ids, kind);
    if (typeof intake === 'string') throw quotaRefusal(intake);
    return { intake, ...(await findList()) };
  });

  admin.put('/api/admin/dance/finds/songs/:songVideoId/videos/:danceVideoId', async (req) => {
    const { songVideoId, danceVideoId } = parseInput(z.object({ songVideoId: VideoId, danceVideoId: VideoId }), req.params);
    const body = parseInput(
      z.object({
        offsetSec: z.number().min(-LINK_OFFSET_MAX).max(LINK_OFFSET_MAX).optional(),
        sections: z.unknown().optional(),
        sound: z.enum(FIND_SOUNDS).optional(),
        heardWhole: z.boolean().optional(),
        verdict: z.enum(['', 'use', 'drop']).optional(),
        byProgram: z.boolean().optional(),
        reasons: z.array(z.enum(FIND_REASONS)).max(FIND_REASONS.length).optional(),
        note: z.string().max(200).optional(),
        solo: z.boolean().nullable().optional(),
        /** D-231: with solo, sent on by a person, whatever the look says. */
        said: z.boolean().optional(),
        look: z.enum(FIND_LOOKS).optional(),
        checks: z.unknown().optional(),
      }),
      req.body,
    );
    const { checks, sections, ...change } = body;
    if (!(await ctx.danceFinds.change(songVideoId, danceVideoId, { ...change, ...(sections === undefined ? {} : { sections: readSections(sections) }), checks: readScanChecks(checks) ?? null }))) throw notFound('This video is not on the list');
    if (change.verdict !== undefined) await ctx.settings.recordAudit(actor, 'dance.find_verdict', danceVideoId, { note: songVideoId, after: change });
    return { ok: true };
  });

  admin.get('/api/admin/dance/inbox', async () => ({ items: await ctx.danceInbox.list(), channels: await ctx.danceInbox.channels() }));

  admin.post('/api/admin/dance/inbox', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const body = parseInput(z.object({ text: z.string().max(20_000) }), req.body);
    const ids = DanceInboxService.videoIds(body.text);
    if (ids.length === 0) throw new AppError('VALIDATION_ERROR', 'No video link was found', { status: 400, module: 'M12' });
    if (ids.length > INBOX_PASTE_MAX) throw new AppError('VALIDATION_ERROR', `At most ${INBOX_PASTE_MAX} links at once`, { status: 400, module: 'M12', details: { max: INBOX_PASTE_MAX } });
    const intake = await ctx.danceInbox.addVideos(ids);
    if (typeof intake === 'string') throw quotaRefusal(intake);
    await ctx.settings.recordAudit(actor, 'dance.inbox_add', '', { after: intake });
    // D-118: the videos pasted, in order: they are learned at once.
    return { intake, videoIds: [...new Set(ids)] };
  });

  admin.put('/api/admin/dance/inbox/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(z.union([z.object({ songVideoId: VideoId }), z.object({ skip: z.literal(true) })]), req.body);
    const done = 'songVideoId' in body ? await ctx.danceInbox.setSong(danceVideoId, body.songVideoId) : await ctx.danceInbox.skip(danceVideoId);
    if (!done) throw notFound('This video is not in the inbox');
    return { ok: true };
  });

  // D-122: "목록에서 빼기" — the video is off every list for good: what was learned from it is
  // removed, and pasting it again or reading its channel does not bring it back.
  admin.post('/api/admin/dance/exclude/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    const body = parseInput(z.object({ songVideoId: z.string().regex(VIDEO_ID_PATTERN).or(z.literal('')).default(''), title: z.string().max(300).default('') }), req.body ?? {});
    const removed = await ctx.learned.removeLearned(danceVideoId);
    await ctx.danceInbox.exclude(danceVideoId);
    await ctx.learnQueue.recordAttempt({ danceVideoId, songVideoId: body.songVideoId, title: body.title, status: 'skipped', reason: 'excluded', coverage: 0 });
    await ctx.settings.recordAudit(actor, 'dance.exclude', danceVideoId);
    return { ok: true, removedLearned: removed };
  });

  admin.delete('/api/admin/dance/inbox/:danceVideoId', async (req) => {
    const { danceVideoId } = parseInput(z.object({ danceVideoId: VideoId }), req.params);
    if (!(await ctx.danceInbox.remove(danceVideoId))) throw notFound('This video is not in the inbox');
    return { ok: true };
  });

  admin.post('/api/admin/dance/inbox/rematch', async () => ({ matched: await ctx.danceInbox.rematch() }));

  admin.post('/api/admin/dance/channels', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = parseInput(z.object({ channel: z.string().trim().min(3).max(500) }), req.body);
    const channelId = await ctx.danceInbox.resolveChannel(body.channel);
    if (channelId === 'budget' || channelId === 'not_configured' || channelId === 'paused') throw quotaRefusal(channelId);
    if (!channelId) throw notFound('No channel was found for this link');
    const added = await ctx.danceInbox.addChannel(channelId);
    if (added === 'not_found') throw notFound('This channel does not exist or has no videos');
    if (typeof added === 'string') throw quotaRefusal(added);
    await ctx.settings.recordAudit(actor, 'dance.channel_add', channelId, { note: added.channel.title.slice(0, 200), after: added.intake });
    return added;
  });

  admin.delete('/api/admin/dance/channels/:channelId', async (req) => {
    const { channelId } = parseInput(z.object({ channelId: z.string().regex(/^UC[A-Za-z0-9_-]{6,30}$/) }), req.params);
    if (!(await ctx.danceInbox.removeChannel(channelId))) throw notFound('This channel is not registered');
    await ctx.settings.recordAudit(actor, 'dance.channel_remove', channelId);
    return { ok: true };
  });

  admin.post('/api/admin/dance/learn-queue/lookup', async (req) => {
    const body = parseInput(z.object({ count: z.number().int().min(1).max(10).default(5) }), req.body ?? {});
    const learn = await ctx.settings.get('dance.learn');
    const { notLookedUp } = await ctx.learnQueue.learnQueue(1, learn.priorityArtists, undefined, learn.searchSungSongs);
    let looked = 0;
    let found = 0;
    let busy = false;
    for (const videoId of notLookedUp.slice(0, body.count)) {
      // D-117: one person dancing the song is the only search (100 units a song), within the
      // operator's number of songs a day.
      if (!(await ctx.danceVideo.admitAutoSong(learn.autoFindSongsPerDay))) {
        busy = true;
        break;
      }
      const solo = await ctx.danceVideo.findSolo(videoId).catch(() => 'unavailable' as const);
      if (solo === 'busy') {
        busy = true;
        break;
      }
      looked += 1;
      if (solo === 'added') found += 1;
    }
    return { looked, found, busy, left: Math.max(0, notLookedUp.length - looked) };
  });

  // D-114: every dance video of a song for the operator to scan one after another: the practice
  // videos visitors see, then one person dancing it (one search each, within the daily limits).
  admin.get('/api/admin/dance/song-videos', async (req) => {
    const { videoId } = parseInput(z.object({ videoId: VideoId }), req.query);
    const answer = await ctx.danceVideo.forVideo(videoId, null).catch(() => ({ candidates: [], reason: 'unavailable' as const }));
    const solo = answer.reason === 'busy' ? 'busy' : await ctx.danceVideo.addSolo(videoId).catch(() => 'unavailable' as const);
    return { candidates: await ctx.danceVideo.allFor(videoId), busy: answer.reason === 'busy' || solo === 'busy' };
  });

  // D-189: every scan from its start, so that a stopped one is seen too.
  const ScanScore = z.number().int().min(0).max(100).nullable();
  admin.get('/api/admin/dance/scans', async () => ({ scans: await ctx.scanLog.list() }));
  admin.post('/api/admin/dance/scans', async (req) => {
    const { songVideoId, danceVideoId, title } = parseInput(z.object({ songVideoId: VideoId.or(z.literal('')), danceVideoId: VideoId, title: z.string().max(300).default('') }), req.body);
    return { id: await ctx.scanLog.start(songVideoId, danceVideoId, title) };
  });
  admin.put('/api/admin/dance/scans/:id', async (req) => {
    const { id } = parseInput(z.object({ id: z.coerce.number().int().positive() }), req.params);
    const change = parseInput(
      z.object({ result: z.enum(SCAN_RESULTS).optional(), score: ScanScore.optional(), reason: z.string().max(40).optional(), pass: z.number().int().min(1).max(9).optional(), seconds: z.number().int().min(0).max(3600).optional(), scores: z.array(ScanScore).max(9).optional() }),
      req.body,
    );
    if (!(await ctx.scanLog.change(id, change))) throw notFound('No such scan');
    return { ok: true };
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
        // D-135: read by readScanChecks (what is not well formed is dropped).
        checks: z.unknown().optional(),
      }),
      req.body,
    );
    const { checks, ...rest } = body;
    await ctx.learnQueue.recordAttempt({ danceVideoId, ...rest, checks: readScanChecks(checks) ?? null });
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
