import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { QUALITY, type Tier } from '../quality';
import type { FloorContext, FloorSpec, SceneryFrame } from '../types';
import { createFloor, floorWindow, lookOf, mirrorCamera, mirrorPixels, mirroring } from './floor';
import { createMaterials } from './materials';

const spec: FloorSpec = { surface: 'asphalt', color: 0x23252d, size: [40, 40], center: [0, -12], wet: 0.9, reflect: 0.6 };
const frame = (time: number, calm = false): SceneryFrame => ({ time, delta: 0.03, pulse: 0, beat: 0, drift: 0, dancer: { x: 0, z: 0 }, calm });
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function stageCamera(aspect = 16 / 9) {
  const camera = new THREE.PerspectiveCamera(24, aspect, 0.1, 120);
  camera.position.set(0, 0.8, 3.7);
  camera.lookAt(0, 0.54, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

/** A renderer that only writes down what it is asked to draw. */
function setup(tier: Tier, floorSpec = spec) {
  const scene = new THREE.Scene();
  const camera = stageCamera();
  const drawn: { target: THREE.WebGLRenderTarget; layers: number; seen: string[] }[] = [];
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    autoClear: true,
    extensions: { has: () => true },
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(1280, 720),
    getRenderTarget: () => target,
    setRenderTarget: (next: THREE.WebGLRenderTarget | null) => (target = next),
    getClearColor: (out: THREE.Color) => out.set(0),
    getClearAlpha: () => 0,
    setClearColor: () => undefined,
    render: (what: THREE.Scene, by: THREE.Camera) => {
      const seen: string[] = [];
      what.traverseVisible((node) => (node as THREE.Mesh).isMesh && node.layers.test(by.layers) && seen.push(node.name));
      drawn.push({ target: target!, layers: by.layers.mask, seen });
    },
  };
  const materials = createMaterials(THREE, renderer as unknown as THREE.WebGLRenderer, QUALITY[tier]);
  const context = { THREE, renderer, scene, camera, materials, quality: QUALITY[tier], random: () => 0.5 } as unknown as FloorContext;
  const floor = createFloor(context, floorSpec);
  floor.object.name = 'floor';
  const named = (name: string, side: THREE.Side = THREE.FrontSide) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ side }));
    mesh.name = name;
    return mesh;
  };
  const stage = new THREE.Group();
  const rain = named('rain');
  rain.layers.set(1);
  stage.add(floor.object, named('sign'), rain);
  const dancer = new THREE.Group();
  dancer.add(named('dancer'), named('outline', THREE.BackSide));
  scene.add(dancer, stage);
  return { floor, drawn, scene, camera, materials, renderer };
}

