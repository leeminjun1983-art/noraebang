import { STANCE, mirrorRig, solvePose, type RigState } from '@gk/dance-coach';
import { BASIC_CHARACTER, type CharacterSpec } from './definitions';
import { buildFigure } from './figure';
import { shadowUnder } from './shadow';
import { DEFAULT_RENDER_OPTIONS, type CharacterRenderer, type Companion, type Place, type RenderOptions } from './renderer';

/**
 * M13 — the stage a character dances on. It owns the view and keeps something on screen when
 * things go wrong (work order §15 "로딩 실패 시 기본 캐릭터로 전환", §20 "저사양 기기에서는 단순 2D"):
 *
 *   a character cannot be drawn        → the basic dancer takes its place
 *   3D is missing or fails to start    → the 2D view
 *   3D fails while drawing, is lost,
 *   or is too slow on this device      → a lighter 3D view, step by step; then the 2D view
 *
 * The browser-specific parts (making a canvas, starting a view) are handed in, so the rules
 * above can be tested without a browser.
 */

/**
 *  character  the chosen character could not be drawn; the basic dancer is shown
 *  engine     the 3D view could not be used; the 2D view is shown
 *  slow       the 3D view was too slow on this device; the 2D view is shown
 */
export type StageNotice = 'character' | 'engine' | 'slow';

export interface StageEnvironment {
  /** A fresh canvas in the place of the previous one (a canvas cannot change from 3D to 2D). */
  createCanvas(): HTMLCanvasElement;
  supports3d(): boolean;
  create3d(canvas: HTMLCanvasElement, hooks: { onContextLost: () => void }): Promise<CharacterRenderer>;
  create2d(canvas: HTMLCanvasElement): CharacterRenderer;
}

export interface StageOptions {
  /** False to use the 2D view from the start (a user or operator choice). */
  prefer3d: boolean;
  onNotice?: (notice: StageNotice) => void;
  /** The view or the character on screen changed. */
  onChange?: (state: { view: '3d' | '2d'; characterId: string }) => void;
  /** How fast the pictures come: told at every change because of it, and once when a view has proved fast enough. */
  onSpeed?: (speed: StageSpeed) => void;
  colors?: Partial<Pick<RenderOptions, 'outlineColor' | 'shadowColor'>>;
}

export interface StageSpeed {
  /** Milliseconds from one picture to the next: the middle one, and the one only a tenth are slower than. */
  typical: number;
  worst: number;
  /** Milliseconds of that spent by this page preparing the picture (the rest is the graphics chip, the video and the browser). */
  own: number;
  /** What followed: kept as it is, drawn lighter, or changed to the 2D view. */
  then: 'kept' | 'lighter' | '2d';
  /** What was drawn meanwhile (CharacterRenderer.describe). */
  drawn: string;
}

/** Frames slower than this are too slow for a dance, when the view cannot be drawn lighter. */
export const SLOW_FRAME_MS = 70;
/** D-247: a view that can be drawn lighter is, from here on (about 22 pictures a second). */
export const LIGHTEN_FRAME_MS = 45;
/** Frames looked at before the verdict (a few seconds: loading and the first frames are left out). */
export const SLOW_WINDOW = 150;
const SLOW_SKIP = 30;
const SLOW_SKIP_MS = 3000;
/**
 * D-209: a device far too slow is told by seconds. At two frames a second the frames above would
 * take a minute and a half, and the buttons of the page hardly answer meanwhile.
 */
export const HOPELESS_FRAME_MS = 2 * SLOW_FRAME_MS;
const HOPELESS_AFTER_MS = 5000;
/** Drawing lighter can be decided sooner than giving up. */
const LIGHTEN_AFTER_MS = 3000;
/** After a change only the first pictures are left out: nothing is loaded again. */
const CHANGE_SKIP_MS = 500;
/** So slow that the buttons of the page hardly answer: no steps in between. */
const FROZEN_FRAME_MS = 400;
/** Loading is waited for no longer than this: on a very bad connection the simple shapes are judged. */
const BUSY_MS = 10_000;
/** So few frames say nothing. */
const HOPELESS_LEAST = 5;
/** Longer than this is a pause or a hidden page, not a frame. */
const PAUSE_MS = 3000;

