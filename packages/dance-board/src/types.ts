import type { LearnedDance, LearnedQuality, ScanChecks } from '@gk/dance-coach';

/**
 * Shapes of the operator API for learned choreography (apps/server/src/services/dance-learned.ts
 * and dance-learn-queue.ts), as the admin screen reads them.
 */

/** D-105 — why the visitors' list shows a learned song's ordinary backing track or not. */
export interface ListingCheck {
  songVideoId: string;
  version: string | null;
  standardVideoId: string | null;
  reason: string;
}

export interface LearnedSummary {
  /** The dance video it was learned from (D-101: every noraebang video that finds it uses it). */
  danceVideoId: string;
  title: string;
  seconds: number;
  coverage: number;
  learnedAt: string;
  /** D-105: how steady the learning was (null: learned before it was measured). */
  quality: LearnedQuality | null;
  /** D-116: videos learned into this dance from its own channel (itself included) and from other channels. */
  sameChannel?: number;
  otherChannels?: number;
  /** D-116: merged into this learned dance video ('' when not): kept only as a source, not listed. */
  mergedInto?: string;
  /** D-116: the last comparison with another learned dance of the song. */
  compare?: LearnedCompareView | null;
  /** D-157: how often this video was scanned, since when, and what the song's videos say together. */
  scans?: number;
  firstLearnedAt?: string;
  votes?: LearnedVotesView | null;
}

/** D-157 — what the scanned videos of a song say together of one dance. */
export interface LearnedVotesView {
  scanned: number;
  videos: number;
  corrected: number;
  split: number;
  pending: boolean;
}

/** D-116 — a comparison with another learned dance of the same song. */
export interface LearnedCompareView {
  withVideoId: string;
  agree: boolean;
  offsetSec: number;
  mirrored: boolean;
  overlap: number;
  median: number;
  p90: number;
}

/** D-116 — what saving a dance video did to the song's learned dances (PUT /api/admin/dance/learned/:id). */
export interface LearnedUpgradeView {
  status: 'alone' | 'merged' | 'base' | 'different';
  baseVideoId: string;
  compare: LearnedCompareView | null;
}

/** A noraebang video linked to a learned dance video (D-110, D-111). */
export interface SongLinkView {
  songVideoId: string;
  auto: boolean;
  title: string;
  offsetSec?: number;
  /** D-113: the operator checked where the moves start; only then is it shown to visitors. */
  timingConfirmed?: boolean;
  /** D-181: wait: finished by the program, to be looked at; back: taken from visitors by the operator; scan: turned down, to be scanned again; poor: that was not better. */
  review?: '' | 'wait' | 'back' | 'scan' | 'poor';
}

/** D-110 — a noraebang song the dance video's title names (GET /api/admin/dance/song-match). */
export interface SongMatch {
  songTitle: string;
  artist: string;
  score: number;
  artistFound: boolean;
  videos: Array<{ videoId: string; title: string; channelTitle: string }>;
}

/** A dance video found for a song (GET /api/dance/video, D-095). */
export interface Candidate {
  videoId: string;
  title: string;
  channelTitle: string;
}

/** D-102 — a song to learn next. */
export interface LearnQueueItem {
  songVideoId: string;
  danceVideoId: string;
  title: string;
  plays: number;
  priority: boolean;
  /** D-107: every dance video of the song not tried yet, this one first. */
  candidates?: Array<{ videoId: string; title: string; solo: boolean }>;
  /** D-113: pasted by the operator or uploaded by a registered dance channel. */
  inbox?: boolean;
}
export interface LearnQueue {
  items: LearnQueueItem[];
  notLookedUp: string[];
}

export type AttemptReason = 'low_coverage' | 'unsteady' | 'camera_cuts' | 'no_dancer' | 'unplayable' | 'too_long' | 'operator' | 'not_solo' | 'body_hidden' | 'dancer_size' | 'low_score' | 'excluded';
export interface LearnAttempt {
  danceVideoId: string;
  songVideoId: string;
  title: string;
  status: 'review' | 'skipped';
  reason: AttemptReason;
  coverage: number;
  triedAt: string;
  /** D-135: the check sheet of the video, when it was looked at or scanned (absent before D-135). */
  checks?: ScanChecks | null;
}

/** How one dance video went. */
export type LearnOutcome = { kind: 'done'; dance: LearnedDance | null } | { kind: 'unplayable' } | { kind: 'too_long' } | { kind: 'crowded' /** D-218: too many people at once to follow one. */ } | { kind: 'stopped'; /** D-189: how far the video was read; kept to go on from there. */ seconds?: number; /** D-189: what the whole readings before the stop came to. */ best?: LearnOutcome | null };

/** What learning shows while it reads a video. */
export interface LearnProgress {
  seconds: number;
  frames: number;
  people: number;
  rate: number;
  hidden: boolean;
  /** D-135: the check sheet so far (people, body, size, light, angle, clothes, picture, cuts). */
  checks?: ScanChecks | null;
}

/** D-113 — a dance video pasted or uploaded by a registered dance channel (GET /api/admin/dance/inbox). */
export interface InboxItem {
  danceVideoId: string;
  source: 'link' | 'channel';
  channelId: string;
  title: string;
  songVideoId: string;
  songTitle: string;
  status: 'ready' | 'no_song' | 'skipped';
  reason: string;
  addedAt: string;
}

/** D-113 — a registered channel of one person dancing songs. */
export interface DanceChannel {
  channelId: string;
  title: string;
  addedAt: string;
  checkedAt: string | null;
  lastError: string;
  counts: Record<InboxItem['status'], number>;
}

/** D-113 — what became of pasted links or a channel's videos. */
export interface InboxIntake {
  added: number;
  ready: number;
  noSong: number;
  skipped: number;
  known: number;
  missing: number;
}
