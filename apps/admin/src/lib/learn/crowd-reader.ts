import { CROWD_MAX, CrowdFollower, cropFor, lookOf, ofBox, type CrowdPerson, type Landmark, type Look, type PersonBox } from '@gk/dance-coach';
import type { CrowdEngine } from '../learn-capture';

/** People are looked for this often (seconds of the video); in between the one followed is read where they were last. */
const FIND_SEC = 0.2;
/** How long a video is watched before it is given up for too many people (seconds in which people were seen). */
const COUNT_SEC = 10;
const LOOK_PX = { width: 32, height: 64 } as const;

/** D-218 — reads one person of a group, picture by picture (see CrowdFollower). Nothing of a picture is kept. */
export class CrowdReader {
  private follower: CrowdFollower | null = null;
  private size = { width: 0, height: 0 };
  private box: PersonBox | null = null;
  private foundAt = Number.NEGATIVE_INFINITY;
  private changed = 0;
  private doubted = 0;
  private readonly counts: number[] = [];
  private canvas: HTMLCanvasElement | null = null;

  constructor(
    private readonly engine: CrowdEngine,
    private before: CrowdPerson | null = null,
  ) {}

  /** Who is followed, for the next reading of the same video. */
  get who(): CrowdPerson | null {
    return this.follower?.who ?? this.before;
  }
  get changes(): number {
    return this.changed + (this.follower?.changes ?? 0);
  }
  /** D-237: how often it may have become another one unnoticed. */
  get doubts(): number {
    return this.doubted + (this.follower?.doubts ?? 0);
  }
  /** People seen at once, as a rule. */
  get people(): number {
    return [...this.counts].sort((a, b) => a - b)[Math.floor(this.counts.length / 2)] ?? 0;
  }
  get tooMany(): boolean {
    return this.counts.length * FIND_SEC >= COUNT_SEC && this.people > CROWD_MAX;
  }

  /** The points of the one followed; null: not seen in this picture. */
  read(picture: HTMLCanvasElement, sec: number, cut: boolean): Landmark[] | null {
    const { width, height } = picture;
    if (!this.follower || width !== this.size.width || height !== this.size.height) {
      // The window was made larger or smaller: known again by the clothes.
      this.changed = this.changes;
      this.doubted = this.doubts;
      this.before = this.who;
      this.follower = new CrowdFollower(width, this.before);
      this.size = { width, height };
      this.box = null;
      this.foundAt = Number.NEGATIVE_INFINITY;
    }
    if (cut) this.follower.cut();
    if (cut || sec < this.foundAt || sec - this.foundAt >= FIND_SEC - 0.01) {
      this.foundAt = sec;
      const boxes = this.engine.find(picture);
      if (boxes.length > 0) this.counts.push(boxes.length);
      const index = this.follower.look(sec, boxes.map((box) => ({ box, look: this.lookAt(picture, box) })));
      this.box = boxes[index] ?? null;
    }
    const box = this.box;
    if (!box) return null;
    const mine = (people: Landmark[][]) => people[ofBox(people, box, width, height)];
    // Somebody close by was read instead: once more without them.
    const points = mine(this.engine.read(picture, cropFor(box))) ?? mine(this.engine.read(picture, cropFor(box), box)) ?? null;
    if (points) {
      // Until people are looked for again the box goes with the body.
      const trunk = [11, 12, 23, 24].map((i) => points[i]!);
      this.box = { ...box, x: (trunk.reduce((sum, point) => sum + point.x, 0) / 4) * width - box.width / 2, y: (trunk.reduce((sum, point) => sum + point.y, 0) / 4) * height - box.height * 0.38 };
    }
    return points;
  }

  private lookAt(picture: HTMLCanvasElement, box: PersonBox): Look | null {
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = LOOK_PX.width;
      this.canvas.height = LOOK_PX.height;
    }
    const context = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(picture, box.x, box.y, box.width, box.height, 0, 0, LOOK_PX.width, LOOK_PX.height);
    return lookOf(context.getImageData(0, 0, LOOK_PX.width, LOOK_PX.height).data, LOOK_PX.width, LOOK_PX.height);
  }
}