const REST: RigState = solvePose(STANCE);

/** The value a share of all values are below (0.5: the middle one). */
const at = (values: readonly number[], share: number): number => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))] ?? 0;

export class CharacterStage {
  private renderer: CharacterRenderer;
  private spec: CharacterSpec = BASIC_CHARACTER;
  private size = { width: 300, height: 300, pixelRatio: 1 };
  private times: number[] = [];
  private frameTime = 0;
  private ownTimes: number[] = [];
  /** The first frames, while things load, are not looked at. */
  private skipped = 0;
  private skippedTime = 0;
  private skipFor = SLOW_SKIP_MS;
  private busyTime = 0;
  private toldKept = false;
  private disposed = false;
  private together: { place?: Place; companions?: readonly Companion[] } = {};

  private constructor(
    private readonly env: StageEnvironment,
    private readonly options: StageOptions,
    renderer: CharacterRenderer,
  ) {
    this.renderer = renderer;
  }

  static async create(env: StageEnvironment, options: StageOptions): Promise<CharacterStage> {
    let renderer: CharacterRenderer | null = null;
    let failed = false;
    // The stage does not exist yet while the 3D view starts: a lost surface is handled once it does.
    const holder: { stage: CharacterStage | null } = { stage: null };
    if (options.prefer3d) {
      if (env.supports3d()) {
        try {
          renderer = await env.create3d(env.createCanvas(), { onContextLost: () => holder.stage?.use2d('engine') });
        } catch {
          failed = true;
        }
      } else failed = true;
    }
    renderer ??= env.create2d(env.createCanvas());
    const stage = new CharacterStage(env, options, renderer);
    holder.stage = stage;
    if (failed) options.onNotice?.('engine');
    stage.announce();
    return stage;
  }

  get view(): '3d' | '2d' {
    return this.renderer.kind;
  }

  get characterId(): string {
    return this.spec.id;
  }

  private announce(): void {
    this.options.onChange?.({ view: this.renderer.kind, characterId: this.spec.id });
  }

  private viewOptions(rig: RigState): RenderOptions {
    return {
      ...DEFAULT_RENDER_OPTIONS,
      ...this.options.colors,
      shadow: shadowUnder(rig),
      ...this.together,
      figure: { characterId: this.spec.id, rig, proportions: this.spec.proportions },
    };
  }

  /** Draw with what is set now. Throws what the view throws. */
  private paint(rig: RigState): void {
    const began = performance.now();
    this.renderer.render(buildFigure(this.spec, rig), this.viewOptions(rig));
    this.ownTimes.push(performance.now() - began);
    if (this.ownTimes.length > SLOW_WINDOW) this.ownTimes.shift();
  }

  /**
   * Show another character. If it cannot be drawn, the basic dancer is shown instead and the
   * caller is told; if not even that works in 3D, the 2D view takes over.
   */
  setCharacter(spec: CharacterSpec): void {
    if (this.disposed) return;
    const previous = this.spec;
    this.spec = spec;
    try {
      this.paint(REST);
    } catch {
      if (spec.id !== BASIC_CHARACTER.id) {
        this.options.onNotice?.('character');
        this.spec = BASIC_CHARACTER;
        try {
          this.paint(REST);
        } catch {
          this.use2d('engine');
        }
      } else this.use2d('engine');
    }
    if (this.spec.id !== previous.id) this.announce();
  }

  /** Draw the character in a pose. `mirror` shows it as in a mirror (work order §14.3). */
  draw(rig: RigState, mirror: boolean, place?: Place, companions: readonly Companion[] = []): void {
    if (this.disposed) return;
    this.together = { place, companions: mirror ? companions.map((one) => ({ ...one, rig: mirrorRig(one.rig) })) : companions };
    const shown = mirror ? mirrorRig(rig) : rig;
    try {
      this.paint(shown);
    } catch {
      // The view broke while dancing: go on in the simple view rather than freeze.
      if (this.renderer.kind === '3d') {
        this.use2d('engine');
        try {
          this.paint(shown);
        } catch {
          // Nothing more to fall back to; the next frame tries again.
        }
      } else if (this.spec.id !== BASIC_CHARACTER.id) {
        this.spec = BASIC_CHARACTER;
        this.options.onNotice?.('character');
        this.announce();
      }
    }
  }

