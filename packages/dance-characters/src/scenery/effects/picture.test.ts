import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY, type Tier } from '../quality';
import { AIR_LAYER, type PictureSpec, type SceneryFrame } from '../types';
import { createGlows } from './glow';
import { MOODS, MOOD_SPECS, mixPictures, moodPicture } from './moods';
import { DANCER_LAYER, createPicture } from './picture';

const SPEC: PictureSpec = {
  grade: { exposure: 1, contrast: 1.1, saturation: 1, shadows: [1, 1, 1.2], highlights: [1, 1, 1], vignette: 0.2, grain: 0 },
  bloom: { strength: 0.6, radius: 0.5, threshold: 1.5 },
};
const FRAME: SceneryFrame = { time: 1, delta: 0.1, pulse: 0, beat: 2, drift: 0, dancer: { x: 0, z: 0 }, calm: false };

/** Notes what is drawn where, in place of a graphics card. */
function setup(tier: Tier, failOffscreen = false) {
  let target: THREE.WebGLRenderTarget | null = null;
  const clear = new THREE.Color(0x123456);
  let clearAlpha = 0.5;
  const live = new Set<THREE.WebGLRenderTarget>();
  const draws: { target: THREE.WebGLRenderTarget | null; mask: number; uniforms: Record<string, unknown> }[] = [];
  const size = new THREE.Vector2(1280, 720);
  const fake = {
    autoClear: false,
    shadowMap: { autoUpdate: true },
    info: { autoReset: true, reset: () => undefined },
    extensions: { has: () => true },
    getDrawingBufferSize: (out: THREE.Vector2) => out.copy(size),
    getRenderTarget: () => target,
    setRenderTarget: (next: THREE.WebGLRenderTarget | null) => void (target = next),
    getClearColor: (out: THREE.Color) => out.copy(clear),
    getClearAlpha: () => clearAlpha,
    setClearColor: (color: THREE.ColorRepresentation, alpha: number) => {
      clear.set(color);
      clearAlpha = alpha;
    },
    render(drawn: THREE.Object3D, camera: THREE.Camera) {
      if (target && failOffscreen) throw new Error('no such target');
      if (target && !live.has(target)) {
        const made = target;
        live.add(made);
        made.addEventListener('dispose', () => live.delete(made));
      }
      const paint = (drawn.children[0] as THREE.Mesh | undefined)?.material as THREE.ShaderMaterial | undefined;
      draws.push({ target, mask: camera.layers.mask, uniforms: Object.fromEntries(Object.entries(paint?.uniforms ?? {}).map(([name, { value }]) => [name, value])) });
    },
  };
  const renderer = fake as unknown as THREE.WebGLRenderer;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.layers.enable(AIR_LAYER);
  const picture = createPicture({ THREE, renderer, scene, camera, quality: QUALITY[tier] }, SPEC);
  return { picture, renderer, scene, camera, draws, live, size, clear, clearAlpha: () => clearAlpha };
}
const SEEN = 1 | (1 << AIR_LAYER);

