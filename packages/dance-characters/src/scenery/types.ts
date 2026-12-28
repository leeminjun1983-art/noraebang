import type * as Three from 'three';
import type { Mood } from './effects/moods';
import type { QualityProfile } from './quality';

/**
 * M13 — a stage round the dancer (street, concert hall …) and the effects on it. A stage says what
 * stands there; the effects (floor, air, picture) are made from its description, so that a stage
 * works with every effect and without any of them. Units: the dancer is about 1 tall, stands at
 * the origin and faces +z, where the camera is; the floor is y = 0.
 */
export type ThreeModule = typeof Three;

/** Things on this layer are seen by the camera and left out of the mirror picture of the floor (rain, haze, glows, the shadow). */
export const AIR_LAYER = 1;

export interface SceneryContext {
  THREE: ThreeModule;
  renderer: Three.WebGLRenderer;
  quality: QualityProfile;
  materials: MaterialKit;
  /** The same numbers every time, 0–1. Use it instead of Math.random. */
  random: () => number;
}

/** One moment. Everything that moves is worked out from this, never from the clock of the device. */
export interface SceneryFrame {
  /** Seconds since the stage was made. */
  time: number;
  /** Seconds since the last picture (at most 0.1). */
  delta: number;
  /** 1 on the beat, falling to 0 before the next one. */
  pulse: number;
  /** Beats since the start; the whole part counts beats. */
  beat: number;
  /** Beats for slow swings: goes on gently also while no beat is known. */
  drift: number;
  /** Where the dancer stands (the middle of the feet). */
  dancer: { x: number; z: number };
  /** The visitor asked for less movement: no flashing, no fast sweeps. */
  calm: boolean;
}

/** Something that is updated for each picture and cleaned up at the end. */
export interface SceneryPart {
  update?(frame: SceneryFrame): void;
  dispose(): void;
}

// ---- materials -------------------------------------------------------------------------------

export const SURFACES = ['asphalt', 'concrete', 'brick', 'tile', 'metal', 'wood', 'plastic', 'glass', 'fabric', 'stagefloor'] as const;
export type Surface = (typeof SURFACES)[number];

export interface SurfaceOptions {
  color?: Three.ColorRepresentation;
  /** How often the pattern repeats over the UVs of the mesh. */
  repeat?: readonly [number, number];
  /** 0 dry – 1 soaked. */
  wet?: number;
  roughness?: number;
  metalness?: number;
}

export interface MaterialKit extends SceneryPart {
  /** A material for a surface. The same surface and options give the same material: do not change or dispose of it. */
  get(surface: Surface, options?: SurfaceOptions): Three.MeshStandardMaterial;
}

// ---- floor -----------------------------------------------------------------------------------

export interface FloorSpec {
  surface: Surface;
  color: Three.ColorRepresentation;
  /** Width (x) and depth (z), and the middle of the floor. */
  size: readonly [number, number];
  center?: readonly [number, number];
  /** 0 dry – 1 wet with puddles. */
  wet: number;
  /** 0 none – 1 like a mirror. */
  reflect: number;
  repeat?: readonly [number, number];
}

export interface FloorContext extends SceneryContext {
  scene: Three.Scene;
  camera: Three.PerspectiveCamera;
}

/** The floor lies at y = 0 and receives everything on layer 0 as its mirror picture. */
export interface Floor extends SceneryPart {
  object: Three.Object3D;
  /** The size of the drawing in real pixels changed. */
  resize?(width: number, height: number): void;
}

// ---- air: beams, haze, rain ------------------------------------------------------------------

export interface BeamSpec {
  /** Where the lamp hangs and where it points at rest. */
  from: readonly [number, number, number];
  to: readonly [number, number, number];
  color: Three.ColorRepresentation;
  /** Half of the opening angle (degrees). */
  angle: number;
  /** 0–1. */
  strength: number;
  /** Swing round the rest direction: degrees, and beats for one round. None: it stands still. */
  sweep?: { degrees: number; beats: number; phase?: number };
}

export interface RainSpec {
  /** 0–1: how hard it rains. */
  amount: number;
  /** The box it falls in. */
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  color?: Three.ColorRepresentation;
  /** Sideways speed. */
  wind?: number;
}

export interface HazeSpec {
  color: Three.ColorRepresentation;
  /** 0–1. */
  density: number;
}

export interface AirSpec {
  beams?: readonly BeamSpec[];
  rain?: RainSpec;
  haze?: HazeSpec;
}

export interface AirContext extends FloorContext {
  floorSpec: FloorSpec;
}

export interface Air extends SceneryPart {
  /** Every mesh in it is on AIR_LAYER, does not write depth and ignores the fog. */
  object: Three.Object3D;
}

// ---- glows -----------------------------------------------------------------------------------

/** A soft light round a lamp or a sign. Stages add these only when `quality.bloom` is false. */
export interface GlowSpec {
  at: readonly [number, number, number];
  size: readonly [number, number];
  color: Three.ColorRepresentation;
  strength: number;
}

// ---- picture: bloom and colour -----------------------------------------------------------------

export interface GradeSpec {
  exposure: number;
  contrast: number;
  saturation: number;
  /** Tint of the dark and of the bright parts, as multipliers (1, 1, 1 = none). */
  shadows: readonly [number, number, number];
  highlights: readonly [number, number, number];
  /** 0–1. */
  vignette: number;
  grain: number;
}

export interface PictureSpec {
  grade: GradeSpec;
  bloom: { strength: number; radius: number; threshold: number };
}

export interface PictureContext {
  THREE: ThreeModule;
  renderer: Three.WebGLRenderer;
  scene: Three.Scene;
  camera: Three.PerspectiveCamera;
  quality: QualityProfile;
}

/** Draws the scene to the canvas, with bloom and colour as far as the quality allows. */
export interface Picture extends SceneryPart {
  render(frame: SceneryFrame): void;
  /** CSS size and the pixel ratio. */
  resize(width: number, height: number, pixelRatio: number): void;
  /** Colours by the mood of the song, over those of the stage. */
  setMood?(mood: Mood): void;
}

// ---- stage -----------------------------------------------------------------------------------

/** How the dancer is framed. Units of the world; the dancer always fits. */
export interface StageView {
  /** Opening angle of the lens (degrees, 16–30). 16 is the plain view; more shows more of the stage. */
  lensDeg: number;
  /** Height of the slice at the dancer, and how much of it is below the feet. */
  height: number;
  floor: number;
  /** How far the camera looks down (degrees). */
  tiltDeg: number;
}

export const STAGE_VIEW: StageView = Object.freeze({ lensDeg: 24, height: 1.56, floor: 0.24, tiltDeg: 4 });

export interface StageBuild extends SceneryPart {
  /** Everything that stands on the stage, with its own lights. Not the floor, the air or the dancer. */
  object: Three.Object3D;
  background: Three.ColorRepresentation;
  /** Distances from the camera, which stands `cameraDistance(view)` in front of the dancer. The dancer ignores the fog. */
  fog?: { color: Three.ColorRepresentation; near: number; far: number };
  floor: FloorSpec;
  air: AirSpec;
  picture: PictureSpec;
  view?: Partial<StageView>;
}

export interface StageModule {
  id: string;
  name: { ko: string; en: string };
  build(context: SceneryContext): StageBuild | Promise<StageBuild>;
}
