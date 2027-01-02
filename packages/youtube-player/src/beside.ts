/**
 * D-262 — the song on a phone beside the silent picture on the screen of the room. Pure, like
 * `follow.ts`, but for a player that is heard: a jump is a hole in the song, so it waits until
 * several readings agree, learns how much a jump costs this phone, and after a few jumps leaves
 * small differences alone.
 */
export const BESIDE = {
  /** Difference that is corrected when the last readings agree on it (seconds). */
  allowSec: 0.2,
  /** The same once corrections did not help, so that the song is not cut again and again. */
  tiredSec: 0.6,
  tiredMs: 15_000,
  /** A change chosen by the singer is followed down to this. */
  exactSec: 0.04,
  readings: 3,
  /** The player needs this long after a jump or a start before its time can be believed. */
  settleMs: 2500,
  maxJumps: 3,
  jumpsWithinMs: 60_000,
  /** A play request is not repeated sooner. */
  askAgainMs: 2000,
  maxLeadSec: 1.5,
} as const;

export interface BesideInput {
  now: number;
  /** What the screen plays; `waiting`: it is loading, which the phone does not repeat. */
  song: { state: 'playing' | 'waiting' | 'stopped'; timeSec: number };
  player: { state: 'playing' | 'waiting' | 'stopped' | 'ended'; timeSec: number; durationSec: number };
  /** Seconds the song on the phone is ahead of the picture. */
  shiftSec: number;
  /** True once for every new answer of the screen: only then is there something new to compare. */
  fresh: boolean;
}
export type BesideAction = { type: 'play' } | { type: 'pause' } | { type: 'seek'; toSec: number };

export interface BesideKeeper {
  step: (input: BesideInput) => BesideAction[];
  /** The singer moved the song against the picture. */
  moved: () => void;
}

export function createBesideKeeper(): BesideKeeper {
  let differences: number[] = [];
  let lead = 0.15;
  let movedAt = -Infinity;
  let askedAt = -Infinity;
  let jumps: number[] = [];
  let exact = false;

  const jump = (now: number, toSec: number): BesideAction => {
    movedAt = now;
    differences = [];
    return { type: 'seek', toSec: Math.max(0, toSec) };
  };

  return {
    moved: () => {
      exact = true;
      jumps = [];
      differences = [];
    },
    step: ({ now, song, player, shiftSec, fresh }) => {
      const target = song.timeSec + shiftSec;
      if (song.state === 'stopped') {
        differences = [];
        askedAt = -Infinity;
        return player.state === 'playing' ? [{ type: 'pause' }] : [];
      }
      if (song.state === 'waiting' || player.state === 'waiting') return [];
      if (player.state !== 'playing') {
        // The song is at its end here a moment before or after the screen: nothing to start again.
        if (player.durationSec > 0 && target > player.durationSec - 2) return [];
        if (now - askedAt < BESIDE.askAgainMs) return [];
        askedAt = now;
        return [jump(now, target + lead), { type: 'play' }];
      }
      if (!fresh || now - movedAt < BESIDE.settleMs) return [];
      differences = [...differences, player.timeSec - target].slice(-BESIDE.readings);
      if (differences.length < BESIDE.readings) return [];
      const middle = [...differences].sort((a, b) => a - b)[Math.floor(BESIDE.readings / 2)]!;
      jumps = jumps.filter((at) => now - at < BESIDE.jumpsWithinMs);
      const tired = jumps.length >= BESIDE.maxJumps;
      const allowed = exact ? BESIDE.exactSec : tired ? BESIDE.tiredSec : BESIDE.allowSec;
      if (Math.abs(middle) <= allowed || (tired && now - movedAt < BESIDE.tiredMs)) {
        exact = false;
        return [];
      }
      // What is left after a jump is what the jump itself cost.
      if (!exact && !tired && Math.abs(middle) < 1) lead = Math.min(BESIDE.maxLeadSec, Math.max(0, lead - middle));
      exact = false;
      jumps.push(now);
      return [jump(now, target + lead)];
    },
  };
}