describe('floor reflections of a stage [F-M13-08]', () => {
  it('a foot on the floor and its reflection are at the same place of the picture, left and right exchanged', () => {
    const camera = stageCamera();
    const mirror = new THREE.PerspectiveCamera();
    expect(mirrorCamera(THREE, camera, floorPlane, mirror)).toBe(true);
    for (const at of [[0, 0, 0], [0.4, 0, 0.6], [-0.7, 0, -3], [2, 0, -10]] as const) {
      const seen = new THREE.Vector3(...at).project(camera);
      const mirrored = new THREE.Vector3(...at).project(mirror);
      expect(mirrored.x).toBeCloseTo(-seen.x, 6);
      expect(mirrored.y).toBeCloseTo(seen.y, 6);
    }
    // A hand 1 above the floor is mirrored where a hand 1 below it would be seen.
    const below = new THREE.Vector3(0.3, -1, 0).project(camera);
    expect(new THREE.Vector3(0.3, 1, 0).project(mirror).y).toBeCloseTo(below.y, 6);
  });

  it('nothing below the floor gets into the reflection, and the picture is turned, not flipped', () => {
    const mirror = new THREE.PerspectiveCamera();
    mirrorCamera(THREE, stageCamera(), floorPlane, mirror);
    const cut = (y: number) => {
      const p = new THREE.Vector4(0.2, y, -1, 1).applyMatrix4(mirror.matrixWorldInverse).applyMatrix4(mirror.projectionMatrix);
      return p.z < -p.w;
    };
    expect(cut(0.01)).toBe(false);
    expect(cut(-0.01)).toBe(true);
    // The outlines of the characters are drawn from their back faces: these must stay back faces.
    expect(mirror.matrixWorld.determinant()).toBeCloseTo(1, 6);
    const under = stageCamera();
    under.position.y = -1;
    under.updateMatrixWorld(true);
    expect(mirrorCamera(THREE, under, floorPlane, mirror)).toBe(false);
  });

  it('draws only the part of the picture the floor covers', () => {
    const corners = (z: number) => [new THREE.Vector3(-20, 0, z + 20), new THREE.Vector3(20, 0, z + 20), new THREE.Vector3(20, 0, z - 20), new THREE.Vector3(-20, 0, z - 20)];
    const [x, y, width, height] = floorWindow(THREE, corners(-12), stageCamera())!;
    expect([x, y]).toEqual([expect.closeTo(0, 5), expect.closeTo(0, 5)]);
    expect(width).toBeCloseTo(1, 5);
    expect(height).toBeGreaterThan(0.3);
    expect(height).toBeLessThan(0.7);
    expect(floorWindow(THREE, corners(60), stageCamera())).toBeNull();
    expect(mirrorPixels(1280, 400, 384)).toEqual({ width: 384, height: 120 });
    expect(mirrorPixels(400, 200, 1024)).toEqual({ width: 300, height: 150 });
  });

  it('high and medium draw it for every picture, with the dancer and without rain', () => {
    for (const tier of ['high', 'medium'] as const) {
      const { floor, drawn, scene } = setup(tier);
      for (const time of [0, 0.03, 0.06]) floor.update!(frame(time));
      expect(drawn).toHaveLength(3);
      // Outlines are left out of the small mirror picture only.
      expect(drawn[0]!.seen.sort()).toEqual(tier === 'high' ? ['dancer', 'outline', 'sign'] : ['dancer', 'sign']);
      expect(Math.max(drawn[0]!.target.width, drawn[0]!.target.height)).toBeLessThanOrEqual(QUALITY[tier].mirrorSize);
      expect(drawn[2]!.target).toBe(drawn[0]!.target);
      scene.traverse((node) => expect(node.visible).toBe(true));
      floor.dispose();
    }
    expect(mirroring(QUALITY.high.mirrorSize).taps).toBeGreaterThan(mirroring(QUALITY.medium.mirrorSize).taps);
  });

  it('light mirrors the stage once, without the dancer, and again only when the camera has moved', () => {
    const { floor, drawn, camera } = setup('light');
    for (let time = 0; time < 10; time += 0.5) floor.update!(frame(time));
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.seen).toEqual(['sign']);
    // A jump moves the camera for every picture: not every one is drawn.
    for (let time = 10; time < 14; time += 0.1) {
      camera.position.z += 0.01;
      floor.update!(frame(time));
    }
    expect(drawn.length).toBeLessThanOrEqual(4);
    floor.resize!(640, 480);
    floor.update!(frame(14.1));
    expect(drawn.at(-1)!.target).not.toBe(drawn[0]!.target);
    floor.dispose();
  });

  it('a dull floor draws nothing more, and the textures and the copy of the material are freed', () => {
    const dull = setup('high', { ...spec, reflect: 0 });
    dull.floor.update!(frame(0));
    expect(dull.drawn).toHaveLength(0);

    const { floor, drawn, materials } = setup('high');
    floor.update!(frame(0));
    const freed: string[] = [];
    const own = (floor.object as THREE.Mesh).material as THREE.Material;
    const shared = materials.get(spec.surface, { color: spec.color });
    drawn[0]!.target.addEventListener('dispose', () => freed.push('picture'));
    drawn[0]!.target.depthTexture!.addEventListener('dispose', () => freed.push('depth'));
    own.addEventListener('dispose', () => freed.push('material'));
    shared.addEventListener('dispose', () => freed.push('shared'));
    expect(own).not.toBe(shared);
    floor.dispose();
    expect(freed.sort()).toEqual(['depth', 'material', 'picture']);
  });

  it('streets have puddles, stages an even polish', () => {
    expect(lookOf(spec).water).toBeLessThan(1);
    expect(lookOf(spec).rain).toBeGreaterThan(0);
    expect(lookOf({ ...spec, wet: 0 })).toMatchObject({ water: 0, waves: 0, rain: 0 });
    expect(lookOf({ surface: 'stagefloor', wet: 0.2, reflect: 1 })).toMatchObject({ water: 1, waves: 0, rain: 0, grazing: 1 });
  });
});
