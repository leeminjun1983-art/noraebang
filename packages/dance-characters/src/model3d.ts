import { bodyHeight, type Mat3, type Proportions, type RigState, type Vec3 } from '@gk/dance-coach';
import type * as Three from 'three';
import { createLively, drawnInk, drawnPaint } from './anime3d';

/**
 * M13 — rigged 3D models of the characters (glTF, one skin with the same 23 bones in all of them).
 * The dance itself still comes from the common rig (@gk/dance-coach): each frame, the bones of
 * the model are turned so that every limb points where the rig's limb points. The models keep
 * their own (big-head) proportions; only directions are copied.
 *
 * Models (D-166): made from CC0 VRoid samples, drawn as in an animation (anime3d.ts), on the bone
 * names of the CC0 "KayKit Adventurers" skeleton (D-092). See apps/web/public/dance/models/NOTICE.txt.
 */

/**
 * How far the shoulders move (model units, frame of the chest) when the arms go up or across the
 * face: a small shrug, as a person does, so that raised arms clear the head and hair.
 */
export interface ShoulderLift {
  /** Arms straight up: outward and up. */
  overheadOut: number;
  overheadUp: number;
  /** Hands at the head: outward only. */
  headOut: number;
  /** Arm across the face: the shoulder comes forward (for the right arm; the left is its mirror). */
  across: Vec3;
  /** Height of the crown (model units) when something stands above it: ears, a topknot or a hat must not make the body smaller. */
  crown?: number;
}

/** The performers share adult proportions (about 1.7–1.9 model units tall), so one shrug fits all. */
const PERFORMER: ShoulderLift = Object.freeze({ overheadOut: 0.03, overheadUp: 0.05, headOut: 0.02, across: [-0.01, 0.02, 0.06] as Vec3 });
/** The characters of D-205: every file has its crown at the same height. */
const CROWNED: ShoulderLift = Object.freeze({ ...PERFORMER, crown: 1.8 });

/** How the simple shapes are lit while a model loads (the models bring their own shading, anime3d.ts). */
export interface CharacterLook {
  ambient: number;
  key: number;
  keyDirection: Vec3;
}

export const CHARACTER_LOOK: CharacterLook = Object.freeze({ ambient: 0.78, key: 1.32, keyDirection: [-0.36, 0.48, 0.8] as Vec3 });

/** Changes whenever the model files change, so browsers do not pair a cached old model with new parameters. Add it to the model URL. */
export const CHARACTER_MODEL_VERSION = 'anime-4';

export const CHARACTER_MODELS: Readonly<Record<string, ShoulderLift>> = Object.freeze({
  basic: PERFORMER,
  idol: PERFORMER,
  haru: PERFORMER,
  ninja: PERFORMER,
  animal: PERFORMER,
  bella: PERFORMER,
  robot: PERFORMER,
  mori: PERFORMER,
  cherry: PERFORMER,
  rena: PERFORMER,
  luna: CROWNED,
  kai: CROWNED,
  teo: CROWNED,
  ming: CROWNED,
  elia: CROWNED,
  leo: CROWNED,
  zara: CROWNED,
  momo: CROWNED,
  neo: CROWNED,
  hangyeol: CROWNED,
});

export const hasCharacterModel = (id: string): boolean => Object.prototype.hasOwnProperty.call(CHARACTER_MODELS, id);

const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Heel and tip of the shoes, forward of the ankle (model units; all share the size). */
const SOLE = [-0.05, 0.15] as const;

/**
 * Pitch of a foot (radians) as it is shown: a camera reads a flat foot as a little up or down, so
 * the first 20 degrees are left out (the middle reading of a whole song was 19) and only a foot that is really pointed or pulled up shows it.
 */
const FOOT_REST = (20 * Math.PI) / 180;
const settle = (pitch: number): number => Math.sign(pitch) * Math.max(0, Math.abs(pitch) - FOOT_REST);

/** The texture of a model, taken out of the file so the loader does not fetch a blob: URL (CSP). */
interface Unpacked {
  file: ArrayBuffer;
  png: Uint8Array | null;
}

