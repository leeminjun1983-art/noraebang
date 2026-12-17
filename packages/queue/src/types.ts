import type { VideoKind } from '@gk/shared-types';

/** What the queue keeps about a video. Thumbnails are derived from the id, never stored. */
export interface QueueVideo {
  videoId: string;
  title: string;
  channelTitle: string;
  /** Length in seconds; null when unknown (e.g. added by link without metadata). */
  durationSec: number | null;
  kind: VideoKind;
  songTitle: string;
  artist: string;
}

/** Who reserved a song (work order §6 "예약자 닉네임"). */
export interface QueueMember {
  id: string;
  name: string;
}

export interface QueueEntry {
  /** Unique within the queue; assigned by the reducer. */
  id: string;
  video: QueueVideo;
  addedBy: QueueMember;
  /** Epoch milliseconds. */
  addedAt: number;
}

export interface QueueSettings {
  /** Duplicate policy (§6): may the same video be reserved while it is playing or waiting? */
  allowDuplicates: boolean;
  /** Upper bound of waiting songs. */
  maxItems: number;
}

/**
 * - idle:     nothing has been played yet
 * - playing:  `current` is the song on screen (playing or paused)
 * - finished: every reserved song was played and nothing is waiting (§3.2 "종료 화면")
 */
export type QueuePhase = 'idle' | 'playing' | 'finished';

export interface QueueState {
  /** Increases by one with every accepted change — lets clients detect what they have missed. */
  revision: number;
  phase: QueuePhase;
  /** The song being played now; kept apart from the waiting list (§6 "현재 재생곡과 대기곡 구분"). */
  current: QueueEntry | null;
  /** Waiting songs in play order. */
  items: QueueEntry[];
  settings: QueueSettings;
  /** Counter behind entry ids. */
  nextSeq: number;
}

export type AdvanceReason = 'ended' | 'skip' | 'error';

export type QueueCommand =
  /** Reserve a song. Starts playing right away when nothing is on screen. */
  | { type: 'add'; video: QueueVideo; by: QueueMember; at: number; position?: 'end' | 'next' }
  /**
   * Play this song immediately. The song on screen goes back to the front of the list, so that a
   * mistaken tap loses nothing; `replace` drops it instead (a refused video swapped for another).
   */
  | { type: 'playNow'; video: QueueVideo; by: QueueMember; at: number; replace?: boolean }
  /** Cancel a waiting reservation. */
  | { type: 'remove'; entryId: string }
  /** Move a waiting song to a position (0 = next). */
  | { type: 'move'; entryId: string; toIndex: number }
  /** Priority play: move a waiting song to the front. */
  | { type: 'playNext'; entryId: string }
  /** Play a waiting song now ("대기열 이동"). */
  | { type: 'jump'; entryId: string }
  /**
   * Go to the next song. `currentEntryId` is the song the sender believes is on screen; when it
   * no longer matches, the command is ignored so that two "ended" events never skip a song.
   */
  | { type: 'advance'; reason: AdvanceReason; currentEntryId?: string | null }
  /** Remove every waiting song (the current song keeps playing). */
  | { type: 'clear' }
  | { type: 'updateSettings'; settings: Partial<QueueSettings> }
  /** Fill in a title learned later (a link added without metadata is titled by the player). */
  | { type: 'describe'; videoId: string; title: string; channelTitle?: string; durationSec?: number | null };

export type QueueCommandType = QueueCommand['type'];
