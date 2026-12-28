import type * as Three from 'three';
import type { Mood } from './effects/moods';
import { QUALITY, type Tier } from './quality';
import { STAGE_VIEW, AIR_LAYER, type SceneryFrame, type SceneryPart, type StageModule, type StageView, type ThreeModule } from './types';

export * from './quality';
export { MOODS, type Mood } from './effects/moods';
export { AIR_LAYER, STAGE_VIEW, type SceneryFrame, type StageModule, type StageView } from './types';

/** The stages there are. Each is downloaded when it is first shown. */
export const STAGES = {
  street: () => import('./stages/street').then((module) => module.stage),
  concert: () => import('./stages/concert').then((module) => module.stage),
} as const satisfies Record<string, () => Promise<StageModule>>;
export type StageId = keyof typeof STAGES;
export const STAGE_IDS = Object.keys(STAGES) as StageId[];
export const isStageId = (value: unknown): value is StageId => typeof value === 'string' && Object.prototype.hasOwnProperty.call(STAGES, value);

/** Effects that can be left out one by one (to compare pictures, or when one of them fails). */
export type EffectName = 'materials' | 'floor' | 'air' | 'picture';

export interface Scenery {
  tier: Tier;
  view: StageView;
  update(frame: SceneryFrame): void;
  render(frame: SceneryFrame): void;
  resize(width: number, height: number, pixelRatio: number): void;
  dispose(): void;
}

/** A small seeded generator: the same street every time. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** How far in front of the dancer the camera stands for a view. */
export const cameraDistance = (view: StageView): number => view.height / 2 / Math.tan((view.lensDeg * Math.PI) / 360);

export interface SceneryInput {
  THREE: ThreeModule;
  renderer: Three.WebGLRenderer;
  scene: Three.Scene;
  camera: Three.PerspectiveCamera;
  stage: StageId;
  tier: Tier;
  without?: readonly EffectName[];
  mood?: Mood;
}

/**
 * Build a stage with its effects into the scene. Nothing is added to the scene until all of it is
 * ready. Fails only when the stage itself cannot be built; a failing effect is left out.
 */
export async function createScenery({ THREE, renderer, scene, camera, stage, tier, without = [], mood = 'stage' }: SceneryInput): Promise<Scenery> {
  const quality = QUALITY[tier];
  const module = await STAGES[stage]();
  const [{ createMaterials }, { createFloor }, { createAir }, { createPicture }] = await Promise.all([
    import('./effects/materials'),
    import('./effects/floor'),
    import('./effects/air'),
    import('./effects/picture'),
  ]);
  const parts: SceneryPart[] = [];
  const release = () => {
    for (const part of parts.splice(0).reverse()) {
      try {
        part.dispose();
      } catch {
        // The rest is still cleaned up.
      }
    }
  };
  try {
    const materials = createMaterials(THREE, renderer, without.includes('materials') ? { ...quality, detailMaps: false, textureSize: 0 } : quality);
    parts.push(materials);
    const context = { THREE, renderer, quality, materials, random: seeded(7) };
    const build = await module.build(context);
    parts.push(build);
    const view = { ...STAGE_VIEW, ...build.view };
    const room = { ...context, scene, camera };
    /** An effect that fails is left out; the stage goes on without it. */
    const attempt = <T extends SceneryPart>(name: EffectName, make: () => T): T | null => {
      if (without.includes(name)) return null;
      try {
        const part = make();
        parts.push(part);
        return part;
      } catch (error) {
        console.warn(`stage effect "${name}" left out`, error);
        return null;
      }
    };
    const floor = attempt('floor', () => createFloor(room, build.floor));
    const air = attempt('air', () => createAir({ ...room, floorSpec: build.floor }, build.air));
    air?.object.traverse((node) => node.layers.set(AIR_LAYER));

    const group = new THREE.Group();
    group.add(build.object);
    if (floor) group.add(floor.object);
    if (air) group.add(air.object);
    scene.add(group);
    scene.background = new THREE.Color(build.background);
    scene.fog = build.fog ? new THREE.Fog(build.fog.color, build.fog.near, build.fog.far) : null;
    camera.layers.enable(AIR_LAYER);
    const picture = attempt('picture', () => createPicture({ THREE, renderer, scene, camera, quality }, build.picture));
    if (mood !== 'stage') picture?.setMood?.(mood);

    return {
      tier,
      view,
      update(frame) {
        build.update?.(frame);
        materials.update?.(frame);
        floor?.update?.(frame);
        air?.update?.(frame);
        picture?.update?.(frame);
      },
      render(frame) {
        if (picture) picture.render(frame);
        else renderer.render(scene, camera);
      },
      resize(width, height, pixelRatio) {
        floor?.resize?.(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
        picture?.resize(width, height, pixelRatio);
      },
      dispose() {
        scene.remove(group);
        scene.background = null;
        scene.fog = null;
        camera.layers.disable(AIR_LAYER);
        release();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
