import { readLine, type LyricsDocument } from '@gk/lyrics';
import { TARGET_SCRIPTS, type PairSupport } from '@gk/pronunciation';
import { AppError, COMMON_ERRORS, VIDEO_ID_PATTERN } from '@gk/shared-types';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { featureDisabled, notFound, parseInput } from '../http/helpers';
import { isAllowedOrigin } from '../http/security';
import type { LyricsMatch } from '../services/lyrics';
import { PRONUNCIATION_ERRORS } from '../services/pronunciation';

/** Ids of lyrics: a built-in song or lyrics registered by the operator. */
export const LYRICS_ID_PATTERN = /^(?:builtin:[a-z0-9-]{1,40}|lyr_[0-9a-f]{16})$/;

const LyricsQuerySchema = z.object({
  videoId: z.string().regex(VIDEO_ID_PATTERN, 'invalid video id').optional(),
  title: z.string().trim().max(300).optional(),
  artist: z.string().trim().max(200).optional(),
});

const TargetSchema = z.enum(TARGET_SCRIPTS);

export interface PublicLyricLine {
  timeMs: number | null;
  /** The words as shown. */
  text: string;
  /** Readings the lyrics state for some words (shown above them); positions refer to `text`. */
  readings?: Array<{ start: number; end: number; reading: string }>;
}

export interface PublicLyrics {
  id: string;
  title: string;
  artist: string;
  language: string;
  synced: boolean;
  lines: PublicLyricLine[];
  source: LyricsDocument['source'];
}

export interface LyricsResponse {
  lyrics: PublicLyrics | null;
  matchedBy: LyricsMatch | null;
  /** What each script can offer for these lyrics; null when pronunciation lyrics are switched off. */
  pronunciation: PairSupport[] | null;
}

function toPublic(document: LyricsDocument): PublicLyrics {
  return {
    id: document.id,
    title: document.title,
    artist: document.artist,
    language: document.language,
    synced: document.synced,
    lines: document.lines.map((line) => {
      const read = readLine(line.text, document.language);
      return read.readings.length > 0 ? { timeMs: line.timeMs, text: read.plain, readings: read.readings } : { timeMs: line.timeMs, text: read.plain };
    }),
    source: document.source,
  };
}

function lyricsId(req: FastifyRequest): string {
  const { id } = req.params as { id: string };
  if (!LYRICS_ID_PATTERN.test(id)) throw notFound('No such lyrics');
  return id;
}

/** The dictionaries failing is a known state (already logged with its cause): answer it without a second log entry. */
function replyUnavailable(error: unknown, reply: FastifyReply): FastifyReply {
  if (error instanceof AppError && error.code === PRONUNCIATION_ERRORS.PRONUNCIATION_UNAVAILABLE) {
    return reply.status(error.status).header('Cache-Control', 'no-store').send({ error: error.toJSON() });
  }
  throw error;
}

/**
 * M05 / M06 public API. Only lyrics the service may show exist behind it, and only those lyrics
 * can be converted — there is no endpoint that converts text sent by a visitor.
 */
export async function registerLyricsRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  app.get('/api/lyrics', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const query = parseInput(LyricsQuerySchema, req.query);
    const features = await ctx.settings.get('features');
    if (!features.lyrics) throw featureDisabled('lyrics');
    const found = await ctx.lyrics.find(query);
    const body: LyricsResponse = {
      lyrics: found.lyrics ? toPublic(found.lyrics) : null,
      matchedBy: found.matchedBy,
      pronunciation: found.lyrics && features.pronunciation ? await ctx.pronunciation.supportFor(found.lyrics.language) : null,
    };
    return reply.header('Cache-Control', 'no-store').send(body);
  });

  app.get('/api/lyrics/:id/pronunciation', { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } }, async (req, reply) => {
    const id = lyricsId(req);
    const query = parseInput(z.object({ target: TargetSchema }), req.query);
    const features = await ctx.settings.get('features');
    if (!features.lyrics) throw featureDisabled('lyrics');
    if (!features.pronunciation) throw featureDisabled('pronunciation');
    const document = await ctx.lyrics.get(id);
    if (!document) throw notFound('No such lyrics');
    try {
      const result = await ctx.pronunciation.forLyrics(document, query.target);
      return await reply.header('Cache-Control', 'no-store').header('X-Cache', result.cached ? 'HIT' : 'MISS').send(result.value);
    } catch (error) {
      return replyUnavailable(error, reply);
    }
  });

  app.post(
    '/api/lyrics/:id/suggestions',
    { bodyLimit: 4 * 1024, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req, reply) => {
      // Written by visitors and read by the operator: only our own pages may send it.
      const origin = req.headers.origin;
      if (!isAllowedOrigin(typeof origin === 'string' ? origin : undefined, req.headers.host, ctx.env)) {
        throw new AppError(COMMON_ERRORS.FORBIDDEN, 'Origin not allowed', { status: 403, module: 'M06' });
      }
      const id = lyricsId(req);
      const body = parseInput(
        z.object({ lineIndex: z.number().int().min(0).max(5000), target: TargetSchema, suggestion: z.string().min(1).max(1000) }),
        req.body,
      );
      const features = await ctx.settings.get('features');
      if (!features.lyrics) throw featureDisabled('lyrics');
      if (!features.pronunciation) throw featureDisabled('pronunciation');
      if (!features.pronunciationSuggestions) throw featureDisabled('pronunciationSuggestions');
      const document = await ctx.lyrics.get(id);
      if (!document) throw notFound('No such lyrics');
      try {
        const result = await ctx.pronunciation.suggest(document, body);
        return await reply.status(result.stored ? 201 : 200).header('Cache-Control', 'no-store').send({ ok: true, stored: result.stored });
      } catch (error) {
        return replyUnavailable(error, reply);
      }
    },
  );
}
