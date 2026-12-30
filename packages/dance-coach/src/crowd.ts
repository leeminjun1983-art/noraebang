import { LM, type Landmark } from './scoring';

/**
 * D-218 — one person of a group, followed from beginning to end without asking. The estimator
 * misses most people of a wide picture because each is small in it (two of four on average). So
 * people are looked for in close-up tiles, told apart by where they are heading and by the colours
 * they wear, and the one followed is read from a crop of the picture that holds little else. Pure
 * numbers here, in pixels of the picture; the models run in the admin app.
 */
export interface PersonBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}
/** What someone wears: shares of colours, upper body first, then the legs (COLOURS each). */
export type Look = Float32Array;
export interface SeenPerson {
  box: PersonBox;
  look: Look | null;
}
export interface Tile {
  x: number;
  y: number;
  side: number;
}

/** Colour bins: hue, strength, brightness. */
const BINS = { hue: 6, strength: 4, light: 6 } as const;
const COLOURS = BINS.hue * BINS.strength * BINS.light;

const middleX = (box: PersonBox): number => box.x + box.width / 2;
const middleY = (box: PersonBox): number => box.y + box.height / 2;
const shared = (a: PersonBox, b: PersonBox): number => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const area = (box: PersonBox): number => box.width * box.height;
const overlap = (a: PersonBox, b: PersonBox): number => {
  const both = shared(a, b);
  return both / (area(a) + area(b) - both);
};

/** The colours of a person from the pixels (RGBA) of their box: the middle of its width, chest and legs apart. */
export function lookOf(rgba: ArrayLike<number>, width: number, height: number): Look {
  const out = new Float32Array(COLOURS * 2);
  const parts = [
    { from: 0.18, to: 0.48 },
    { from: 0.52, to: 0.88 },
  ];
  parts.forEach(({ from, to }, part) => {
    let count = 0;
    for (let y = Math.floor(from * height); y < Math.floor(to * height); y += 1) {
      for (let x = Math.floor(0.25 * width); x < Math.ceil(0.75 * width); x += 1) {
        const i = (y * width + x) * 4;
        const [r, g, b] = [rgba[i]! / 255, rgba[i + 1]! / 255, rgba[i + 2]! / 255];
        const max = Math.max(r, g, b);
        const spread = max - Math.min(r, g, b);
        const turn = spread === 0 ? 0 : max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
        const bin = (share: number, bins: number) => Math.min(bins - 1, Math.floor(share * bins));
        out[part * COLOURS + (bin(turn / 6, BINS.hue) * BINS.strength + bin(max === 0 ? 0 : spread / max, BINS.strength)) * BINS.light + bin(max, BINS.light)]! += 1;
        count += 1;
      }
    }
    if (count > 0) for (let i = part * COLOURS; i < (part + 1) * COLOURS; i += 1) out[i]! /= count;
  });
  return out;
}

/** How differently two are dressed: 0 the same, 1 nothing in common. */
export function lookDistance(a: Look, b: Look): number {
  let same = 0;
  for (let i = 0; i < a.length; i += 1) same += Math.sqrt(a[i]! * b[i]!);
  return Math.max(0, 1 - same / 2);
}

/** One box a person, of what several tiles found: one cut by the edge of its tile gives way to the whole one. */
export function mergeBoxes(found: ReadonlyArray<{ box: PersonBox; cut: boolean }>): PersonBox[] {
  const out: PersonBox[] = [];
  for (const { box, cut } of [...found].sort((a, b) => Number(a.cut) - Number(b.cut) || b.box.score - a.box.score)) {
    if (out.some((other) => overlap(box, other) > 0.55 || (cut && shared(box, other) / area(box) > 0.6))) continue;
    out.push(box);
  }
  return out;
}

/** D-240: a picture is compared with the one before it at this size, in shades of grey. */
export const MOVES_PICTURE = { width: 320, height: 180 } as const;
/**
 * D-240, measured on real videos (tests/fixtures/dancer-count.json): within the box of a doll, a poster or a figure on a
 * shelf not one point changes in a fifth of a second; of somebody who dances one in ten at least.
 */
