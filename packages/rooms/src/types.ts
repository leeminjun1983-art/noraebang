import type { QueueState } from '@gk/queue';
import type { TargetScript } from '@gk/shared-types';

/**
 * M07 / M08 — a room: one screen that plays the songs (a TV, or the browser that opened the room)
 * and the phones around it. The server is the only authority on the state of a room; everything
 * in this package is plain data and pure functions shared by the server and the browsers.
 */

/** The host manages the room (work order §9.2 "호스트와 게스트의 권한을 구분"). */
export const ROOM_ROLES = ['host', 'guest'] as const;
export type RoomRole = (typeof ROOM_ROLES)[number];

/** A screen plays the video; a remote only controls. Only hosts may be screens. */
export const ROOM_DEVICES = ['screen', 'remote'] as const;
export type RoomDevice = (typeof ROOM_DEVICES)[number];

export interface RoomMember {
  id: string;
  /** Order of joining, starting at 1. */
  no: number;
  name: string;
  role: RoomRole;
  device: RoomDevice;
  /** Connected right now. */
  online: boolean;
  joinedAt: number;
}

/** What guests may do besides reserving songs (the host can always do everything). */
export interface GuestPermissions {
  /** Play, pause, restart and "next song". */
  playback: boolean;
  /** Change the order of the queue, play a song at once, remove other people's reservations. */
  queueOrder: boolean;
  /** Change what the screen shows: lyrics mode, pronunciation script, skin. */
  display: boolean;
}

export const DEFAULT_GUEST_PERMISSIONS: GuestPermissions = Object.freeze({ playback: true, queueOrder: false, display: true });

export const ROOM_LYRICS_MODES = ['original', 'pronunciation', 'both', 'hidden'] as const;
export type RoomLyricsMode = (typeof ROOM_LYRICS_MODES)[number];

/** How the screen shows a song. Phones keep their own settings for their own lyrics view. */
export interface RoomDisplay {
  lyricsMode: RoomLyricsMode;
  /** Script of the pronunciation lyrics on the screen; null = chosen from the screen's language. */
  lyricsTarget: TargetScript | null;
  /** Skin of the screen; null = the operator's default. */
  skin: string | null;
  /** Dance Coach on the screen (work order §9.1 "캐릭터 변경"; D-151: no difficulty). */
  dance: boolean;
  /** Character of the dance coach; null = the operator's default. */
  danceCharacter: string | null;
}

export const DEFAULT_ROOM_DISPLAY: RoomDisplay = Object.freeze({ lyricsMode: 'both', lyricsTarget: null, skin: null, dance: false, danceCharacter: null });

/**
 * The invitation of a room: a code to type and an unguessable token for the QR code. Every member
 * used one of them to get in, so every member may see them (and show the QR code to a friend).
 */
export interface RoomInvite {
  code: string;
  token: string;
}

/** The state of a room as every member sees it. */
export interface RoomSnapshot {
  id: string;
  /** Increases with every accepted change. */
  rev: number;
  createdAt: number;
  members: RoomMember[];
  queue: QueueState;
  display: RoomDisplay;
  permissions: GuestPermissions;
  invite: RoomInvite;
}

/** 'external': the song is being sung on YouTube itself; the position is an estimate from the time it was opened there. */
export const ROOM_PLAYBACK_STATUSES = ['idle', 'loading', 'cued', 'buffering', 'playing', 'paused', 'ended', 'blocked', 'error', 'external'] as const;
export type RoomPlaybackStatus = (typeof ROOM_PLAYBACK_STATUSES)[number];

/** What the screen last said about its player. Never stored; relayed to the remotes. */
export interface RoomPlayback {
  /** The reservation on screen. */
  entryId: string | null;
  status: RoomPlaybackStatus;
  positionSec: number;
  rate: number;
  /** How old the position was when the server sent this message, in milliseconds. */
  ageMs: number;
}

export const TRANSPORT_ACTIONS = ['play', 'pause', 'restart', 'seek'] as const;
export type TransportAction = (typeof TRANSPORT_ACTIONS)[number];

/** Who is acting: taken from the connection by the server, never from the message. */
export interface RoomActor {
  id: string;
  name: string;
  role: RoomRole;
  device: RoomDevice;
}

/** A member as the server keeps it (the key is stored as a hash only). */
export interface StoredMember {
  id: string;
  no: number;
  name: string;
  role: RoomRole;
  device: RoomDevice;
  keyHash: string;
  joinedAt: number;
  /** Last time a connection of this member was seen (join, connect, disconnect). */
  lastSeenAt: number;
}

/** A room as the server keeps it (memory and database). Invitation and host token are kept beside it. */
export interface RoomRecord {
  id: string;
  rev: number;
  createdAt: number;
  members: StoredMember[];
  queue: QueueState;
  display: RoomDisplay;
  permissions: GuestPermissions;
  nextMemberNo: number;
}

export const ROOM_LIMITS = {
  /** Hard ceiling of members in one room (the operator chooses a value up to this). */
  maxMembers: 100,
  defaultMaxMembers: 30,
  name: 20,
  skinId: 32,
  /** Offline guests are forgotten after this long. */
  offlineGuestMs: 6 * 60 * 60 * 1000,
} as const;

/**
 * Messages two members exchange through the room: `mic-*` set up a direct audio connection (M09 phone
 * microphone, WebRTC), `sing-*` carry the singing score (D-254: numbers and notes the phone worked out).
 * `song-ask` and `song-at` keep the song on a phone beside the silent picture on the screen (D-262).
 * The server passes them on without reading them; the room itself never carries sound.
 */
export const SIGNAL_KINDS = ['mic-offer', 'mic-answer', 'mic-ice', 'mic-stop', 'mic-stats', 'sing-state', 'sing-notes', 'sing-score', 'sing-show', 'song-ask', 'song-at'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
/** Longest signal payload in characters (a session description is a few thousand). */
export const SIGNAL_DATA_MAX = 16_000;
/** Signals one member may send per `SIGNAL_WINDOW_MS`; more are dropped. */
export const SIGNAL_LIMIT = 120;
export const SIGNAL_WINDOW_MS = 10_000;

/**
 * Who may signal whom: a microphone goes from a phone to a screen, so exactly one side is a
 * screen — and both are in the room right now.
 */
export function canRelaySignal(from: { id: string; device: RoomDevice }, to: { id: string; device: RoomDevice; online: boolean } | undefined): boolean {
  if (!to || !to.online || to.id === from.id) return false;
  return (from.device === 'screen') !== (to.device === 'screen');
}
