import type { Proportions, RigState } from '@gk/dance-coach';
import type { Part } from './figure';

/**
 * M13 — what a view of a character can do. Both views (3D and 2D) draw the same list of shapes.
 */
export interface RenderOptions {
  /** Where the shadow on the floor is. */
  shadow: { x: number; z: number; radius: number } | null;
  /** CSS colors of the outline (2D) and of the shadow. */
  outlineColor: string;
  shadowColor: string;
  /**
   * The character and the rig the shapes were built from. A view that has a rigged model of the
   * character draws that model instead of the shapes (the 3D view); others ignore it.
   */
  figure?: { characterId: string; rig: RigState; proportions: Proportions };
  /** On a 3D stage: where the dancer stands, and who dances beside it in the same picture. Other views ignore both. */
  place?: Place;
  companions?: readonly Companion[];
}

export interface Place {
  x: number;
  z: number;
}

export interface Companion extends Place {
  characterId: string;
  rig: RigState;
  proportions: Proportions;
}

export const DEFAULT_RENDER_OPTIONS: RenderOptions = Object.freeze({ shadow: null, outlineColor: 'rgba(12, 14, 28, 0.55)', shadowColor: 'rgba(0, 0, 0, 0.22)' });

export interface CharacterRenderer {
  readonly kind: '3d' | '2d';
  /** Draw one picture. May throw: the stage then falls back (to the basic character, to the 2D view). */
  render(parts: readonly Part[], options: RenderOptions): void;
  /** Size in CSS pixels and the device pixel ratio to draw at. */
  resize(width: number, height: number, pixelRatio: number): void;
  dispose(): void;
  /** Models are being read: pictures come unevenly now, whatever the device can do. */
  busy?(): boolean;
  /**
   * D-247: pictures take this long (ms). Draw something lighter from now on, still in 3D; false
   * when there is nothing left to leave out (or nothing needs to be).
   */
  lighten?(milliseconds: number): boolean;
  /** What is drawn and with what, in a few words without anything about the visitor. */
  describe?(): string;
}
