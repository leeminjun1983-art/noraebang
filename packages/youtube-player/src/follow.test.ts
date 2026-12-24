import { describe, expect, it } from 'vitest';
import {
  FOLLOW,
  followStep,
  initialFollowState,
  steadyAgain,
  stopFollowing,
  type FollowInput,
  type FollowState,
} from './follow';

const RATES = [0.5, 0.75, 1, 1.25];
const input = (
  over: {
    now?: number;
    main?: Partial<FollowInput['main']>;
    follower?: Partial<FollowInput['follower']>;
    offsetSec?: number;
  } = {},
): FollowInput => ({
  now: over.now ?? 10_000,
  main: { playing: true, buffering: false, timeSec: 30, rate: 1, ...over.main },
  follower: { status: 'playing', timeSec: 30, durationSec: 200, rate: 1, rates: RATES, ...over.follower },
  offsetSec: over.offsetSec ?? 0,
});
const following = (patch: Partial<FollowState> = {}): FollowState => ({
  ...initialFollowState(),
  following: true,
  requested: 'play',
  seenRunning: true,
  ...patch,
});

describe('choreography video follows the karaoke video [F-M12-14]', () => {
  it('does nothing until the visitor starts the choreography video', () => {
    for (const status of ['cued', 'paused', 'other'] as const) {
      const step = followStep(initialFollowState(), input({ follower: { status, timeSec: 0 } }));
      expect(step.actions).toEqual([]);
      expect(step.state.following).toBe(false);
    }
  });

  it('once started it jumps to where the song is, shifted by the offset', () => {
    const step = followStep(
      initialFollowState(),
      input({ follower: { status: 'playing', timeSec: 0.4 }, offsetSec: 2 }),
    );
    expect(step.state.following).toBe(true);
    expect(step.actions).toEqual([{ type: 'seek', toSec: 32 + FOLLOW.leadSec }]);
  });

  it('pauses with the song and plays again with it', () => {
    const paused = followStep(following(), input({ main: { playing: false } }));
    expect(paused.actions).toEqual([{ type: 'pause' }]);
    const resumed = followStep(paused.state, input({ follower: { status: 'paused' } }));
    expect(resumed.actions).toEqual([{ type: 'play' }]);
    // Right after asking to play, the player still says "paused": that is not the visitor, and
    // the request is not sent again until it has had time to show.
    const stillPaused = followStep(resumed.state, input({ now: 10_200, follower: { status: 'paused' } }));
    expect(stillPaused.state.following).toBe(true);
    expect(stillPaused.actions).toEqual([]);
  });

  it('a late pause of its own is not taken for the visitor, and the visitor pausing both at once is', () => {
    // The song paused and played again before the choreography video showed its pause.
    const paused = followStep(following(), input({ main: { playing: false } }));
    const resumed = followStep(paused.state, input({ now: 10_200 }));
    const late = followStep(resumed.state, input({ now: 10_400, follower: { status: 'paused' } }));
    expect(late.state.following).toBe(true);
    // … and it keeps following long after (the late pause was its own), playing again at once.
    expect(late.actions).toContainEqual({ type: 'play' });
    let state = late.state;
    for (let now = 10_600; now <= 13_000; now += 200) {
      const step = followStep(state, input({ now, follower: { status: now < 11_000 ? 'paused' : 'playing' } }));
      expect(step.state.following).toBe(true);
      state = step.state;
    }
    // The visitor paused the choreography video and the song in the same moment.
    const both = followStep(
      following({ lastPlayAt: 0 }),
      input({ now: 10_000, main: { playing: false }, follower: { status: 'paused' } }),
    );
    expect(both.state.following).toBe(false);
    const later = followStep(both.state, input({ now: 12_000, follower: { status: 'paused' } }));
    expect(later.actions).toEqual([]);
  });

  it('a new shift is applied even when it is small, and a hidden panel stops following', () => {
    const shifted = followStep(steadyAgain(following()), input({ follower: { timeSec: 29.9 } }));
    expect(shifted.actions).toEqual([{ type: 'seek', toSec: 30 + FOLLOW.leadSec }]);
    expect(shifted.state.seeks).toEqual([]);
    const hidden = stopFollowing(following());
    expect(followStep(hidden, input({ follower: { status: 'paused' } })).actions).toEqual([]);
  });

  it('asks again to play only after the first request had time to show', () => {
    const asked = followStep(following({ requested: 'pause' }), input({ follower: { status: 'paused', timeSec: 0 } }));
    expect(asked.actions).toEqual([{ type: 'seek', toSec: 30 }, { type: 'play' }]);
    let state = asked.state;
    for (let now = 10_200; now < 10_000 + FOLLOW.ackMs; now += 200) {
      const step = followStep(state, input({ now, follower: { status: 'paused', timeSec: 0 } }));
      expect(step.actions).toEqual([]);
      state = step.state;
    }
  });

  it('stops following when the visitor pauses the choreography video while the song plays', () => {
    const step = followStep(following(), input({ follower: { status: 'paused' } }));
    expect(step.state.following).toBe(false);
    expect(step.actions).toEqual([]);
  });

  it('follows a jump in the song at once, and small drift only when it lasts', () => {
    expect(followStep(following(), input({ main: { timeSec: 90 } })).actions).toEqual([
      { type: 'seek', toSec: 90 + FOLLOW.leadSec },
    ]);
    expect(followStep(following(), input({ follower: { timeSec: 30.1 } })).actions).toEqual([]);
    const first = followStep(following(), input({ now: 10_000, follower: { timeSec: 30.5 } }));
    expect(first.actions).toEqual([]);
    const later = followStep(
      first.state,
      input({ now: 10_000 + FOLLOW.sustainMs, follower: { timeSec: 30.5 } }),
    );
    expect(later.actions).toEqual([{ type: 'seek', toSec: 30 + FOLLOW.leadSec }]);
  });

  it('does not seek again before the last seek settled, nor while the choreography video loads', () => {
    const seeked = followStep(following(), input({ now: 10_000, main: { timeSec: 90 } }));
    expect(followStep(seeked.state, input({ now: 10_500, main: { timeSec: 95 } })).actions).toEqual([]);
    expect(followStep(following(), input({ follower: { status: 'buffering', timeSec: 0 } })).actions).toEqual(
      [],
    );
  });

  it('gives up correcting when the two cannot be held together, until asked again', () => {
    let state = following();
    let now = 10_000;
    for (let i = 0; i <= FOLLOW.maxSeeks; i += 1) {
      now += FOLLOW.minSeekGapMs;
      state = followStep(state, input({ now, follower: { timeSec: 0 } })).state;
    }
    expect(state.unsteady).toBe(true);
    expect(followStep(state, input({ now: now + 5000, follower: { timeSec: 0 } })).actions).toEqual([]);
    expect(
      followStep(steadyAgain(state), input({ now: now + 5000, follower: { timeSec: 0 } })).actions,
    ).toEqual([{ type: 'seek', toSec: 30 + FOLLOW.leadSec }]);
  });

  it('takes the practice speed when the choreography video offers it', () => {
    expect(
      followStep(following(), input({ main: { rate: 0.75 }, follower: { rate: 1 } })).actions,
    ).toContainEqual({ type: 'rate', rate: 0.75 });
    expect(
      followStep(following(), input({ main: { rate: 0.8 }, follower: { rate: 1 } })).actions.filter(
        (a) => a.type === 'rate',
      ),
    ).toEqual([]);
  });

  it('waits at the start while the song is before the dance, and stops at the end of the choreography video', () => {
    const before = followStep(
      following(),
      input({ main: { timeSec: 1 }, offsetSec: -5, follower: { timeSec: 3 } }),
    );
    expect(before.actions).toEqual([{ type: 'pause' }]);
    // Once it shows paused, the picture is put at the start (a paused video stays paused).
    const placed = followStep(before.state, input({ now: 12_500, main: { timeSec: 1 }, offsetSec: -5, follower: { status: 'paused', timeSec: 3 } }));
    expect(placed.actions).toEqual([{ type: 'seek', toSec: 0 }]);
    // An ended video is not moved while the song stands still: seeking would start it.
    const endedStill = followStep(
      following({ requested: 'pause' }),
      input({ main: { playing: false, timeSec: 199.9 }, follower: { status: 'ended', timeSec: 200 } }),
    );
    expect(endedStill.actions).toEqual([]);
    const after = followStep(following(), input({ main: { timeSec: 199.9 }, follower: { timeSec: 199.8 } }));
    expect(after.actions).toEqual([{ type: 'pause' }]);
    // Ended by itself while the song goes on after a jump back: it is played again from there.
    const ended = followStep(
      following({ requested: 'pause' }),
      input({ main: { timeSec: 50 }, follower: { status: 'ended', timeSec: 200 } }),
    );
    expect(ended.actions).toEqual([{ type: 'seek', toSec: 50 }, { type: 'play' }]);
  });

  it('a video paused while it was still loading is asked to play when its start comes (it stays black otherwise)', () => {
    // The dance starts 1.3 s after the song: both are started by one press, the dance is still loading.
    const early = followStep(initialFollowState(), input({ now: 0, main: { timeSec: 0.2 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } }));
    expect(early.actions).toEqual([{ type: 'pause' }]);
    // YouTube says nothing more about it: it goes on looking as if it were loading.
    const due = followStep(early.state, input({ now: 1200, main: { timeSec: 1.4 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } }));
    expect(due.actions).toEqual([{ type: 'play' }]);
    // Asked once, then it may load in peace.
    const loading = followStep(due.state, input({ now: 1400, main: { timeSec: 1.6 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } }));
    expect(loading.actions).toEqual([]);
    expect(followStep(loading.state, input({ now: 9000, main: { timeSec: 9.2 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } })).actions).toEqual([]);
    // Paused again soon after a play request: the next one waits its turn, it is not forgotten.
    const again = followStep(due.state, input({ now: 1600, main: { playing: false, timeSec: 1.6 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } }));
    const soon = followStep(again.state, input({ now: 1800, main: { timeSec: 1.6 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } }));
    expect(soon.actions).toEqual([]);
    const later = followStep(soon.state, input({ now: 3400, main: { timeSec: 3.2 }, offsetSec: -1.3, follower: { status: 'buffering', timeSec: 0 } }));
    expect(later.actions.map((action) => action.type)).toEqual(['seek', 'play']);
  });

  it('pauses while the karaoke video is loading', () => {
    expect(followStep(following(), input({ main: { buffering: true } })).actions).toEqual([
      { type: 'pause' },
    ]);
  });
});