const MOVES = { shade: 20, share: 0.04 } as const;
/** Next to somebody at least twice as high: a reflection far off, or people passing by. */
const FAR_OFF = 0.5;

/**
 * D-240 — how many people dance in the picture: the boxes in which something moved since `before` (both
 * MOVES_PICTURE, greys), without parts of somebody and what is far behind. `boxes` in pixels of a
 * picture of `width` × `height`.
 */
export function dancingIn(boxes: readonly PersonBox[], now: ArrayLike<number>, before: ArrayLike<number>, width: number, height: number): number {
  const kx = MOVES_PICTURE.width / width;
  const ky = MOVES_PICTURE.height / height;
  const moving = boxes.filter((box) => {
    if (boxes.some((other) => other !== box && area(other) > area(box) && shared(box, other) / area(box) > 0.6)) return false;
    let changed = 0;
    let all = 0;
    for (let y = Math.max(0, Math.floor(box.y * ky)); y < Math.min(MOVES_PICTURE.height, (box.y + box.height) * ky); y += 1) {
      for (let x = Math.max(0, Math.floor(box.x * kx)); x < Math.min(MOVES_PICTURE.width, (box.x + box.width) * kx); x += 1) {
        const i = y * MOVES_PICTURE.width + x;
        if (Math.abs(now[i]! - before[i]!) > MOVES.shade) changed += 1;
        all += 1;
      }
    }
    return all > 0 && changed / all >= MOVES.share;
  });
  const tallest = Math.max(0, ...moving.map((box) => box.height));
  return moving.filter((box) => box.height >= tallest * FAR_OFF).length;
}

/** A box touches an edge of its tile that is not the picture's own. */
export const cutByTile = (box: PersonBox, tile: Tile, width: number, height: number): boolean => {
  const near = tile.side * 0.015;
  return (box.x <= tile.x + near && tile.x > 1) || (box.y <= tile.y + near && tile.y > 1) || (box.x + box.width >= tile.x + tile.side - near && tile.x + tile.side < width - 1) || (box.y + box.height >= tile.y + tile.side - near && tile.y + tile.side < height - 1);
};

/** Square tiles side by side; they overlap by half. */
const row = (from: number, to: number, side: number, y: number): Tile[] => {
  const steps = Math.max(1, Math.ceil((to - from) / (side / 2)) - 1);
  return Array.from({ length: steps }, (_, i) => ({ x: from + (steps === 1 ? (to - from - side) / 2 : (i * (to - from - side)) / (steps - 1)), y, side }));
};
const inside = (tile: Tile, width: number, height: number): Tile => {
  const side = Math.min(tile.side, width, height);
  return { side, x: Math.min(width - side, Math.max(0, tile.x)), y: Math.min(height - side, Math.max(0, tile.y)) };
};

/** Where to look for people: the whole picture, near and far. */
export function tilesFor(width: number, height: number): Tile[] {
  const small = height * 0.62;
  return [...row(0, width, Math.min(width, height), 0), ...row(0, width, Math.min(width, small), height * 0.25)].map((tile) => inside(tile, width, height));
}

/** The square of the picture the one followed is read from. */
export const cropFor = (box: PersonBox, grow = 1.35): Tile => {
  const side = Math.max(box.width, box.height) * grow;
  return { x: middleX(box) - side / 2, y: middleY(box) - side / 2, side };
};

/** Points read in a crop, as shares of the whole picture (depth in the picture's own scale, as the estimator gives it). */
export const fromCrop = (points: readonly Landmark[], crop: Tile, width: number, height: number): Landmark[] => points.map((point) => ({ ...point, x: (crop.x + point.x * crop.side) / width, y: (crop.y + point.y * crop.side) / height, z: (point.z * crop.side) / width }));

