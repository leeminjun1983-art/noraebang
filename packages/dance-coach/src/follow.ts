import { clearPerson } from './checks';
import { LEARNED_FPS } from './learned';
import { LM, type Landmark } from './scoring';

/**
 * D-160 — following the one person the operator pressed, in a video of several. MediaPipe gives
 * the people of each picture in no fixed order, so the person is told by where they are: nearest to
 * where they were heading. Where that cannot tell (the start, a camera cut, out of sight, two who
 * covered each other) the operator is asked instead of guessing. Places are shares of the picture.
 */

/** Unseen for this long: lost, and asked for. */
const LOST_SEC = 0.5;
/** Someone has to be clearly seen for this long before it is asked (a cut may blend two shots). */
const ASK_AFTER_SEC = 0.3;
/** "Not in this scene": asked again after a cut, or after this long. */
const ABSENT_SEC = 8;
/** How far from the expected place a person may be, in torso lengths: this, and more for every second since. */
const GATE = 0.35;
const GATE_PER_SEC = 5;
const GATE_MAX = 1.5;
/** Hips closer than this (torso lengths) cover each other; further apart than the second they are told apart again. */
const TOUCH = 0.6;
const APART = 1;
/** Someone this much smaller or larger stands in another row and is not taken for the other. */
const SAME_SIZE = 0.8;
/** One of two who covered each other may stay out of sight: asked after this long all the same. */
const COVERED_SEC = 1.5;
/** A picture read this close to one of an earlier pass shows the same moment. */
const SAME_MOMENT_SEC = 0.15;

export type AskReason = 'start' | 'cut' | 'lost' | 'crossed';
/** The person pressed (index into the people of that picture), not in this scene, or: go on without asking. */
export type FollowAnswer = { person: number } | 'absent' | 'auto';
/** What to do with a picture: read this person, read nobody, or stop the video and ask. */
export type FollowStep = { person: number; ask?: undefined } | { person: -1; ask: AskReason; suggested: number };

interface Place {
  x: number;
  y: number;
  torso: number;
}

/** Where the person was, picture by picture, so that a slower pass over the same video need not ask again. */
export class FollowTrack {
  readonly places = new Map<number, Place | null>();
  /** The operator does not want to be asked any more. */
  auto = false;
  /** Times the operator pressed a person. */
  picks = 0;

  set(sec: number, place: Place | null): void {
    this.places.set(Math.round(sec * LEARNED_FPS), place);
  }
  dropFrom(sec: number): void {
    const from = Math.round(sec * LEARNED_FPS);
    for (const key of [...this.places.keys()]) if (key >= from) this.places.delete(key);
  }
}

/** What `places` say of a moment (undefined: nothing). */
function placeAt(places: ReadonlyMap<number, Place | null>, sec: number): Place | null | undefined {
  const slot = Math.round(sec * LEARNED_FPS);
  for (let d = 0; d <= Math.round(SAME_MOMENT_SEC * LEARNED_FPS); d += 1) {
    for (const key of [slot - d, slot + d]) if (places.has(key)) return places.get(key);
  }
  return undefined;
}

const middle = (a: Landmark, b: Landmark) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
function placeOf(points: readonly Landmark[], aspect: number): Place | null {
  const [hl, hr, sl, sr] = [points[LM.hipL], points[LM.hipR], points[LM.shoulderL], points[LM.shoulderR]];
  if (!hl || !hr || !sl || !sr) return null;
  const hip = middle(hl, hr);
  const chest = middle(sl, sr);
  const torso = Math.hypot((chest.x - hip.x) * aspect, chest.y - hip.y);
  return torso > 1e-3 ? { ...hip, torso } : null;
}

export class PersonFollower {
  /** What the passes before this one found (not this one: a moment ago is not the same moment). */
  private readonly before: Map<number, Place | null>;
  private last: (Place & { sec: number }) | null = null;
  private speed = { x: 0, y: 0 };
  private askable: number | null = null;
  private reason: AskReason = 'start';
  private absentUntil = Number.NEGATIVE_INFINITY;
  /** Two covered each other: since when, when last, and how many people were seen then. */
  private touch: { since: number; last: number; people: number } | null = null;
  private asked: { sec: number; places: Array<Place | null>; suggested: number; since: number | null } | null = null;

  constructor(
    private readonly track: FollowTrack,
    private readonly aspect: number,
  ) {
    this.before = new Map(track.places);
  }

  private distance(a: { x: number; y: number }, b: { x: number; y: number }, torso: number): number {
    return Math.hypot((a.x - b.x) * this.aspect, a.y - b.y) / torso;
  }
  private keep(sec: number, place: Place): void {
    const dt = this.last ? sec - this.last.sec : 0;
    if (this.last && dt > 0 && dt <= LOST_SEC) {
      this.speed = { x: 0.5 * this.speed.x + (0.5 * (place.x - this.last.x)) / dt, y: 0.5 * this.speed.y + (0.5 * (place.y - this.last.y)) / dt };
    } else this.speed = { x: 0, y: 0 };
    this.last = { ...place, sec };
    this.askable = null;
    this.track.set(sec, place);
  }
  private forget(reason: AskReason): void {
    this.last = null;
    this.touch = null;
    this.askable = null;
    this.reason = reason;
  }
  private nearest(places: ReadonlyArray<Place | null>, to: { x: number; y: number }, torso: number, gate: number): number {
    let best = -1;
    let bestCost = gate;
    places.forEach((place, index) => {
      if (!place) return;
      const cost = this.distance(place, to, torso) + 0.5 * Math.abs(Math.log(place.torso / torso));
      if (cost < bestCost) {
        best = index;
        bestCost = cost;
      }
    });
    return best;
  }