/** Remove the base color texture from the materials of a binary glTF and hand back its PNG. */
export function unpackGlb(data: ArrayBuffer): Unpacked {
  const view = new DataView(data);
  if (data.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('not a binary glTF file');
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) throw new Error('glTF: JSON chunk missing');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength))) as {
    materials?: { pbrMetallicRoughness?: { baseColorTexture?: { index: number } } }[];
    textures?: { source?: number }[];
    images?: { bufferView?: number }[];
    bufferViews?: { byteOffset?: number; byteLength: number }[];
  };
  const binStart = 20 + jsonLength;
  let png: Uint8Array | null = null;
  for (const material of json.materials ?? []) {
    const ref = material.pbrMetallicRoughness?.baseColorTexture;
    if (!ref) continue;
    const image = json.images?.[json.textures?.[ref.index]?.source ?? -1];
    const slice = image?.bufferView === undefined ? undefined : json.bufferViews?.[image.bufferView];
    if (slice && !png) png = new Uint8Array(data, binStart + 8 + (slice.byteOffset ?? 0), slice.byteLength);
    delete material.pbrMetallicRoughness!.baseColorTexture;
  }
  // The loader only reads images that a material uses; the bytes can stay in the binary chunk.
  let text = JSON.stringify(json);
  while (new TextEncoder().encode(text).length % 4 !== 0) text += ' ';
  const head = new TextEncoder().encode(text);
  const rest = new Uint8Array(data, binStart);
  const out = new Uint8Array(20 + head.length + rest.length);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, 0x46546c67, true);
  outView.setUint32(4, 2, true);
  outView.setUint32(8, out.length, true);
  outView.setUint32(12, head.length, true);
  outView.setUint32(16, 0x4e4f534a, true);
  out.set(head, 20);
  out.set(rest, 20 + head.length);
  return { file: out.buffer, png: png ? png.slice() : null };
}

export interface FigureInput {
  rig: RigState;
  proportions: Proportions;
}

export interface LoadedModel {
  readonly root: Three.Object3D;
  pose(input: FigureInput): void;
  /** D-247: for slow devices: about half the work, without the ink lines and with a still face. */
  simplify(): void;
  dispose(): void;
}

type ThreeModule = typeof Three;

const LIMBS = [
  // bone, the joint it starts at, the joint it points to, the bone whose turn it inherits
  ['upperarm.l', 'shoulderL', 'elbowL', 'chest'],
  ['lowerarm.l', 'elbowL', 'wristL', 'upperarm.l'],
  ['wrist.l', 'wristL', 'handL', 'lowerarm.l'],
  ['upperarm.r', 'shoulderR', 'elbowR', 'chest'],
  ['lowerarm.r', 'elbowR', 'wristR', 'upperarm.r'],
  ['wrist.r', 'wristR', 'handR', 'lowerarm.r'],
  ['upperleg.l', 'hipL', 'kneeL', 'hips'],
  ['lowerleg.l', 'kneeL', 'ankleL', 'upperleg.l'],
  ['foot.l', 'ankleL', 'toeL', 'lowerleg.l'],
  ['upperleg.r', 'hipR', 'kneeR', 'hips'],
  ['lowerleg.r', 'kneeR', 'ankleR', 'upperleg.r'],
  ['foot.r', 'ankleR', 'toeR', 'lowerleg.r'],
] as const;

/** The bone each bone's direction is measured to (its child along the limb). */
const NEXT: Readonly<Record<string, string>> = {
  'upperarm.l': 'lowerarm.l',
  'lowerarm.l': 'wrist.l',
  'wrist.l': 'hand.l',
  'upperarm.r': 'lowerarm.r',
  'lowerarm.r': 'wrist.r',
  'wrist.r': 'hand.r',
  'upperleg.l': 'lowerleg.l',
  'lowerleg.l': 'foot.l',
  'foot.l': 'toes.l',
  'upperleg.r': 'lowerleg.r',
  'lowerleg.r': 'foot.r',
  'foot.r': 'toes.r',
};