/** Which of the people read in a crop is the one of the box; -1: none, somebody else's body is in front. */
export function ofBox(people: ReadonlyArray<readonly Landmark[]>, box: PersonBox, width: number, height: number): number {
  let best = -1;
  let bestOff = 0.3;
  people.forEach((points, index) => {
    const at = [LM.shoulderL, LM.shoulderR, LM.hipL, LM.hipR].map((i) => points[i]).filter((point): point is Landmark => point !== undefined);
    if (at.length < 4) return;
    const x = (at.reduce((sum, point) => sum + point.x, 0) / 4) * width;
    const y = (at.reduce((sum, point) => sum + point.y, 0) / 4) * height;
    const seen = points.filter((point) => point.visibility >= 0.3).map((point) => point.y * height);
    const tall = Math.max(...seen) - Math.min(...seen);
    // Somebody half as high or twice as high stands elsewhere.
    if (!(tall > box.height * 0.5) || tall > box.height * 1.4) return;
    // The trunk is a little above the middle of a person.
    const off = Math.hypot((x - middleX(box)) / Math.max(box.width, box.height * 0.35), (y - (box.y + box.height * 0.38)) / box.height);
    if (off < bestOff) {
      best = index;
      bestOff = off;
    }
  });
  return best;
}

/** The one followed, to be known again in another reading of the same video. */
export interface CrowdPerson {
  look: Look | null;
  /** Where they stood when they were chosen: share of the picture. */
  x: number;
}
/** More people than this at once hide each other too often to follow one (first value: five could be followed, seven could not). */
export const CROWD_MAX = 6;

interface Track {
  box: PersonBox;
  look: Look | null;
  speed: { x: number; y: number };
  sec: number;
  /** When it was first seen. */
  from: number;
  /** Pictures it was seen in. */
  seen: number;
}
/** How far from where they were heading someone may be, in heights: this, and more for every second unseen. */
const GATE = 0.35;
const GATE_PER_SEC = 1.6;
const GATE_MAX = 2.5;
/** What clothes weigh against a height of distance. */
const LOOK_WEIGHT = 3;
/** Dressed this differently it is somebody else, wherever they stand. */
const OTHER_LOOK = 0.55;
/** Someone at the same place whose colours changed this much. */
const RELIT = 0.4;
/** Seen in fewer pictures than this somebody is new, and what that weighs. */
const KNOWN = 5;
const LATER = 1;
/** Someone else unseen this long is forgotten. */
const FORGET_SEC = 4;
/** The one followed, unseen this long, is given up for another. */
const LOST_SEC = 5;
/**
 * D-237: dressed this much alike two people are told apart by their places alone, and once they were
 * at the same place nobody can say who is who. (The same clothes are not quite the same in two
 * pictures; a skirt instead of trousers alone makes 0.5.)
 */
const ALIKE = 0.35;
/** At the same place: this near, in heights; one of the two not seen: this near when last seen. */
const MEETS = 0.25;
const HIDES = 0.5;
/** Watched for this long before one is chosen. */
const CHOOSE_AFTER_SEC = 1;

/** Follows everybody near, so that who is behind somebody is not taken for them; one of them is `mine`. */
export class CrowdFollower {
  private tracks: Track[] = [];
  private chosen: Track | null = null;
  private since: number | null = null;
  private person: CrowdPerson | null;
  private others = 0;
  private mixed = 0;
  /** Somebody who could be taken for the one followed is at the same place now. */
  private meeting = false;
  /** Since when the one followed is not seen; null: seen in the last picture. */
  private missing: number | null = null;

  constructor(
    private readonly width: number,
    /** Followed in an earlier reading of the video. */
    before: CrowdPerson | null = null,
  ) {
    this.person = before;
  }

  /** Who is followed; null: nobody was chosen yet. */
  get who(): CrowdPerson | null {
    return this.person;
  }
  /** How often somebody else had to be taken. */
  get changes(): number {
    return this.others;
  }
  /** D-237: how often the one followed may have become another one unnoticed: met by somebody dressed alike. */
  get doubts(): number {
    return this.mixed;
  }