  /** What is drawn became lighter: the frames before say nothing about the ones to come. */
  restartFrames(skipFor: number = SLOW_SKIP_MS): void {
    this.times = [];
    this.frameTime = 0;
    this.ownTimes = [];
    this.skipped = 0;
    this.skippedTime = 0;
    this.skipFor = skipFor;
    this.toldKept = false;
  }

  /**
   * Tell the stage how long a frame took; a 3D view that stays too slow is drawn lighter, and
   * gives way to the 2D view only when that does not help either.
   *
   * D-247: the middle frame counts, not the average. Reading three characters stops a TV for a
   * second or more a few times; on average that made every TV a slow one, for good.
   */
  reportFrame(milliseconds: number): void {
    if (this.disposed || this.renderer.kind !== '3d' || !(milliseconds > 0) || milliseconds > PAUSE_MS) return;
    if (this.busyTime < BUSY_MS && this.renderer.busy?.()) {
      this.busyTime += milliseconds;
      return;
    }
    if (this.skipped < SLOW_SKIP && this.skippedTime < this.skipFor) {
      this.skipped += 1;
      this.skippedTime += milliseconds;
      return;
    }
    this.times.push(milliseconds);
    this.frameTime += milliseconds;
    const enough = this.times.length >= SLOW_WINDOW;
    if (!enough && (this.frameTime < LIGHTEN_AFTER_MS || this.times.length < HOPELESS_LEAST)) return;
    const typical = at(this.times, 0.5);
    const tell = (then: StageSpeed['then'], drawn: string) =>
      this.options.onSpeed?.({ typical, worst: at(this.times, 0.9), own: at(this.ownTimes, 0.5), then, drawn });
    const drawn = this.renderer.describe?.() ?? '';
    // Lighter first, as long as the view knows how.
    if (typical > LIGHTEN_FRAME_MS && typical <= FROZEN_FRAME_MS && this.renderer.lighten?.(typical)) {
      tell('lighter', drawn);
      this.restartFrames(CHANGE_SKIP_MS);
      return;
    }
    const hopeless = this.frameTime >= HOPELESS_AFTER_MS && typical > HOPELESS_FRAME_MS;
    if (!hopeless && !enough) return;
    // At its lightest, a dance at ten pictures a second is still the character that was chosen.
    if (typical > (this.renderer.lighten ? HOPELESS_FRAME_MS : SLOW_FRAME_MS)) {
      tell('2d', drawn);
      this.restartFrames();
      this.use2d('slow');
      return;
    }
    const told = this.toldKept;
    if (!told) tell('kept', drawn);
    this.restartFrames();
    this.toldKept = true;
  }

  /** Change to the 2D view (also offered to the user as a choice). */
  use2d(reason: StageNotice | null): void {
    if (this.disposed || this.renderer.kind === '2d') return;
    const old = this.renderer;
    try {
      this.renderer = this.env.create2d(this.env.createCanvas());
    } catch {
      return; // keep what there is
    }
    try {
      old.dispose();
    } catch {
      // A broken 3D view may fail to clean up; it is gone with its canvas.
    }
    this.renderer.resize(this.size.width, this.size.height, this.size.pixelRatio);
    if (reason) this.options.onNotice?.(reason);
    this.announce();
  }

  resize(width: number, height: number, pixelRatio: number): void {
    if (this.disposed) return;
    // Phones with very dense screens gain nothing from more than two device pixels per pixel.
    this.size = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), pixelRatio: Math.min(2, Math.max(1, pixelRatio)) };
    this.renderer.resize(this.size.width, this.size.height, this.size.pixelRatio);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.renderer.dispose();
    } catch {
      // Already gone.
    }
  }
}