/** Turns the model's skeleton to follow the rig. Exported for tests: plain Three.js objects only. */
export function createRetarget(THREE: ThreeModule, scene: Three.Object3D, lift: ShoulderLift): { pose(input: FigureInput): void; height: number } {
  // The loader drops the dots of glTF node names (upperarm.l → upperarml): match without them.
  const plain = (name: string) => name.replace(/[.]/g, '');
  const found = new Map<string, Three.Bone>();
  scene.traverse((node) => {
    if ((node as Three.Bone).isBone) found.set(plain(node.name), node as Three.Bone);
  });
  const need = ['root', 'hips', 'spine', 'chest', 'head', ...Object.keys(NEXT), ...Object.values(NEXT)];
  const bones = new Map<string, Three.Bone>();
  for (const name of need) {
    const match = found.get(plain(name));
    if (!match) throw new Error(`model: bone ${name} missing`);
    bones.set(name, match);
  }
  const bone = (name: string) => bones.get(name)!;

  scene.updateMatrixWorld(true);
  const bindLocalP = new Map<string, Three.Vector3>();
  const bindWorldQ = new Map<string, Three.Quaternion>();
  const bindWorldP = new Map<string, Three.Vector3>();
  for (const [name, b] of bones) {
    bindLocalP.set(name, b.position.clone());
    bindWorldQ.set(name, b.getWorldQuaternion(new THREE.Quaternion()));
    // Positions in the space of the model (whatever holds and scales it).
    bindWorldP.set(name, scene.worldToLocal(b.getWorldPosition(new THREE.Vector3())));
  }
  const bindDir = new Map<string, Three.Vector3>();
  for (const [name, next] of Object.entries(NEXT)) bindDir.set(name, bindWorldP.get(next)!.clone().sub(bindWorldP.get(name)!).normalize());
  const box = new THREE.Box3().setFromObject(scene).applyMatrix4(scene.matrixWorld.clone().invert());
  const height = Math.max(0.01, (lift.crown ?? box.max.y) - Math.min(0, box.min.y));
  const chestInverse = bindWorldQ.get('chest')!.clone().invert();

  const basis = new THREE.Matrix4();
  const fromMat = (m: Mat3, out: Three.Quaternion) => {
    basis.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
    return out.setFromRotationMatrix(basis);
  };
  const qPelvis = new THREE.Quaternion();
  const qChest = new THREE.Quaternion();
  const qHead = new THREE.Quaternion();
  const qSpine = new THREE.Quaternion();
  const qChestInverse = new THREE.Quaternion();
  /** Turn of each bone away from the bind pose, in the world of the model. */
  const delta = new Map<string, Three.Quaternion>();
  const world = new Map<string, Three.Quaternion>();
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const swing = new THREE.Quaternion();
  const tip = new THREE.Quaternion();
  const SIDEWAYS = new THREE.Vector3(1, 0, 0);
  const inverse = new THREE.Quaternion();
  const offset = new THREE.Vector3();
  const vec = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);

  const setWorld = (name: string, turn: Three.Quaternion) => {
    delta.set(name, turn.clone());
    world.set(name, turn.clone().multiply(bindWorldQ.get(name)!));
  };
  const applyLocal = (name: string, parent: string) => {
    inverse.copy(world.get(parent)!).invert();
    bone(name).quaternion.copy(inverse.multiply(world.get(name)!));
  };

  const shoulderShift = (side: 1 | -1, rig: RigState, out: Three.Vector3) => {
    const j = rig.joints;
    const s = side === 1 ? 'L' : 'R';
    v1.copy(vec(j[`elbow${s}`])).sub(vec(j[`shoulder${s}`])).normalize().applyQuaternion(qChestInverse);
    const overhead = smooth(0.35, 0.95, v1.y);
    const headSize = Math.max(1e-4, vec(j.head).distanceTo(vec(j.neck)));
    const near = 1 - smooth(1.4, 2.6, vec(j[`wrist${s}`]).distanceTo(vec(j.head)) / headSize);
    v0.copy(vec(j[`wrist${s}`])).sub(vec(j.neck)).applyQuaternion(qChestInverse);
    const across = near * smooth(0, 0.3, (-side * v0.x) / headSize);
    const outward = Math.max(lift.overheadOut * overhead, lift.headOut * near * (1 - across));
    // lift.across is given for the right arm (side −1); the left arm is its mirror image.
    out.set(side * (outward - lift.across[0] * across), lift.overheadUp * overhead + lift.across[1] * across, lift.across[2] * across);
    return out.applyQuaternion(chestInverse);
  };

  return {
    height,
    pose({ rig, proportions }: FigureInput) {
      const j = rig.joints;
      fromMat(rig.frames.pelvis, qPelvis);
      fromMat(rig.frames.chest, qChest);
      fromMat(rig.frames.head, qHead);
      qSpine.copy(qPelvis).slerp(qChest, 0.5);
      qChestInverse.copy(qChest).invert();

      world.set('root', bindWorldQ.get('root')!.clone());
      setWorld('hips', qPelvis);
      setWorld('spine', qSpine);
      setWorld('chest', qChest);
      setWorld('head', qHead);
      for (const [name, from, to, parent] of LIMBS) {
        v1.copy(vec(j[to])).sub(vec(j[from]));
        if (name.startsWith('foot.')) {
          // A flat foot of the rig is level, but the model's foot bone points down to the toes:
          // match the heading and the pitch of the foot, not the bone itself (D-161).
          v1.normalize();
          const pitch = settle(Math.asin(Math.min(1, Math.max(-1, -v1.y))));
          v0.copy(bindDir.get(name)!).setY(0);
          v1.setY(0);
          if (v0.lengthSq() < 1e-12 || v1.lengthSq() < 1e-12) swing.identity();
          else swing.setFromUnitVectors(v0.normalize(), v1.normalize());
          setWorld(name, swing.multiply(tip.setFromAxisAngle(SIDEWAYS, pitch)));
          continue;
        }
        const inherited = delta.get(parent)!;
        v0.copy(bindDir.get(name)!).applyQuaternion(inherited);
        if (v1.lengthSq() < 1e-12) swing.identity();
        else swing.setFromUnitVectors(v0, v1.normalize());
        setWorld(name, swing.multiply(inherited));
      }
      for (const side of ['l', 'r'] as const) {
        setWorld(`hand.${side}`, delta.get(`wrist.${side}`)!);
        setWorld(`toes.${side}`, delta.get(`foot.${side}`)!);
      }
      applyLocal('hips', 'root');
      applyLocal('spine', 'hips');
      applyLocal('chest', 'spine');
      applyLocal('head', 'chest');
      for (const [name, , , parent] of LIMBS) applyLocal(name, parent);
      for (const side of ['l', 'r'] as const) {
        applyLocal(`hand.${side}`, `wrist.${side}`);
        applyLocal(`toes.${side}`, `foot.${side}`);
      }
      bone('upperarm.l').position.copy(bindLocalP.get('upperarm.l')!).add(shoulderShift(1, rig, offset));
      bone('upperarm.r').position.copy(bindLocalP.get('upperarm.r')!).add(shoulderShift(-1, rig, offset));

      // Travel along the floor, then stand the lower foot where it stood in the bind pose (jumps lift it).
      const scale = bodyHeight(proportions) / height;
      const hips = bone('hips');
      hips.position.copy(bindLocalP.get('hips')!);
      hips.position.x += j.pelvis[0] / scale;
      hips.position.z += j.pelvis[2] / scale;
      scene.updateMatrixWorld(true);
      // In the space of the model itself: the holder that scales it to the stage is left out.
      // The lowest point of either sole (heel or toe) stands on the floor.
      let sole = Infinity;
      for (const name of ['foot.l', 'foot.r'] as const) {
        const ankle = scene.worldToLocal(bone(name).getWorldPosition(v0)).y;
        for (const z of SOLE) sole = Math.min(sole, ankle + v1.set(0, -bindWorldP.get(name)!.y, z).applyQuaternion(delta.get(name)!).y);
      }
      // How far the rig is above the floor: a foot on its toes still stands on it.
      const clear = (ankle: Vec3, toe: Vec3) => Math.min(ankle[1] - proportions.foot, toe[1]);
      const jump = Math.max(0, Math.min(clear(j.ankleL, j.toeL), clear(j.ankleR, j.toeR))) / scale;
      hips.position.y += jump - sole;
      scene.updateMatrixWorld(true);
    },
  };
}