  /** Where the one followed is, or was last seen; null: nobody is chosen yet. */
  get mine(): PersonBox | null {
    return this.chosen?.box ?? null;
  }
  /** Another shot: places say nothing any more, clothes still do. */
  cut(): void {
    if (this.chosen && this.alike(this.chosen).length > 0) this.mixed += 1;
    this.meeting = false;
    this.tracks = this.chosen ? [this.chosen] : [];
    if (this.chosen) this.chosen.sec = Number.NEGATIVE_INFINITY;
    this.since = null;
  }

  /** The index of the one followed among `people`; -1: not seen in this picture. */
  look(sec: number, people: readonly SeenPerson[]): number {
    // The light changed: everybody is of another colour at once, so for this picture only places tell.
    const relit = this.relit(sec, people);
    if (relit) for (const track of this.tracks) track.look = null;
    const pairs: Array<{ track: Track; index: number; cost: number }> = [];
    for (const track of this.tracks) {
      const dt = Math.max(0, sec - track.sec);
      const anywhere = !Number.isFinite(dt);
      const ahead = Math.min(dt, 0.3);
      people.forEach(({ box, look }, index) => {
        const dressed = track.look && look ? lookDistance(track.look, look) : 0.2;
        if (dressed > OTHER_LOOK) return;
        const far = anywhere ? 0 : Math.hypot(middleX(box) - middleX(track.box) - track.speed.x * ahead, middleY(box) - middleY(track.box) - track.speed.y * ahead) / track.box.height;
        // Much smaller at once: a part of somebody behind, unless they went down on the floor.
        const foot = (box.y + box.height - track.box.y - track.box.height) / track.box.height;
        if (dt < 1 && box.height < track.box.height * 0.65 && foot < -0.2) return;
        if (far > Math.min(GATE_MAX, GATE + GATE_PER_SEC * dt)) return;
        // Someone new may be a second box of somebody known, or the one followed come back: they come after.
        const later = track !== this.chosen && (track.seen < KNOWN || (this.chosen !== null && track.from > this.chosen.sec)) ? LATER : 0;
        pairs.push({ track, index, cost: later + far + LOOK_WEIGHT * dressed + 0.5 * Math.abs(Math.log(box.height / track.box.height)) });
      });
    }
    pairs.sort((a, b) => a.cost - b.cost);
    const taken = new Set<number>();
    const placed = new Map<Track, number>();
    for (const { track, index } of pairs) {
      if (taken.has(index) || placed.has(track)) continue;
      taken.add(index);
      placed.set(track, index);
    }
    for (const [track, index] of placed) this.move(track, people[index]!, sec, people);
    this.meet(sec, placed);
    people.forEach((person, index) => {
      // A part of somebody (an arm and a shoulder), or a second box around them, is nobody new.
      const part = [...taken].some((other) => shared(person.box, people[other]!.box) / Math.min(area(person.box), area(people[other]!.box)) > 0.6);
      if (!taken.has(index) && !part) this.tracks.push({ box: person.box, look: person.look, speed: { x: 0, y: 0 }, sec, from: sec, seen: 1 });
    });
    this.tracks = this.tracks.filter((track) => track === this.chosen || sec - track.sec < FORGET_SEC);
    if (people.length > 0) this.since ??= sec;
    // Gone for good (left the stage, or taken for another): somebody else is followed from here.
    if (this.chosen && people.length > 0) this.missing = placed.has(this.chosen) ? null : (this.missing ?? sec);
    if (this.chosen && this.missing !== null && sec - this.missing > LOST_SEC) {
      this.missing = null;
      this.chosen = null;
      this.person = null;
      this.others += 1;
    }
    if (!this.chosen && this.since !== null && sec - this.since >= CHOOSE_AFTER_SEC) {
      this.chosen = this.choose(sec);
      // Known only by what they wear, and somebody else here wears the same.
      if (this.chosen && this.person && this.alike(this.chosen, 1).length > 0) this.mixed += 1;
      if (this.chosen) this.person = { look: this.chosen.look, x: middleX(this.chosen.box) / this.width };
    }
    return this.chosen ? (placed.get(this.chosen) ?? -1) : -1;
  }

