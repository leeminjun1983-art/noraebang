import { STANCE, mirrorRig, solvePose, type RigState } from '@gk/dance-coach';
import { BASIC_CHARACTER, type CharacterSpec } from './definitions';
import { buildFigure } from './figure';
import { DEFAULT_RENDER_OPTIONS, type CharacterRenderer, type RenderOptions } from './renderer';

/**
 * M13 — the stage a character dances on. It owns the view and keeps something on screen when
 * things go wrong (work order §15 "로딩 실패 시 기본 캐릭터로 전환", §20 "저사양 기기에서는 단순 2D"):
 *
 *   a character cannot be drawn        → the basic dancer takes its place
 *   3D is missing or fails to start    → the 2D view
 *   3D fails while drawing, is lost,
 *   or is too slow on this device      → the 2D view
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
  colors?: Partial<Pick<RenderOptions, 'outlineColor' | 'shadowColor'>>;
}

/** Frames slower than this, on average, are too slow for a dance. */
export const SLOW_FRAME_MS = 70;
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
/** So few frames say nothing. */
const HOPELESS_LEAST = 5;
/** Longer than this is a pause or a hidden page, not a frame. */
const PAUSE_MS = 3000;

const REST: RigState = solvePose(STANCE);

/** The shadow lies between the feet and is wide enough for both, also in a wide stance (D-161). */
export function shadowUnder(rig: RigState): { x: number; z: number; radius: number } {
  const { ankleL, ankleR, pelvis } = rig.joints;
  const apart = Math.hypot(ankleL[0] - ankleR[0], ankleL[2] - ankleR[2]);
  // The higher the body is above the floor, the smaller the shadow.
  const lift = Math.max(0, Math.min(ankleL[1], ankleR[1]) - 0.04);
  return {
    x: (ankleL[0] + ankleR[0] + pelvis[0]) / 3,
    z: (ankleL[2] + ankleR[2] + pelvis[2]) / 3,
    radius: Math.max(0.12, Math.min(0.42, 0.13 + apart / 2) - lift * 0.4),
  };
}

export class CharacterStage {
  private renderer: CharacterRenderer;
  private spec: CharacterSpec = BASIC_CHARACTER;
  private size = { width: 300, height: 300, pixelRatio: 1 };
  private frames = 0;
  private frameTime = 0;
  /** The first frames, while things load, are not looked at. */
  private skipped = 0;
  private skippedTime = 0;
  private disposed = false;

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
      figure: { characterId: this.spec.id, rig, proportions: this.spec.proportions },
    };
  }

  /** Draw with what is set now. Throws what the view throws. */
  private paint(rig: RigState): void {
    this.renderer.render(buildFigure(this.spec, rig), this.viewOptions(rig));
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
  draw(rig: RigState, mirror: boolean): void {
    if (this.disposed) return;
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

  /** Tell the stage how long a frame took; a 3D view that stays too slow gives way to the 2D view. */
  reportFrame(milliseconds: number): void {
    if (this.disposed || this.renderer.kind !== '3d' || !(milliseconds > 0) || milliseconds > PAUSE_MS) return;
    if (this.skipped < SLOW_SKIP && this.skippedTime < SLOW_SKIP_MS) {
      this.skipped += 1;
      this.skippedTime += milliseconds;
      return;
    }
    this.frames += 1;
    this.frameTime += milliseconds;
    const average = this.frameTime / this.frames;
    const hopeless = this.frameTime >= HOPELESS_AFTER_MS && this.frames >= HOPELESS_LEAST && average > HOPELESS_FRAME_MS;
    if (!hopeless && this.frames < SLOW_WINDOW) return;
    this.frames = 0;
    this.frameTime = 0;
    this.skipped = 0;
    this.skippedTime = 0;
    if (average > SLOW_FRAME_MS) this.use2d('slow');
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
