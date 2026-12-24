/**
 * Keeps a second player (the choreography video, D-095) in step with the karaoke player. Pure:
 * it is given what both players report and answers what to ask of the second one. The visitor
 * starts the second player with its own play button; from then on it follows play, pause, seek
 * and speed of the karaoke video. Pausing it with its own controls stops the following until the
 * visitor plays it again.
 */

export type FollowerStatus = 'playing' | 'paused' | 'buffering' | 'ended' | 'cued' | 'other';

export interface FollowInput {
  /** Milliseconds, any monotonic clock. */
  now: number;
  main: { playing: boolean; buffering: boolean; timeSec: number; rate: number };
  follower: {
    status: FollowerStatus;
    timeSec: number;
    durationSec: number;
    rate: number;
    rates: readonly number[];
  };
  /** Seconds the choreography video is ahead of the karaoke video (its intro may be longer). */
  offsetSec: number;
}

export type FollowAction =
  { type: 'play' } | { type: 'pause' } | { type: 'seek'; toSec: number } | { type: 'rate'; rate: number };

export interface FollowState {
  /** The visitor started the second player; it follows until they pause it themselves. */
  following: boolean;
  /** What this module last asked for, to tell its own pause from the visitor's. */
  requested: 'play' | 'pause' | null;
  /** The second player has run since the last play request (a pause before that is just the start). */
  seenRunning: boolean;
  lastSeekAt: number;
  /** Since when the drift has been above the small threshold (null = it is not). */
  driftSince: number | null;
  /** Times of recent corrective seeks; too many in a row means the two cannot be held together. */
  seeks: number[];
  /** Corrections stopped because they did not hold (slow network, an advert …). */
  unsteady: boolean;
  /** When this module last asked to play; the player may answer late. */
  lastPlayAt: number;
  /** When this module asked to pause and the player has not shown it yet (null = nothing pending). */
  pausePending: number | null;
  /** The visitor changed the shift: put the picture where the song is, however small the move. */
  realign: boolean;
}

export const FOLLOW = {
  /** Drift that is left alone (seconds). */
  ignoreSec: 0.15,
  /** Drift corrected when it lasts `sustainMs`. */
  smallSec: 0.35,
  sustainMs: 600,
  /** Drift corrected at once. */
  largeSec: 1,
  /** No corrective seek sooner than this after the previous one. */
  minSeekGapMs: 1500,
  /** A seek lands a little ahead while playing: the player needs a moment to resume. */
  leadSec: 0.12,
  /** More corrective seeks than this within `unsteadyWindowMs` stop the corrections. */
  maxSeeks: 5,
  unsteadyWindowMs: 20_000,
  /** How long a play or pause request may take to show; until then the player is not asked again. */
  ackMs: 2000,
  /** Drift that a new shift chosen by the visitor still moves. */
  realignSec: 0.05,
} as const;

export function initialFollowState(): FollowState {
  return {
    following: false,
    requested: null,
    seenRunning: false,
    lastSeekAt: -Infinity,
    driftSince: null,
    seeks: [],
    unsteady: false,
    lastPlayAt: -Infinity,
    pausePending: null,
    realign: false,
  };
}

