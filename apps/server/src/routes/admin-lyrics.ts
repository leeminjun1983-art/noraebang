import { readLine } from '@gk/lyrics';
import { TARGET_SCRIPTS } from '@gk/pronunciation';
import { VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { notFound, parseInput } from '../http/helpers';
import { WORD_LANGUAGES } from '../services/pronunciation';
import { LYRICS_ID_PATTERN } from './lyrics';

const LyricsId = z.string().regex(LYRICS_ID_PATTERN, 'invalid lyrics id');
const OperatorLyricsId = z.string().regex(/^lyr_[0-9a-f]{16}$/, 'invalid lyrics id');
const Target = z.enum(TARGET_SCRIPTS);

/** What the operator types to register lyrics. The right to show them is checked by the service. */
const LyricsInputSchema = z.object({
  title: z.string().trim().min(1, 'the title is empty').max(200),
  artist: z.string().trim().max(200).default(''),
  language: z.string().trim().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, 'expected a language code such as "ko" or "zh-Hant"'),
  lrc: z.string().min(1, 'the lyrics are empty').max(400_000),
  rights: z.string().max(40).default(''),
  attribution: z.string().max(300).default(''),
  rightsConfirmed: z.unknown().optional(),
  videoIds: z.array(z.string().trim().max(64)).max(50).default([]),
});

const OverrideSchema = z.discriminatedUnion('scope', [
  z.object({
    scope: z.literal('word'), language: z.enum(WORD_LANGUAGES), target: Target,
    source: z.string().min(1).max(400), replacement: z.string().min(1).max(400), note: z.string().max(200).default(''),
  }),
  z.object({
    scope: z.literal('line'), lyricsId: LyricsId, target: Target,
    source: z.string().min(1).max(400), replacement: z.string().min(1).max(400), note: z.string().max(200).default(''),
  }),
]);

/**
 * M05 / M06 operator API. Registered inside the admin scope: every route here already requires
 * a signed-in operator, an allowed Origin and the CSRF header. Every change is written to the change history.
 */
