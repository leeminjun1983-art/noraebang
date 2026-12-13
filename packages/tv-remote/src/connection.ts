import {
  FINAL_BYE_REASONS,
  ROOM_PROTOCOL_VERSION,
  byeFromCloseCode,
  readServerMessage,
  type ByeReason,
  type ClientMessage,
  type RoomCommand,
  type RoomPlayback,
  type RoomPlaybackStatus,
  type RoomSnapshot,
  type RoomYou,
  type SignalKind,
  type TransportAction,
} from '@gk/rooms';

/**
 * The room connection of a browser (work order §9.2): it says hello with the member's key, keeps
 * the latest state of the server, and comes back by itself after the network was lost — the
 * server then sends the whole current state again, so nothing has to be worked out.
 */

/**
 *  connecting    first attempt
 *  online        welcomed by the server
 *  reconnecting  the connection was lost; trying again with growing pauses
 *  offline       the device has no network; waiting for it to come back
 *  closed        over for good — see the reason given to `onClosed`
 */
export type ConnectionStatus = 'connecting' | 'online' | 'reconnecting' | 'offline' | 'closed';

export const CONNECTION_ERRORS = {
  /** Not connected right now: nothing was sent. */
  ROOM_OFFLINE: 'ROOM_OFFLINE',
  /** The connection broke before the answer came; the new state shows whether it was applied. */
  ROOM_CONNECTION_LOST: 'ROOM_CONNECTION_LOST',
  ROOM_TIMEOUT: 'ROOM_TIMEOUT',
} as const;

export type CommandResult = { ok: true; rev: number } | { ok: false; error: string };

export interface RoomCredentialsLike {
  roomId: string;
  memberId: string;
  memberKey: string;
}

/** The part of a browser WebSocket this module uses (tests pass a stand-in). */
export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface RoomConnectionOptions {
  url: string;
  credentials: RoomCredentialsLike;
  onStatus?: (status: ConnectionStatus) => void;
  /** After every (re)connection: who this browser is in the room. */
  onWelcome?: (you: RoomYou) => void;
  onState?: (state: RoomSnapshot) => void;
  /** What the screen's player is doing; `receivedAt` is this device's clock when the message arrived. */
  onPlayback?: (playback: RoomPlayback | null, receivedAt: number) => void;
  /** Screens only: a member asked for play / pause / restart / seek. */
  onTransport?: (action: TransportAction, positionSec?: number) => void;
  /** Another member's connection-setup message (M09 microphone), passed on by the server. */
  onSignal?: (from: string, kind: SignalKind, data: string) => void;
  /** The connection is over for good (room ended, removed by the host, replaced by another tab …). */
  onClosed?: (reason: ByeReason) => void;
  createSocket?: (url: string) => SocketLike;
  now?: () => number;
  /** 0 ≤ value < 1, for the jitter of the pauses between attempts. */
  random?: () => number;
  /** Timings in milliseconds (tests shorten them). */
  timing?: Partial<ConnectionTiming>;
}

export interface ConnectionTiming {
  /** Pause before the second attempt; doubles up to `maxRetryMs`. */
  firstRetryMs: number;
  maxRetryMs: number;
  /** The server must welcome a connection within this time. */
  welcomeMs: number;
  /** A ping is sent this often … */
  pingMs: number;
  /** … and when nothing at all arrives for this long, the connection counts as dead. */
  silenceMs: number;
  /** An answer to a command is awaited this long. */
  ackMs: number;
}

export const DEFAULT_TIMING: ConnectionTiming = { firstRetryMs: 500, maxRetryMs: 15_000, welcomeMs: 10_000, pingMs: 20_000, silenceMs: 35_000, ackMs: 10_000 };