/** One step: the next state and what to ask of the second player. */
export function followStep(
  state: FollowState,
  input: FollowInput,
): { state: FollowState; actions: FollowAction[] } {
  const { main, follower, now } = input;
  const actions: FollowAction[] = [];
  let next: FollowState = state;
  const update = (patch: Partial<FollowState>) => {
    next = { ...next, ...patch };
  };

  if (!state.following) {
    // The visitor pressed play on the choreography video: start following right away.
    if (follower.status === 'playing' || follower.status === 'buffering') {
      update({
        following: true,
        requested: 'play',
        seenRunning: true,
        driftSince: null,
        seeks: [],
        unsteady: false,
      });
    } else return { state, actions };
  } else if (follower.status === 'paused' && state.pausePending !== null) {
    // Our own pause has shown (perhaps late, after the song went on): not the visitor. A play
    // asked for in the meantime came too early, so it may be asked again right away.
    update({ pausePending: null, lastPlayAt: state.lastPlayAt > state.pausePending ? -Infinity : state.lastPlayAt });
  } else if (
    follower.status === 'paused' &&
    state.requested === 'play' &&
    state.seenRunning &&
    now - state.lastPlayAt >= FOLLOW.ackMs
  ) {
    // Paused although this module asked it to play (and not just now), with no pause of its own
    // on the way: the visitor stopped it, also when they paused the song in the same moment.
    return { state: { ...next, following: false, requested: null, driftSince: null }, actions };
  }
  // A pause that never shows (the player skipped it) is forgotten after a while.
  if (next.pausePending !== null && now - next.pausePending >= 2 * FOLLOW.ackMs) update({ pausePending: null });

  const target = main.timeSec + input.offsetSec;
  const duration = follower.durationSec > 0 ? follower.durationSec : null;
  const outOfRange = target < 0 || (duration !== null && target >= duration - 0.3);
  const shouldPlay = main.playing && !main.buffering && !outOfRange;

  // Speed: the karaoke video's practice speed, when the second player offers it.
  if (follower.rate !== main.rate && follower.rates.includes(main.rate))
    actions.push({ type: 'rate', rate: main.rate });

  // A video this module paused while it was still loading stays black and keeps saying "loading"
  // (YouTube reports it as not started): it does not run until it is asked to play again.
  const held = follower.status === 'buffering' && state.requested === 'pause';
  const running = !held && (follower.status === 'playing' || follower.status === 'buffering');
  if (running && !next.seenRunning) update({ seenRunning: true });
  if (shouldPlay && !running) {
    // A play request is on its way: wait for it instead of asking (and seeking) again.
    if (now - next.lastPlayAt < FOLLOW.ackMs) {
      // Paused while loading: still to be asked, once the wait is over.
      if (!held) update({ requested: 'play' });
      return { state: next, actions };
    }
    const off = Math.abs(follower.timeSec - target);
    if (follower.status === 'ended' || off > FOLLOW.ignoreSec || (state.realign && off > FOLLOW.realignSec)) {
      actions.push({ type: 'seek', toSec: Math.max(0, target) });
      update({ lastSeekAt: now });
    }
    actions.push({ type: 'play' });
    update({ requested: 'play', seenRunning: false, driftSince: null, lastPlayAt: now, realign: false });
    return { state: next, actions };
  }
  if (!shouldPlay) {
    if ((running || held) && !(next.pausePending !== null && now - next.pausePending < FOLLOW.ackMs)) {
      actions.push({ type: 'pause' });
      update({ pausePending: now });
    }
    update({ requested: 'pause', driftSince: null });
    // While both stand still, the picture is put where the song is. Only a paused player is
    // moved: seeking an ended or only cued video would start it.
    const where = Math.max(0, duration !== null ? Math.min(target, duration - 0.5) : target);
    const off = Math.abs(follower.timeSec - where);
    if (
      follower.status === 'paused' &&
      !main.buffering &&
      (off > FOLLOW.smallSec || (state.realign && off > FOLLOW.realignSec)) &&
      (state.realign || now - state.lastSeekAt >= FOLLOW.minSeekGapMs)
    ) {
      actions.push({ type: 'seek', toSec: where });
      update({ lastSeekAt: now, realign: false });
    }
    return { state: next, actions };
  }

  // Both play: correct the drift, but never while the second player is still loading.
  update({ requested: 'play' });
  if (follower.status === 'buffering' || state.unsteady) return { state: next, actions };
  const drift = Math.abs(follower.timeSec - target);
  if (state.realign) {
    // A shift the visitor chose is applied at once and does not count as a correction.
    if (drift > FOLLOW.realignSec) {
      actions.push({ type: 'seek', toSec: target + FOLLOW.leadSec * main.rate });
      update({ lastSeekAt: now });
    }
    update({ realign: false, driftSince: null });
    return { state: next, actions };
  }
  if (drift <= FOLLOW.ignoreSec) {
    update({ driftSince: null });
    return { state: next, actions };
  }
  const since = state.driftSince ?? now;
  const due = drift > FOLLOW.largeSec || (drift > FOLLOW.smallSec && now - since >= FOLLOW.sustainMs);
  if (!due || now - state.lastSeekAt < FOLLOW.minSeekGapMs) {
    update({ driftSince: drift > FOLLOW.smallSec ? since : null });
    return { state: next, actions };
  }
  const seeks = [...state.seeks.filter((at) => now - at < FOLLOW.unsteadyWindowMs), now];
  if (seeks.length > FOLLOW.maxSeeks) {
    update({ unsteady: true, seeks, driftSince: null });
    return { state: next, actions };
  }
  actions.push({ type: 'seek', toSec: target + FOLLOW.leadSec * main.rate });
  update({ lastSeekAt: now, seeks, driftSince: null });
  return { state: next, actions };
}

/** Corrections start again (a new song, another video, a new shift chosen by the visitor). */
export function steadyAgain(state: FollowState): FollowState {
  return { ...state, unsteady: false, seeks: [], driftSince: null, lastSeekAt: -Infinity, realign: true };
}

/** The panel was hidden (another tab on a phone): pause and stop following until played again. */
export function stopFollowing(state: FollowState): FollowState {
  return { ...state, following: false, requested: null, driftSince: null };
}