export function registerAdminLyricsRoutes(admin: FastifyInstance, ctx: ServerContext, actor: string): void {
  // ---- M05 lyrics ------------------------------------------------------------------------
  admin.get('/api/admin/lyrics', async () => ({ status: await ctx.lyrics.adminStatus(), lyrics: await ctx.lyrics.list() }));

  admin.get('/api/admin/lyrics/:id', async (req) => {
    const { id } = parseInput(z.object({ id: LyricsId }), req.params);
    const detail = await ctx.lyrics.detail(id);
    if (!detail) throw notFound('No such lyrics');
    return detail;
  });

  admin.post('/api/admin/lyrics', { bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const body = parseInput(LyricsInputSchema, req.body);
    const created = await ctx.lyrics.create(body);
    await ctx.settings.recordAudit(actor, 'lyrics.create', created.id, {
      after: { title: created.title, artist: created.artist, language: created.language, rights: created.rights, attribution: created.attribution, lines: created.lineCount, videoIds: created.videoIds },
    });
    return reply.status(201).send(created);
  });

  admin.put('/api/admin/lyrics/:id', { bodyLimit: 1024 * 1024 }, async (req) => {
    const { id } = parseInput(z.object({ id: OperatorLyricsId }), req.params);
    const body = parseInput(LyricsInputSchema, req.body);
    const before = await ctx.lyrics.detail(id);
    const updated = await ctx.lyrics.update(id, body);
    if (!before || !updated) throw notFound('No such lyrics');
    await ctx.settings.recordAudit(actor, 'lyrics.update', id, {
      before: { title: before.title, artist: before.artist, language: before.language, rights: before.rights, attribution: before.attribution, lines: before.lineCount, videoIds: before.videoIds },
      after: { title: updated.title, artist: updated.artist, language: updated.language, rights: updated.rights, attribution: updated.attribution, lines: updated.lineCount, videoIds: updated.videoIds },
    });
    return updated;
  });

  admin.delete('/api/admin/lyrics/:id', async (req) => {
    const { id } = parseInput(z.object({ id: OperatorLyricsId }), req.params);
    const before = await ctx.lyrics.detail(id);
    if (!before || !(await ctx.lyrics.remove(id))) throw notFound('No such lyrics');
    await ctx.settings.recordAudit(actor, 'lyrics.delete', id, { before: { title: before.title, artist: before.artist, rights: before.rights, lines: before.lineCount } });
    return { ok: true };
  });

  /** Tell the app which lyrics belong to a video whose title does not name the song. */
  admin.put('/api/admin/lyrics/bindings/:videoId', async (req) => {
    const { videoId } = parseInput(z.object({ videoId: z.string().regex(VIDEO_ID_PATTERN, 'invalid video id') }), req.params);
    const body = parseInput(z.object({ lyricsId: LyricsId }), req.body);
    if (!(await ctx.lyrics.bind(videoId, body.lyricsId))) throw notFound('No such lyrics');
    await ctx.settings.recordAudit(actor, 'lyrics.bind', videoId, { after: { lyricsId: body.lyricsId } });
    return { ok: true };
  });

  admin.delete('/api/admin/lyrics/bindings/:videoId', async (req) => {
    const { videoId } = parseInput(z.object({ videoId: z.string().regex(VIDEO_ID_PATTERN, 'invalid video id') }), req.params);
    if (!(await ctx.lyrics.unbind(videoId))) throw notFound('That video has no lyrics bound to it');
    await ctx.settings.recordAudit(actor, 'lyrics.unbind', videoId);
    return { ok: true };
  });

  // ---- M06 pronunciation -----------------------------------------------------------------
  admin.get('/api/admin/pronunciation/status', async () => ctx.pronunciation.adminStatus());

  admin.get('/api/admin/pronunciation/overrides', async (req) => {
    const query = parseInput(z.object({ scope: z.enum(['word', 'line']).optional(), lyricsId: LyricsId.optional() }), req.query);
    return { overrides: await ctx.pronunciation.listOverrides(query) };
  });

  admin.put('/api/admin/pronunciation/overrides', async (req) => {
    const body = parseInput(OverrideSchema, req.body);
    if (body.scope === 'line' && !(await ctx.lyrics.detail(body.lyricsId))) throw notFound('No such lyrics');
    const { record, previous } = await ctx.pronunciation.saveOverride(body);
    await ctx.settings.recordAudit(actor, 'pronunciation.override', `${record.scope}:${record.id}`, {
      before: previous ? { source: previous.source, replacement: previous.replacement } : null,
      after: { scope: record.scope, language: record.language, lyricsId: record.lyricsId, target: record.target, source: record.source, replacement: record.replacement },
      note: record.note,
    });
    return record;
  });

  admin.delete('/api/admin/pronunciation/overrides/:id', async (req) => {
    const { id } = parseInput(z.object({ id: z.coerce.number().int().min(1) }), req.params);
    const removed = await ctx.pronunciation.removeOverride(id);
    if (!removed) throw notFound('No such correction');
    await ctx.settings.recordAudit(actor, 'pronunciation.override_delete', `${removed.scope}:${removed.id}`, {
      before: { scope: removed.scope, language: removed.language, lyricsId: removed.lyricsId, target: removed.target, source: removed.source, replacement: removed.replacement },
    });
    return { ok: true };
  });

  /**
   * The lines of one song next to what singers currently see for them in a script — the list a
   * line correction is chosen from. Works whatever the feature switches say.
   */
  admin.get('/api/admin/pronunciation/lines', async (req) => {
    const query = parseInput(z.object({ lyricsId: LyricsId, target: Target }), req.query);
    const document = await ctx.lyrics.get(query.lyricsId);
    if (!document) throw notFound('No such lyrics');
    const { value } = await ctx.pronunciation.forLyrics(document, query.target);
    return {
      lyricsId: document.id,
      target: query.target,
      support: value.support,
      lines: document.lines.map((line, index) => ({
        index,
        /** The words as singers see them (reading notation removed) — the text a correction is stored under. */
        original: readLine(line.text, document.language).plain,
        shown: value.lines[index]?.text ?? '',
        corrected: value.lines[index]?.corrected === true,
      })),
    };
  });

  admin.get('/api/admin/pronunciation/suggestions', async (req) => {
    const query = parseInput(z.object({ status: z.enum(['pending', 'accepted', 'rejected', 'all']).default('pending') }), req.query);
    return { suggestions: await ctx.pronunciation.listSuggestions(query.status) };
  });

  admin.post('/api/admin/pronunciation/suggestions/:id/review', async (req) => {
    const { id } = parseInput(z.object({ id: z.coerce.number().int().min(1) }), req.params);
    const body = parseInput(z.object({ decision: z.enum(['accept', 'reject']), replacement: z.string().max(400).optional() }), req.body);
    const reviewed = await ctx.pronunciation.review(id, body.decision, body.replacement);
    if (!reviewed) throw notFound('No such suggestion');
    await ctx.settings.recordAudit(actor, `pronunciation.suggestion_${body.decision}`, `suggestion:${id}`, {
      after: { lyricsId: reviewed.lyricsId, lineIndex: reviewed.lineIndex, target: reviewed.target, original: reviewed.original, suggestion: reviewed.suggestion },
    });
    return reviewed;
  });

  /** Try the converters on free text (operators only; visitors can only convert registered lyrics). */
  admin.post('/api/admin/pronunciation/preview', { bodyLimit: 32 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const body = parseInput(
      z.object({ text: z.string().min(1).max(8000), language: z.string().trim().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/), target: Target }),
      req.body,
    );
    return ctx.pronunciation.preview(body);
  });

  admin.post('/api/admin/pronunciation/cache/clear', async () => {
    const removed = await ctx.pronunciation.clearCache();
    await ctx.settings.recordAudit(actor, 'pronunciation.cache_clear', '', { note: `${removed} entries` });
    return { ok: true, removed };
  });
}