describe('bloom and colors of a stage', () => {
  it('[F-M13-08] the light level draws once, straight to the canvas', () => {
    const { picture, draws, live } = setup('light');
    picture.render(FRAME);
    expect(draws).toEqual([{ target: null, mask: SEEN, uniforms: {} }]);
    expect(live.size).toBe(0);
  });

  it('[F-M13-08] draws the scene, then the dancers alone, ends on the canvas and leaves everything as it was', () => {
    const { picture, draws, scene, camera, renderer, clear, clearAlpha } = setup('high');
    const dancer = new THREE.SkinnedMesh();
    const house = new THREE.Mesh();
    scene.add(dancer, house);
    picture.render(FRAME);
    expect(draws.slice(0, 2).map((draw) => draw.mask)).toEqual([SEEN, 1 << DANCER_LAYER]);
    expect(dancer.layers.isEnabled(DANCER_LAYER)).toBe(true);
    // Still on layer 0: the camera and the mirror of the floor see the dancer.
    expect(dancer.layers.isEnabled(0)).toBe(true);
    expect(house.layers.isEnabled(DANCER_LAYER)).toBe(false);
    expect(draws.filter((draw) => draw.target === null)).toEqual([draws.at(-1)]);
    expect(camera.layers.mask).toBe(SEEN);
    expect(renderer.autoClear).toBe(false);
    expect(renderer.shadowMap.autoUpdate).toBe(true);
    expect(renderer.info.autoReset).toBe(true);
    expect([clear.getHex(), clearAlpha()]).toEqual([0x123456, 0.5]);
    expect(scene.parent).toBeNull();
  });

  it('[F-M13-08] the medium level needs fewer pictures than the high one', () => {
    const medium = setup('medium');
    const high = setup('high');
    medium.picture.render(FRAME);
    high.picture.render(FRAME);
    expect(medium.draws.length).toBeLessThan(high.draws.length);
    expect(medium.live.size).toBeLessThan(high.live.size);
  });

  it('[F-M13-08] makes new pictures only when the canvas changes size, and gives all memory back', () => {
    const { picture, live, size } = setup('high');
    picture.render(FRAME);
    const first = [...live];
    picture.render(FRAME);
    expect([...live]).toEqual(first);
    size.set(390, 500);
    picture.render(FRAME);
    expect(live.size).toBe(first.length);
    expect(first.some((target) => live.has(target))).toBe(false);
    picture.dispose();
    expect(live.size).toBe(0);
  });

  it('[F-M13-08] a device that cannot do it still shows the dance', () => {
    const { picture, draws, live } = setup('high', true);
    picture.render(FRAME);
    expect(draws).toEqual([{ target: null, mask: SEEN, uniforms: {} }]);
    expect(live.size).toBe(0);
  });

  it('[F-M13-08] the grain stands still when the visitor asked for less movement', () => {
    const { picture, draws } = setup('high');
    const seeds = [1, 2].flatMap((time) => [false, true].map((calm) => (picture.render({ ...FRAME, time, calm }), draws.at(-1)!.uniforms.seed)));
    expect(seeds[0]).not.toBe(seeds[2]);
    expect(seeds[1]).toBe(seeds[3]);
  });

  it('[F-M13-08] the colors run softly into the mood of the song', () => {
    const { picture, draws } = setup('high');
    const saturation = () => {
      picture.render(FRAME);
      return draws.at(-1)!.uniforms.saturation as number;
    };
    picture.setMood('party');
    expect(saturation()).toBe(1);
    picture.update!(FRAME);
    const between = saturation();
    for (let i = 0; i < 10; i++) picture.update!(FRAME);
    expect(saturation()).toBeCloseTo(MOOD_SPECS.party.saturation);
    expect(between).toBeGreaterThan(1);
    expect(between).toBeLessThan(MOOD_SPECS.party.saturation);
  });

  it('[F-M13-08] every mood has colors of its own, over those of the stage', () => {
    expect(new Set(MOODS.map((mood) => JSON.stringify(MOOD_SPECS[mood]))).size).toBe(MOODS.length);
    expect(moodPicture(SPEC, 'stage')).toEqual(SPEC);
    expect(moodPicture(SPEC, 'film').grade.contrast).toBeCloseTo(SPEC.grade.contrast * MOOD_SPECS.film.contrast);
    expect(mixPictures(SPEC, moodPicture(SPEC, 'film'), 0)).toEqual(SPEC);
  });

  it('[F-M13-08] glows are one draw call that the mirror of the floor does not see', () => {
    const none = createGlows(THREE, []);
    const glows = createGlows(THREE, [{ at: [0, 1, -2], size: [1, 2], color: 0xff0000, strength: 0.5 }, { at: [1, 1, -2], size: [1, 1], color: 0x00ff00, strength: 1 }]);
    const mesh = glows.object as THREE.InstancedMesh;
    expect((none.object as THREE.InstancedMesh).count).toBe(0);
    expect(mesh.count).toBe(2);
    expect(mesh.layers.isEnabled(0)).toBe(false);
    expect(mesh.layers.isEnabled(AIR_LAYER)).toBe(true);
    expect((mesh.material as THREE.ShaderMaterial).depthWrite).toBe(false);
    none.dispose();
    glows.dispose();
  });
});