/** Load one model. The returned object is drawn at the size of a body with the given proportions. */
export async function loadCharacterModel(THREE: ThreeModule, url: string, id: string, signal?: AbortSignal): Promise<LoadedModel> {
  const lift = CHARACTER_MODELS[id];
  if (!lift) throw new Error(`no model for ${id}`);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`model ${id}: HTTP ${response.status}`);
  const { file, png } = unpackGlb(await response.arrayBuffer());
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().parseAsync(file, '');
  let texture: Three.Texture | null = null;
  if (png) {
    const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
    texture = new THREE.Texture(bitmap as unknown as HTMLImageElement);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
  }
  const materials: Three.Material[] = [];
  const geometries: Three.BufferGeometry[] = [];
  const skeletons = new Set<Three.Skeleton>();
  const drawn: Three.SkinnedMesh[] = [];
  const overlays = new Set<Three.Mesh>();
  gltf.scene.traverse((node) => {
    const mesh = node as Three.Mesh;
    if (!mesh.isMesh) return;
    // See-through parts (lashes, brows, irises) are marked in the file.
    if ((mesh.material as Three.Material).transparent) overlays.add(mesh);
    for (const old of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) old.dispose();
    const paint = drawnPaint(THREE, texture, overlays.has(mesh));
    mesh.material = paint;
    mesh.frustumCulled = false;
    materials.push(paint);
    geometries.push(mesh.geometry);
    const skinned = node as Three.SkinnedMesh;
    if (!skinned.isSkinnedMesh) return;
    skeletons.add(skinned.skeleton);
    if (!overlays.has(mesh)) drawn.push(skinned);
  });
  // The outline: the same mesh a little thicker, seen from inside.
  const line = drawnInk(THREE, texture);
  materials.push(line);
  const edges: Three.SkinnedMesh[] = [];
  for (const mesh of drawn) {
    const edge = new THREE.SkinnedMesh(mesh.geometry, line);
    edge.bind(mesh.skeleton, mesh.bindMatrix);
    edge.frustumCulled = false;
    // The outline of the face blinks and smiles with it.
    edge.morphTargetInfluences = mesh.morphTargetInfluences;
    mesh.parent!.add(edge);
    edges.push(edge);
  }
  const release = () => {
    for (const geometry of geometries) geometry.dispose();
    for (const paint of materials) paint.dispose();
    // The bone texture of a skinned mesh is not freed with its geometry or material.
    for (const skeleton of skeletons) skeleton.dispose();
    texture?.dispose();
    (texture?.image as ImageBitmap | undefined)?.close?.();
  };
  let retarget: ReturnType<typeof createRetarget>;
  try {
    retarget = createRetarget(THREE, gltf.scene, lift);
  } catch (error) {
    release();
    throw error;
  }
  const lively = createLively(THREE, gltf.scene, Object.keys(CHARACTER_MODELS).indexOf(id) * 1.7);
  let before = performance.now();
  const holder = new THREE.Group();
  holder.add(gltf.scene);
  let size = -1;
  return {
    root: holder,
    pose(input) {
      const height = bodyHeight(input.proportions);
      if (height !== size) {
        holder.scale.setScalar(height / retarget.height);
        size = height;
      }
      retarget.pose(input);
      const now = performance.now();
      lively?.step((now - before) / 1000);
      before = now;
    },
    simplify() {
      for (const edge of edges) edge.removeFromParent();
      for (const geometry of geometries) {
        // The targets are in a texture of the geometry, which goes with it; it is made anew without them.
        geometry.dispose();
        geometry.morphAttributes = {};
      }
      for (const paint of materials) paint.needsUpdate = true;
    },
    dispose: release,
  };
}
