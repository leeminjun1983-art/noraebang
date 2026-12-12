import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { ROOM_PROTOCOL_VERSION, ROOM_SOCKET_PATH, byeCloseCode, type ByeReason } from '@gk/rooms';
import { parseClientMessage } from '@gk/rooms/server';
import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ServerContext } from '../context';
import type { RoomSession, RoomSocket } from '../services/rooms';
import { isAllowedOrigin } from './security';

export interface RoomSocketOptions {
  /** A connection must say hello within this time (default 10 s). */
  helloTimeoutMs?: number;
  /** Dead connections are found by a ping at this interval (default 30 s). */
  heartbeatMs?: number;
  /** Connections one network address may hold at once (default 80: a party and its TV behind one router; the operator sets it with ROOM_CONNECTIONS_PER_ADDRESS). */
  maxConnectionsPerAddress?: number;
  /** Messages a connection may send in a burst, and per second after that (defaults 40 and 15). */
  burst?: number;
  perSecond?: number;
}

/** Largest message a browser may send. A reservation is well under 2 KB. */
const MAX_MESSAGE_BYTES = 16 * 1024;
/** A browser that does not read what it is sent is dropped once this much is waiting. */
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;

function refuseUpgrade(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/** The caller's address, the way the HTTP routes see it (behind a trusted proxy: the forwarded address). */
function addressOf(request: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = request.headers['x-forwarded-for'];
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.socket.remoteAddress ?? 'unknown';
}

/**
 * The room connection (work order §9.2 "실시간 양방향 통신"): a WebSocket endpoint on the same
 * server and port as the pages. This layer only guards the door — origin, size, pace, hello —
 * and hands valid messages to the room service.
 */
export function attachRoomSocket(app: FastifyInstance, ctx: ServerContext, options: RoomSocketOptions = {}): { close: () => Promise<void>; connectionCount: () => number } {
  const helloTimeoutMs = options.helloTimeoutMs ?? 10_000;
  const heartbeatMs = options.heartbeatMs ?? 30_000;
  const maxPerAddress = options.maxConnectionsPerAddress ?? 80;
  const burst = options.burst ?? 40;
  const perSecond = options.perSecond ?? 15;

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const perAddress = new Map<string, number>();
  const alive = new WeakSet<WebSocket>();

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let path = '';
    try {
      path = new URL(request.url ?? '', 'http://localhost').pathname;
    } catch {
      path = '';
    }
    if (path !== ROOM_SOCKET_PATH) return refuseUpgrade(socket, 404, 'Not Found');
    // Browsers always send Origin with a WebSocket request: pages of other sites are refused.
    if (!isAllowedOrigin(request.headers.origin, request.headers.host, ctx.env)) return refuseUpgrade(socket, 403, 'Forbidden');
    const address = addressOf(request, ctx.env.TRUST_PROXY);
    if ((perAddress.get(address) ?? 0) >= maxPerAddress) return refuseUpgrade(socket, 429, 'Too Many Requests');
    wss.handleUpgrade(request, socket, head, (ws) => onConnection(ws, address));
  };

  const onConnection = (ws: WebSocket, address: string): void => {
    perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
    alive.add(ws);
    let session: RoomSession | null = null;
    let connecting = false;
    let finished = false;
    let tokens = burst;
    let refilledAt = Date.now();

    const roomSocket: RoomSocket = {
      sendText(text) {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
          ws.terminate();
          return;
        }
        ws.send(text);
      },
      close(reason: ByeReason) {
        if (finished) return;
        finished = true;
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ t: 'bye', reason }));
          ws.close(byeCloseCode(reason), reason);
        }
        // A browser that never answers the close is cut off.
        setTimeout(() => ws.terminate(), 2000).unref();
      },
    };

    const helloTimer = setTimeout(() => {
      if (!session) roomSocket.close('invalid');
    }, helloTimeoutMs);
    helloTimer.unref();

    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(helloTimer);
      finished = true;
      const count = (perAddress.get(address) ?? 1) - 1;
      if (count <= 0) perAddress.delete(address);
      else perAddress.set(address, count);
      session?.closed();
      session = null;
    });

    ws.on('message', (data, isBinary) => {
      if (finished) return;
      alive.add(ws);
      // Pace: a burst, then a steady trickle. A page of this app never comes close.
      const now = Date.now();
      tokens = Math.min(burst, tokens + ((now - refilledAt) / 1000) * perSecond);
      refilledAt = now;
      if (tokens < 1) return roomSocket.close('rate');
      tokens -= 1;

      if (isBinary) return roomSocket.close('invalid');
      const message = parseClientMessage(String(data));
      if (!message) return roomSocket.close('invalid');

      if (!session) {
        // Nothing but hello is accepted from someone we do not know yet.
        if (message.t !== 'hello' || connecting) return roomSocket.close('invalid');
        // A page of an older or newer version of the app: it has to be reloaded, its place in the room is kept.
        if (message.v !== ROOM_PROTOCOL_VERSION) return roomSocket.close('invalid');
        connecting = true;
        void (async () => {
          try {
            if (!(await ctx.settings.get('features')).rooms) return roomSocket.close('disabled');
            const opened = await ctx.rooms.connect(message, roomSocket);
            if (!opened) return roomSocket.close('unauthorized');
            if (finished) return opened.closed();
            session = opened;
            clearTimeout(helloTimer);
          } catch (error) {
            ctx.log.error({ err: error }, 'room connection failed');
            roomSocket.close('shutdown');
          } finally {
            connecting = false;
          }
        })();
        return;
      }
      session.receive(message);
    });
  };

  // Connections that vanished without a close (phone asleep, network gone) are noticed here.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();

  app.server.on('upgrade', onUpgrade);

  return {
    connectionCount: () => wss.clients.size,
    async close() {
      clearInterval(heartbeat);
      app.server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) {
        if (ws.readyState === ws.OPEN) ws.close(byeCloseCode('shutdown'), 'shutdown');
        else ws.terminate();
      }
      // Give the goodbyes a moment, then cut whatever is left.
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
