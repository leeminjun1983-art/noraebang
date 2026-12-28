/**
 * M13 — how much a device draws. A stage starts at a level guessed from the device and goes down
 * when the pictures come too slowly, well before the stage gives up on 3D (stage.ts): first a
 * lighter stage, then no stage at all, and only then the simple 2D view. It never goes back up
 * while it is shown, so the picture does not flicker between two levels.
 */
export const TIERS = ['light', 'medium', 'high'] as const;
export type Tier = (typeof TIERS)[number];

export interface QualityProfile {
  tier: Tier;
  /** The most real pixels to draw. */
  maxPixels: number;
  /** Multiplier for copies (buildings, people, windows), 0–1. */
  crowd: number;
  /** Side of the largest texture. */
  textureSize: number;
  /** Relief and roughness maps, or only a colour. */
  detailMaps: boolean;
  /** Bloom and colour in a second pass. When false, stages place glows (createGlows). */
  bloom: boolean;
  /** Anti-aliasing samples of that pass. */
  samples: number;
  /** Side of the mirror picture; 0: no mirror picture, only a painted sheen. */
  mirrorSize: number;
  beams: number;
  raindrops: number;
  /** Real lamps (point and spot lights) a stage may use. */
  lamps: number;
}

export const QUALITY: Readonly<Record<Tier, QualityProfile>> = Object.freeze({
  light: { tier: 'light', maxPixels: 600_000, crowd: 0.35, textureSize: 256, detailMaps: false, bloom: false, samples: 0, mirrorSize: 0, beams: 3, raindrops: 250, lamps: 0 },
  medium: { tier: 'medium', maxPixels: 1_200_000, crowd: 0.7, textureSize: 512, detailMaps: true, bloom: true, samples: 4, mirrorSize: 384, beams: 6, raindrops: 700, lamps: 2 },
  high: { tier: 'high', maxPixels: 2_600_000, crowd: 1, textureSize: 1024, detailMaps: true, bloom: true, samples: 4, mirrorSize: 1024, beams: 12, raindrops: 1800, lamps: 4 },
});

export interface DeviceHints {
  /** Name of the graphics chip, if the browser tells it. */
  gpu: string;
  /** Processor cores and memory (GB, at most 8); 0: unknown. */
  cores: number;
  memory: number;
  /** A finger is the main pointer: a phone or a tablet. */
  touch: boolean;
  webgl2: boolean;
}

const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;
/** Chips of simple phones, TV boxes and old computers. */
const WEAK = /mali-(4|t|g3|g5[0-2])|adreno \(tm\) ([1-5]\d\d|6[01]\d)\b|powervr|videocore|intel.*\b(hd graphics|gma)\b/i;
const STRONG_PHONE = /adreno \(tm\) (7[3-9]\d|8\d\d)|mali-g7(1[05]|2\d)|immortalis|apple gpu/i;

/** The level a device starts at. A guess on the careful side; the pictures decide the rest. */
export function startTier(hints: DeviceHints): Tier {
  if (!hints.webgl2 || SOFTWARE.test(hints.gpu) || WEAK.test(hints.gpu)) return 'light';
  if ((hints.memory > 0 && hints.memory < 4) || (hints.cores > 0 && hints.cores < 4)) return 'light';
  if (hints.touch) return STRONG_PHONE.test(hints.gpu) ? 'medium' : hints.cores >= 8 && hints.memory >= 6 ? 'medium' : 'light';
  return hints.cores >= 8 ? 'high' : 'medium';
}

export function readHints(gl: WebGLRenderingContext | WebGL2RenderingContext, view: Window = window): DeviceHints {
  let gpu = '';
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  } catch {
    // The browser keeps it to itself.
  }
  const device = view.navigator as Navigator & { deviceMemory?: number };
  return {
    gpu,
    cores: device.hardwareConcurrency ?? 0,
    memory: device.deviceMemory ?? 0,
    touch: view.matchMedia?.('(pointer: coarse)').matches ?? false,
    webgl2: 'drawBuffers' in gl,
  };
}

/** Slower than this on average (seconds; about 33 pictures a second), the level goes down. */
export const EASE_FRAME = 0.03;
/** Slower than this, there is no point in trying the levels in between. */
export const DROP_FRAME = 0.075;
/** So slow that the buttons of the page hardly answer: no stage at all, and no waiting to be sure. */
export const FROZEN_FRAME = 0.4;
const PAUSE = 3;
/** The first pictures of a level build shaders and textures and are not counted: so many, or for so long. */
const SETTLE = 4;
const SETTLE_SECONDS = 1.5;
const LOOK_SECONDS = 1.5;
const LEAST = 4;

/**
 * Watches the times of the pictures and tells the level to change to: a lower one, or 'none' when
 * even the lightest stage is too much. Null: keep the level.
 */
export function createGovernor(start: Tier): { tier(): Tier | 'none'; frame(now: number): Tier | 'none' | null; settle(): void } {
  let tier: Tier | 'none' = start;
  let last = Number.NaN;
  let skip = SETTLE;
  let skipped = 0;
  let count = 0;
  let sum = 0;
  const settle = () => {
    skip = SETTLE;
    skipped = 0;
    count = 0;
    sum = 0;
    last = Number.NaN;
  };
  return {
    tier: () => tier,
    settle,
    frame(now) {
      const gap = now - last;
      last = now;
      if (tier === 'none' || !(gap > 0) || gap > PAUSE) return null;
      if (skip > 0 && skipped < SETTLE_SECONDS) {
        skip -= 1;
        skipped += gap;
        return null;
      }
      count += 1;
      sum += gap;
      const average = sum / count;
      const frozen = count >= 2 && average > FROZEN_FRAME;
      if (!frozen && (sum < LOOK_SECONDS || count < LEAST)) return null;
      count = 0;
      sum = 0;
      if (average <= EASE_FRAME) return null;
      const next: Tier | 'none' = frozen ? 'none' : tier === 'light' ? (average > DROP_FRAME ? 'none' : 'light') : average > DROP_FRAME || tier === 'medium' ? 'light' : 'medium';
      if (next === tier) return null;
      tier = next;
      settle();
      return next;
    },
  };
}