  /** Others who could be taken for `one` by their clothes. What is not known yet tells nobody apart. */
  private alike(one: Track, known = KNOWN): Track[] {
    return this.tracks.filter((track) => track !== one && track.seen >= known && (!track.look || !one.look || lookDistance(track.look, one.look) < ALIKE));
  }

  /** D-237: counts each time the one followed is where somebody dressed alike is, or may be. */
  private meet(sec: number, placed: ReadonlyMap<Track, number>): void {
    const mine = this.chosen;
    if (!mine) return;
    const seen = placed.has(mine);
    const meeting = this.alike(mine).some((track) => {
      const far = Math.hypot(middleX(track.box) - middleX(mine.box), middleY(track.box) - middleY(mine.box)) / mine.box.height;
      if (!seen) return Number.isFinite(mine.sec) && far < Math.min(GATE_MAX, HIDES + GATE_PER_SEC * (sec - mine.sec));
      return far < (placed.has(track) ? MEETS : HIDES);
    });
    if (meeting && !this.meeting) this.mixed += 1;
    this.meeting = meeting;
  }

  /** Most of those seen a moment ago, who are where they were, are dressed otherwise now. */
  private relit(sec: number, people: readonly SeenPerson[]): boolean {
    const off = this.tracks.flatMap((track) => {
      if (!track.look || sec - track.sec > 0.5) return [];
      const same = people.filter(({ box }) => overlap(box, track.box) > 0.5 && people.every((other) => other.box === box || shared(other.box, box) / area(box) < 0.15))[0];
      return same?.look ? [lookDistance(track.look, same.look)] : [];
    });
    return off.length > 1 && off.filter((distance) => distance > RELIT).length > off.length * 0.6;
  }

  private move(track: Track, { box, look }: SeenPerson, sec: number, people: readonly SeenPerson[]): void {
    const dt = sec - track.sec;
    track.speed = dt > 0 && dt < 0.5 ? { x: 0.5 * track.speed.x + (0.5 * (middleX(box) - middleX(track.box))) / dt, y: 0.5 * track.speed.y + (0.5 * (middleY(box) - middleY(track.box))) / dt } : { x: 0, y: 0 };
    track.box = box;
    track.sec = sec;
    track.seen += 1;
    // Clothes are learned only while nobody else is in the box.
    const alone = people.every((other) => other.box === box || shared(other.box, box) / area(box) < 0.15);
    if (look && !track.look) track.look = look;
    else if (look && alone) {
      // The first pictures (a stage still lighting up) say little: what is worn is their average.
      const share = Math.max(0.05, 1 / track.seen);
      track.look = track.look!.map((value, i) => (1 - share) * value + share * look[i]!);
    }
  }

  /** The one to follow: near the middle, large, seen all the time, and dressed unlike the others. */
  private choose(sec: number): Track | null {
    const here = this.tracks.filter((track) => sec - track.sec < 0.3);
    const most = Math.max(1, ...here.map((track) => track.seen));
    const tallest = Math.max(1, ...here.map((track) => track.box.height));
    let best: Track | null = null;
    let bestWorth = Number.NEGATIVE_INFINITY;
    for (const track of here) {
      const unlike = Math.min(0.4, ...here.filter((other) => other !== track).map((other) => (track.look && other.look ? lookDistance(track.look, other.look) : 0)));
      // Chosen before: the one dressed the same, and standing there.
      const known = this.person ? 4 * (this.person.look && track.look ? lookDistance(this.person.look, track.look) : 0) + Math.abs(middleX(track.box) / this.width - this.person.x) : 0;
      const worth = -known + track.seen / most + track.box.height / tallest - 2 * Math.abs(middleX(track.box) / this.width - 0.5) + unlike;
      if (worth > bestWorth) {
        best = track;
        bestWorth = worth;
      }
    }
    return best;
  }

  /** For a test: follows the one nearest to this place. */
  follow(at: { x: number; y: number }): void {
    this.chosen = this.tracks.reduce<Track | null>((best, track) => (!best || Math.hypot(middleX(track.box) - at.x, middleY(track.box) - at.y) < Math.hypot(middleX(best.box) - at.x, middleY(best.box) - at.y) ? track : best), null);
  }
}