  look(sec: number, people: ReadonlyArray<readonly Landmark[]>, cut = false): FollowStep {
    const places = people.map((points) => placeOf(points, this.aspect));
    if (cut) {
      this.forget('cut');
      this.absentUntil = Number.NEGATIVE_INFINITY;
    }
    // An earlier pass over the same moment knows.
    const known = placeAt(this.before, sec);
    if (known !== undefined) {
      const person = known ? this.nearest(places, known, known.torso, 0.8) : -1;
      if (person >= 0) {
        this.touch = null;
        this.keep(sec, places[person]!);
      } else if (!known) this.forget('lost');
      return { person };
    }

    const last = this.last;
    if (last) {
      const dt = Math.max(0, sec - last.sec);
      const ahead = { x: last.x + this.speed.x * Math.min(dt, 0.2), y: last.y + this.speed.y * Math.min(dt, 0.2) };
      const person = this.nearest(places, ahead, last.torso, Math.min(GATE_MAX, GATE + GATE_PER_SEC * dt));
      if (person < 0) {
        if (dt < LOST_SEC) return { person: -1 };
        const since = this.touch?.since ?? null;
        const place = last;
        this.forget('lost');
        return this.waitOrAsk(sec, people, places, place, since);
      }
      const mine = places[person]!;
      this.keep(sec, mine);
      const others = places.flatMap((place, index) => {
        if (!place || index === person) return [];
        const size = place.torso / mine.torso;
        return size > SAME_SIZE && size < 1 / SAME_SIZE ? [this.distance(place, mine, mine.torso)] : [];
      });
      const near = Math.min(Infinity, ...others);
      if (near < TOUCH) this.touch = { since: this.touch?.since ?? sec, last: sec, people: Math.max(people.length, this.touch?.people ?? 0) };
      else if (this.touch && near > APART && (people.length >= this.touch.people || sec - this.touch.last > COVERED_SEC)) {
        const { since } = this.touch;
        this.touch = null;
        // Alone in the picture, or not to be asked: gone on with.
        if (!this.track.auto && people.filter(clearPerson).length > 1) return this.ask(sec, places, 'crossed', person, since);
      }
      return { person };
    }
    return this.waitOrAsk(sec, people, places, null, null);
  }

  private waitOrAsk(sec: number, people: ReadonlyArray<readonly Landmark[]>, places: Array<Place | null>, from: Place | null, since: number | null): FollowStep {
    if (!people.some((points, index) => places[index] && clearPerson(points))) {
      this.askable = null;
      return { person: -1 };
    }
    if (sec < this.absentUntil) return { person: -1 };
    this.askable ??= sec;
    if (sec - this.askable < ASK_AFTER_SEC && !from) return { person: -1 };
    const suggested = this.guess(people, places, from);
    if (this.track.auto) {
      this.keep(sec, places[suggested]!);
      return { person: suggested };
    }
    return this.ask(sec, places, this.reason, suggested, since);
  }
  /** Nobody to ask: the one nearest to where the person was, or to the middle of the picture. */
  private guess(people: ReadonlyArray<readonly Landmark[]>, places: Array<Place | null>, from: Place | null): number {
    let best = -1;
    let bestDistance = Infinity;
    places.forEach((place, index) => {
      if (!place || !clearPerson(people[index]!)) return;
      const distance = from ? this.distance(place, from, 1) : Math.abs(place.x - 0.5);
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  }
  private ask(sec: number, places: Array<Place | null>, reason: AskReason, suggested: number, since: number | null): FollowStep {
    this.asked = { sec, places, suggested, since };
    return { person: -1, ask: reason, suggested };
  }

  /**
   * The operator's answer to the last question. `person`: whom to read in that picture (-1: nobody);
   * `dropFrom`: another one was followed since then by mistake: what was read from there on goes.
   */
  answer(answer: FollowAnswer): { person: number; dropFrom: number | null } {
    const asked = this.asked;
    this.asked = null;
    if (!asked) return { person: -1, dropFrom: null };
    if (answer === 'auto') this.track.auto = true;
    const person = answer === 'absent' ? -1 : answer === 'auto' ? asked.suggested : answer.person;
    const place = asked.places[person] ?? null;
    const dropFrom = asked.since !== null && person !== asked.suggested ? asked.since : null;
    if (dropFrom !== null) this.track.dropFrom(dropFrom);
    if (!place) {
      this.forget('lost');
      this.absentUntil = asked.sec + ABSENT_SEC;
      this.track.set(asked.sec, null);
      return { person: -1, dropFrom };
    }
    if (answer !== 'auto') this.track.picks += 1;
    this.absentUntil = Number.NEGATIVE_INFINITY;
    if (person !== asked.suggested) this.last = null;
    this.keep(asked.sec, place);
    return { person, dropFrom };
  }
}
