import { CreateRoomSchema, JoinRoomSchema } from '@gk/rooms/server';
import { AppError, COMMON_ERRORS } from '@gk/shared-types';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { featureDisabled, notFound, parseInput } from '../http/helpers';
import { isAllowedOrigin } from '../http/security';

/**
 * M07 / M08 — opening and joining rooms. Everything after that goes over the room connection
 * (`http/room-socket.ts`). Codes and tokens travel in the request body only, never in an address.
 */
export async function registerRoomRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  // A venue with several TVs shares one network address, so the operator can raise this limit.
  const perMinute = ctx.env.ROOM_RATE_LIMIT_PER_MINUTE;

  const guard = async (req: FastifyRequest): Promise<void> => {
    const origin = req.headers.origin;
    // Pages of other sites cannot open or join rooms in the name of a visitor.
    if (!isAllowedOrigin(typeof origin === 'string' ? origin : undefined, req.headers.host, ctx.env)) {
      throw new AppError(COMMON_ERRORS.FORBIDDEN, 'Origin not allowed', { status: 403, module: 'M08' });
    }
    if (!(await ctx.settings.get('features')).rooms) throw featureDisabled('rooms');
  };

  /** Open a room. The caller becomes its host and gets the only copy of the host token. */
  app.post('/api/rooms', { bodyLimit: 256 * 1024, config: { rateLimit: { max: perMinute, timeWindow: '1 minute' } } }, async (req, reply) => {
    await guard(req);
    const body = parseInput(CreateRoomSchema, req.body);
    const created = await ctx.rooms.create(body);
    return reply.status(201).header('Cache-Control', 'no-store').send(created);
  });

  /** Join with the code, the QR link or the host link. Wrong codes are counted per network address. */
  app.post('/api/rooms/join', { config: { rateLimit: { max: perMinute * 6, timeWindow: '1 minute' } } }, async (req, reply) => {
    await guard(req);
    const body = parseInput(JoinRoomSchema, req.body);
    const joined = await ctx.rooms.join(body, req.ip);
    return reply.header('Cache-Control', 'no-store').send(joined);
  });
}

/** Operator view of the rooms. Registered inside the admin scope (signed in, allowed origin, CSRF header). */
export function registerAdminRoomRoutes(admin: FastifyInstance, ctx: ServerContext, actor: string): void {
  admin.get('/api/admin/rooms', async () => ({
    ...(await ctx.rooms.adminList()),
    enabled: (await ctx.settings.get('features')).rooms,
    // Fixed when the server starts (environment); listed so the operator sees what is in effect.
    limits: {
      createsPerMinute: ctx.env.ROOM_RATE_LIMIT_PER_MINUTE,
      joinsPerMinute: ctx.env.ROOM_RATE_LIMIT_PER_MINUTE * 6,
      wrongCodes: ctx.rooms.wrongCodePolicy,
      connectionsPerAddress: ctx.env.ROOM_CONNECTIONS_PER_ADDRESS,
    },
  }));

  admin.post('/api/admin/rooms/:id/end', async (req) => {
    const { id } = parseInput(z.object({ id: z.string().regex(/^r_[0-9a-f]{16}$/, 'invalid room id') }), req.params);
    if (!(await ctx.rooms.adminEnd(id))) throw notFound('No such room');
    await ctx.settings.recordAudit(actor, 'rooms.end', id);
    return { ok: true };
  });
}