export interface RoomConnection {
  status(): ConnectionStatus;
  /** Send a command. Always resolves: with the server's answer, or with why it could not be asked. */
  send(command: RoomCommand): Promise<CommandResult>;
  /** Screens: tell the room what the player is doing. Dropped silently while not connected. */
  report(report: { entryId: string | null; status: RoomPlaybackStatus; positionSec: number; rate: number }): void;
  /** Send a connection-setup message to one other member (M09). False when not connected; never answered. */
  signal(to: string, kind: SignalKind, data: string): boolean;
  /** The network is back, or the page is visible again: try now instead of waiting. */
  wake(): void;
  /** The device lost its network: stop trying until `wake()`. */
  sleep(): void;
  /** Leave for good (no further callbacks). */
  close(): void;
}

/** Pause before attempt number `attempt` (0 = first retry): doubling, capped, ±20 % so a room does not reconnect in step. */
export function retryDelay(attempt: number, timing: Pick<ConnectionTiming, 'firstRetryMs' | 'maxRetryMs'>, random: number): number {
  const base = Math.min(timing.maxRetryMs, timing.firstRetryMs * 2 ** Math.min(attempt, 20));
  return Math.round(base * (0.8 + 0.4 * random));
}

export function createRoomConnection(options: RoomConnectionOptions): RoomConnection {
  const timing: ConnectionTiming = { ...DEFAULT_TIMING, ...options.timing };
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const createSocket = options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);

  let status: ConnectionStatus = 'connecting';
  let socket: SocketLike | null = null;
  let welcomed = false;
  let attempt = 0;
  let nextId = 1;
  let lastHeardAt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let welcomeTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  const pending = new Map<number, { resolve: (result: CommandResult) => void; timer: ReturnType<typeof setTimeout> }>();

  const setStatus = (next: ConnectionStatus) => {
    if (status === next) return;
    status = next;
    options.onStatus?.(next);
  };

  const clearTimers = () => {
    if (retryTimer) clearTimeout(retryTimer);
    if (welcomeTimer) clearTimeout(welcomeTimer);
    if (pingTimer) clearInterval(pingTimer);
    retryTimer = null;
    welcomeTimer = null;
    pingTimer = null;
  };

  const failPending = (error: string) => {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error });
    }
    pending.clear();
  };

  /** Let go of the current socket without reacting to its events any more. */
  const dropSocket = () => {
    const old = socket;
    socket = null;
    welcomed = false;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try {
      old.close();
    } catch {
      // already closed
    }
  };

  const finish = (reason: ByeReason) => {
    if (status === 'closed') return;
    clearTimers();
    dropSocket();
    failPending(CONNECTION_ERRORS.ROOM_CONNECTION_LOST);
    setStatus('closed');
    options.onClosed?.(reason);
  };

  const lost = () => {
    if (status === 'closed' || status === 'offline') return;
    clearTimers();
    dropSocket();
    failPending(CONNECTION_ERRORS.ROOM_CONNECTION_LOST);
    setStatus('reconnecting');
    retryTimer = setTimeout(open, retryDelay(attempt, timing, random()));
    attempt += 1;
  };

  const transmit = (message: ClientMessage): boolean => {
    if (!socket || !welcomed) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  };

  function open(): void {
    if (status === 'closed') return;
    clearTimers();
    dropSocket();
    let next: SocketLike;
    try {
      next = createSocket(options.url);
    } catch {
      lost();
      return;
    }
    socket = next;
    welcomeTimer = setTimeout(lost, timing.welcomeMs);

    next.onopen = () => {
      if (socket !== next) return;
      const { roomId, memberId, memberKey } = options.credentials;
      try {
        next.send(JSON.stringify({ t: 'hello', v: ROOM_PROTOCOL_VERSION, room: roomId, member: memberId, key: memberKey } satisfies ClientMessage));
      } catch {
        lost();
      }
    };

    next.onmessage = (event) => {
      if (socket !== next) return;
      lastHeardAt = now();
      const message = readServerMessage(event.data);
      if (!message) return;
      switch (message.t) {
        case 'welcome':
          welcomed = true;
          attempt = 0;
          if (welcomeTimer) clearTimeout(welcomeTimer);
          welcomeTimer = null;
          if (pingTimer) clearInterval(pingTimer);
          pingTimer = setInterval(() => {
            if (now() - lastHeardAt > timing.silenceMs) lost();
            else transmit({ t: 'ping' });
          }, timing.pingMs);
          setStatus('online');
          options.onWelcome?.(message.you);
          options.onState?.(message.state);
          options.onPlayback?.(message.playback, lastHeardAt);
          return;
        case 'state':
          options.onState?.(message.state);
          return;
        case 'playback':
          options.onPlayback?.(message.playback, lastHeardAt);
          return;
        case 'transport':
          options.onTransport?.(message.action, message.positionSec);
          return;
        case 'signal':
          options.onSignal?.(message.from, message.kind, message.data);
          return;
        case 'ack': {
          const entry = pending.get(message.id);
          if (!entry) return;
          pending.delete(message.id);
          clearTimeout(entry.timer);
          entry.resolve(message.ok ? { ok: true, rev: message.rev } : { ok: false, error: message.error });
          return;
        }
        case 'bye':
          if (FINAL_BYE_REASONS.includes(message.reason)) finish(message.reason);
          else lost();
          return;
        case 'pong':
          return;
      }
    };

    next.onclose = (event) => {
      if (socket !== next) return;
      // The goodbye message may have been lost; the close code says the same.
      const reason = byeFromCloseCode(event.code);
      if (reason && FINAL_BYE_REASONS.includes(reason)) finish(reason);
      else lost();
    };
    next.onerror = () => {
      if (socket !== next) return;
      lost();
    };
  }

  open();

  return {
    status: () => status,
    send(command) {
      return new Promise<CommandResult>((resolve) => {
        const id = nextId++;
        if (!transmit({ t: 'cmd', id, c: command })) {
          resolve({ ok: false, error: CONNECTION_ERRORS.ROOM_OFFLINE });
          return;
        }
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({ ok: false, error: CONNECTION_ERRORS.ROOM_TIMEOUT });
        }, timing.ackMs);
        pending.set(id, { resolve, timer });
      });
    },
    signal(to, kind, data) {
      return transmit({ t: 'signal', to, kind, data });
    },
    report(report) {
      transmit({ t: 'report', entryId: report.entryId, status: report.status, positionSec: Math.max(0, Math.min(86_400, report.positionSec)), rate: Math.max(0.25, Math.min(4, report.rate)) });
    },
    wake() {
      if (status === 'closed' || status === 'connecting') return;
      // A page that was asleep may hold a connection the server gave up on long ago.
      if (status === 'online' && now() - lastHeardAt <= timing.pingMs * 1.5) return;
      failPending(CONNECTION_ERRORS.ROOM_CONNECTION_LOST);
      attempt = 0;
      setStatus('reconnecting');
      open();
    },
    sleep() {
      if (status === 'closed') return;
      clearTimers();
      dropSocket();
      failPending(CONNECTION_ERRORS.ROOM_CONNECTION_LOST);
      setStatus('offline');
    },
    close() {
      if (status === 'closed') return;
      clearTimers();
      dropSocket();
      failPending(CONNECTION_ERRORS.ROOM_CONNECTION_LOST);
      status = 'closed';
    },
  };
}

/**
 * Where the song on the screen is now, from the last report of the screen: a playing song moves
 * on with this device's clock since the report arrived (plus how old it already was).
 */
export function estimatePosition(playback: RoomPlayback | null, receivedAt: number, now: number, durationSec: number | null = null): number {
  if (!playback) return 0;
  const moving = playback.status === 'playing';
  const elapsed = moving ? ((Math.max(0, now - receivedAt) + playback.ageMs) / 1000) * playback.rate : 0;
  const position = playback.positionSec + elapsed;
  return durationSec !== null && durationSec > 0 ? Math.min(position, durationSec) : position;
}
