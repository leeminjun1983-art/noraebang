import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STANCE, completePose, mirrorRig, solvePose, type RigState } from '@gk/dance-coach';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { createLively, faceAt } from './anime3d';
import { createSlowWatch, finePixels } from './render3d';
import { CHARACTERS } from './definitions';
import { CHARACTER_MODELS, createRetarget, hasCharacterModel, unpackGlb } from './model3d';

const file = (id: string) => {
  const bytes = readFileSync(fileURLToPath(new URL(`../../../apps/web/public/dance/models/${id}.glb`, import.meta.url)));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

async function load(id: string) {
  const { file: glb, png } = unpackGlb(file(id));
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  return { scene: gltf.scene, png };
}

const worldOf = (scene: THREE.Object3D, name: string) => {
  let found: THREE.Object3D | undefined;
  scene.traverse((node) => {
    if (node.name === name.replace('.', '')) found = node;
  });
  return found!.getWorldPosition(new THREE.Vector3());
};

const direction = (rig: RigState, from: keyof RigState['joints'], to: keyof RigState['joints']) =>
  new THREE.Vector3(...rig.joints[to]).sub(new THREE.Vector3(...rig.joints[from])).normalize();

describe('rigged 3D models of the characters [F-M13-01] [F-M13-02]', () => {
  it('every character has a model, and its texture is taken out of the file (no blob: fetch)', async () => {
    for (const spec of CHARACTERS) {
      expect(hasCharacterModel(spec.id)).toBe(true);
      const { png } = unpackGlb(file(spec.id));
      expect(png).not.toBeNull();
      expect([...png!.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // "PNG"
    }
    expect(hasCharacterModel('someone-else')).toBe(false);
    expect(() => unpackGlb(new ArrayBuffer(8))).toThrow();
  });

  it('limbs of the model point where the limbs of the common rig point, feet stay on the floor', async () => {
    for (const spec of CHARACTERS) {
      const { scene } = await load(spec.id);
      const footBind = Math.min(worldOf(scene, 'foot.l').y, worldOf(scene, 'foot.r').y);
      // As on the stage: the model is held by a group that scales it to the size of the rig.
      const holder = new THREE.Group();
      holder.scale.setScalar(0.48);
      holder.add(scene);
      holder.updateMatrixWorld(true);
      const retarget = createRetarget(THREE, scene, CHARACTER_MODELS[spec.id]!);
      const footRest = footBind * 0.48;
      const poses = [
        STANCE,
        completePose({ armRaiseL: 150, armRaiseR: 60, armSwingR: 40, elbowR: 70, kneeL: 60, legLiftL: 50, turn: 30, lean: 10 }),
        completePose({ kneeL: 60, kneeR: 60 }),
        completePose({ legLiftL: 45, legSpreadL: 25, legTwistL: 45, kneeL: 80, legLiftR: 30, legTwistR: -35, kneeR: 60 }),
      ];
      for (const pose of poses) {
        for (const rig of [solvePose(pose, spec.proportions), mirrorRig(solvePose(pose, spec.proportions))]) {
          retarget.pose({ rig, proportions: spec.proportions });
          for (const [bone, next, from, to] of [
            ['upperarm.l', 'lowerarm.l', 'shoulderL', 'elbowL'],
            ['lowerarm.r', 'wrist.r', 'elbowR', 'wristR'],
            ['upperleg.l', 'lowerleg.l', 'hipL', 'kneeL'],
            ['lowerleg.r', 'foot.r', 'kneeR', 'ankleR'],
          ] as const) {
            const model = worldOf(scene, next).sub(worldOf(scene, bone)).normalize();
            expect(model.dot(direction(rig, from, to)), `${spec.id} ${bone}`).toBeGreaterThan(0.995);
          }
          const foot = Math.min(worldOf(scene, 'foot.l').y, worldOf(scene, 'foot.r').y);
          expect(foot).toBeCloseTo(footRest, 4);
        }
      }
      expect(retarget.height).toBeGreaterThan(1);
    }
  });

  it('standing and with bent knees, the soles of the shoes touch the floor', async () => {
    for (const spec of CHARACTERS) {
      const { scene } = await load(spec.id);
      const retarget = createRetarget(THREE, scene, CHARACTER_MODELS[spec.id]!);
      const meshes: THREE.SkinnedMesh[] = [];
      scene.traverse((node) => {
        if ((node as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(node as THREE.SkinnedMesh);
      });
      const lowest = () => {
        const point = new THREE.Vector3();
        let min = Infinity;
        for (const mesh of meshes) {
          for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
            mesh.getVertexPosition(i, point);
            min = Math.min(min, point.applyMatrix4(mesh.matrixWorld).y);
          }
        }
        return min;
      };
      scene.updateMatrixWorld(true);
      const rest = lowest();
      for (const pose of [STANCE, completePose({ kneeL: 60, kneeR: 60 }), completePose({ turn: 45 })]) {
        retarget.pose({ rig: solvePose(pose, spec.proportions), proportions: spec.proportions });
        expect(Math.abs(lowest() - rest), spec.id).toBeLessThan(0.006);
      }
    }
  });

  it('a pointed foot points down and still stands on the floor, a slightly tilted one stays flat (D-161)', async () => {
    const spec = CHARACTERS[4]!;
    const { scene } = await load(spec.id);
    const retarget = createRetarget(THREE, scene, CHARACTER_MODELS[spec.id]!);
    const show = (point: number) => {
      retarget.pose({ rig: solvePose(completePose({ footPointL: point, footPointR: point }), spec.proportions), proportions: spec.proportions });
      return { ankle: worldOf(scene, 'foot.l').y, toes: worldOf(scene, 'toes.l').y };
    };
    const flat = show(0);
    const slight = show(8);
    expect(slight.ankle).toBeCloseTo(flat.ankle, 4);
    expect(slight.toes).toBeCloseTo(flat.toes, 4);
    const pointed = show(50);
    expect(pointed.ankle).toBeGreaterThan(flat.ankle + 0.05);
    expect(pointed.ankle - pointed.toes).toBeGreaterThan(flat.ankle - flat.toes + 0.02);
    expect(pointed.toes).toBeGreaterThan(0);
  });

  it('raised arms shrug the shoulders a little and the hands go above the head', async () => {
    const spec = CHARACTERS[0]!;
    const { scene } = await load(spec.id);
    const retarget = createRetarget(THREE, scene, CHARACTER_MODELS[spec.id]!);
    retarget.pose({ rig: solvePose(STANCE, spec.proportions), proportions: spec.proportions });
    const restShoulder = worldOf(scene, 'upperarm.l');
    retarget.pose({ rig: solvePose(completePose({ armRaiseL: 172, armRaiseR: 172, elbowL: 0, elbowR: 0 }), spec.proportions), proportions: spec.proportions });
    const up = worldOf(scene, 'upperarm.l');
    expect(up.x - restShoulder.x).toBeGreaterThan(0.01);
    expect(up.y - restShoulder.y).toBeGreaterThan(0.02);
    expect(up.distanceTo(restShoulder)).toBeLessThan(0.15);
    expect(worldOf(scene, 'hand.l').y).toBeGreaterThan(worldOf(scene, 'head').y);
  });

  it('the dancers blink and smile, and their hair swings after the head without leaving it (D-166)', async () => {
    for (const spec of CHARACTERS) {
      const { scene } = await load(spec.id);
      const faces: number[][] = [];
      let hair: THREE.Object3D | undefined;
      scene.traverse((node) => {
        const mesh = node as THREE.SkinnedMesh;
        if (mesh.isSkinnedMesh) expect(mesh.geometry.hasAttribute('_kind')).toBe(true);
        if (mesh.morphTargetInfluences) faces.push(mesh.morphTargetInfluences);
        if (node.name === 'hair') hair = node;
      });
      expect(faces.length).toBeGreaterThan(0);
      const retarget = createRetarget(THREE, scene, CHARACTER_MODELS[spec.id]!);
      const lively = createLively(THREE, scene)!;
      let blinked = 0;
      let swung = 0;
      for (let i = 0; i < 240; i++) {
        retarget.pose({ rig: solvePose(completePose({ lean: 25 * Math.sin(i / 6) }), spec.proportions), proportions: spec.proportions });
        lively.step(1 / 30);
        blinked = Math.max(blinked, faces[0]![0]!);
        expect(faces.every((face) => face[0] === faces[0]![0])).toBe(true);
        const turn = hair!.quaternion.angleTo(new THREE.Quaternion());
        expect(Number.isFinite(turn)).toBe(true);
        expect(turn).toBeLessThan(0.75);
        swung = Math.max(swung, turn);
      }
      expect(blinked).toBeGreaterThan(0.8);
      expect(swung).toBeGreaterThan(0.1);
      for (const name of ['hairmid', 'hairtip', 'hairfront']) {
        const lock = scene.getObjectByName(name)!;
        expect(lock.quaternion.angleTo(new THREE.Quaternion()), `${spec.id} ${name}`).toBeLessThan(0.75);
      }
    }
    expect(createLively(THREE, new THREE.Group())).toBeNull();
  });

  it('a small stage is drawn finer than an ordinary screen, a big one and a sharp phone as they are (D-166)', () => {
    expect(finePixels(396, 396, 1)).toBe(2);
    expect(finePixels(390, 230, 2)).toBe(2);
    expect(finePixels(390, 230, 3)).toBe(3);
    expect(finePixels(1920, 1080, 1)).toBe(1);
    const middle = finePixels(700, 700, 1);
    expect(middle).toBeGreaterThan(1);
    expect(700 * 700 * middle * middle).toBeLessThanOrEqual(900_001);
  });

  it('a device that cannot keep up is noticed once; a pause or a single hitch is not slowness (D-166)', () => {
    const at = (gaps: number[]) => {
      const isSlow = createSlowWatch();
      let now = 10;
      return [isSlow(now), ...gaps.map((gap) => isSlow((now += gap)))].filter(Boolean).length;
    };
    expect(at(Array<number>(60).fill(1 / 60))).toBe(0);
    expect(at(Array<number>(60).fill(1 / 30))).toBe(0);
    expect(at(Array<number>(60).fill(0.2))).toBe(1);
    expect(at([0.02, 0.3, 0.02, 0.3, 0.02, 5, 5, 5, 5, 5, 5, 5, 0.02])).toBe(0);
  });

  it('every dancer has five faces, worn in turn: blink, smile, singing and two moods of their own (D-166)', async () => {
    const looks = new Set<string>();
    for (const spec of CHARACTERS) {
      const { scene } = await load(spec.id);
      const moved = [0, 0, 0, 0, 0];
      scene.traverse((node) => {
        const mesh = node as THREE.SkinnedMesh;
        const targets = mesh.geometry?.morphAttributes.position;
        if (!targets) return;
        expect(targets.length).toBe(5);
        targets.forEach((target, face) => {
          for (let i = 0; i < target.count; i++) moved[face] = Math.max(moved[face]!, Math.hypot(target.getX(i), target.getY(i), target.getZ(i)));
        });
      });
      for (const most of moved) expect(most, spec.id).toBeGreaterThan(0.0005);
      looks.add(moved.map((most) => most.toFixed(5)).join(' '));
    }
    expect(looks.size).toBe(CHARACTERS.length);

    const highest = [0, 0, 0, 0, 0];
    for (let clock = 0; clock < 40; clock += 1 / 60) {
      const weights = faceAt(clock);
      weights.forEach((weight, face) => {
        expect(weight).toBeGreaterThanOrEqual(0);
        expect(weight).toBeLessThanOrEqual(1);
        highest[face] = Math.max(highest[face]!, weight);
      });
      // One face at a time: a mood is not mixed with the other one or with singing.
      expect(weights[2] * weights[3] + weights[2] * weights[4] + weights[3] * weights[4]).toBe(0);
    }
    expect(highest.every((weight) => weight > 0.45)).toBe(true);
  });
});
