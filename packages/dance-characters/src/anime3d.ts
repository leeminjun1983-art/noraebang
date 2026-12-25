import type * as Three from 'three';

/**
 * M13 (D-166) — the look and the small movements of the dancers, drawn as in an animation.
 *
 * Their model files say for each point what it is, in the attribute `_KIND`:
 *   x  0 skin · 1/3 hair · 2/3 clothes · 1 parts of the face (eyes, mouth, brows: never shaded)
 *   y  thickness of the outline there, 0–1
 *   zw the direction the hair is lit from, as an octahedral normal
 * They also bring a `hair` bone and morph targets of the face: blink, smile, singing mouth, and two
 * moods of the character's own (a wink, a laugh, a surprise …).
 */

type ThreeModule = typeof Three;

/** Outline at full thickness (model units; a body is about 1.8 tall). */
const OUTLINE = 0.0043;
/** How far the outline is pushed back (steps of the depth buffer). */
const INK_BACK = 400;

/** Two flat tones, as in a drawn picture, and a band of shine round the hair. `overlay` is for the see-through parts of the face. */
export function drawnPaint(THREE: ThreeModule, map: Three.Texture | null, overlay: boolean): Three.Material {
  const paint = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, transparent: overlay, depthWrite: !overlay, alphaTest: overlay ? 0.01 : 0.5 });
  paint.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _kind;\nvarying float vKind;\nvarying vec3 vPlace;')
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        // Hair is lit as one round mass, not lock by lock: its light comes from the normal kept in zw.
        if (_kind.x > 0.2 && _kind.x < 0.5) {
          vec2 packed = _kind.zw * 2.0 - 1.0;
          vec3 round_ = vec3(packed, 1.0 - abs(packed.x) - abs(packed.y));
          if (round_.z < 0.0) round_.xy = (1.0 - abs(round_.yx)) * vec2(round_.x < 0.0 ? -1.0 : 1.0, round_.y < 0.0 ? -1.0 : 1.0);
          objectNormal = normalize(round_);
        }`,
      )
      .replace('#include <project_vertex>', '#include <project_vertex>\nvKind = _kind.x * 3.0;\nvPlace = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vKind;\nvarying vec3 vPlace;')
      .replace(
        '#include <opaque_fragment>',
        `vec3 facing = normalize(vNormal);
        if (!gl_FrontFacing && vKind < 0.5) facing = -facing;
        float light = dot(facing, normalize(vec3(-0.42, 0.62, 0.78)));
        // The face (above 1.5) stays bright; clothes fall into shadow first.
        vec3 shade = vKind < 0.5 ? vec3(0.93, 0.74, 0.68) : vKind < 1.5 ? vec3(0.62, 0.60, 0.66) : vec3(0.80, 0.80, 0.88);
        float start = vKind < 0.5 ? (vPlace.y > 1.50 ? -0.42 : -0.12) : vKind < 1.5 ? 0.02 : 0.20;
        float lit = vKind > 2.5 ? 1.0 : smoothstep(start - 0.05, start + 0.05, light);
        outgoingLight = diffuseColor.rgb * mix(shade, vec3(1.0), lit);
        if (vKind > 0.5 && vKind < 1.5) {
          float around = atan(vPlace.x, vPlace.z + 0.02);
          float strands = sin(around * 23.0) * 0.55 + sin(around * 57.0 + 1.3) * 0.45;
          // A few jagged patches at different heights: an even ring would look like a wig.
          float patches = smoothstep(-0.55, 0.15, sin(around * 6.1 + 0.9) + 0.45 * sin(around * 13.0));
          float height = 1.722 + 0.012 * sin(around * 2.6 + 0.5);
          float band = smoothstep(0.016, 0.004, abs(vPlace.y - height + strands * 0.014)) * smoothstep(-0.05, 0.25, strands) * smoothstep(0.2, 0.55, facing.z) * patches;
          outgoingLight = mix(outgoingLight, diffuseColor.rgb * 1.35 + vec3(0.17, 0.16, 0.18), band * 0.7);
        }
        #include <opaque_fragment>`,
      );
  };
  return paint;
}

/** The outline: brown round the skin, elsewhere a dark tone of the colour it surrounds. */
export function drawnInk(THREE: ThreeModule, map: Three.Texture | null): Three.Material {
  // Pushed back a little: strands that lie on each other hide each other's lines, which would show through as dots.
  const ink = new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: INK_BACK });
  ink.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _kind;\nvarying vec2 vKind;')
      .replace('#include <begin_vertex>', `vKind = _kind.xy;\nvec3 transformed = position + normal * ${OUTLINE.toFixed(5)} * _kind.y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vKind;')
      .replace('#include <opaque_fragment>', 'if (vKind.y < 0.18) discard;\noutgoingLight = vKind.x < 0.17 ? vec3(0.13, 0.045, 0.035) : diffuseColor.rgb * 0.10 + vec3(0.006, 0.004, 0.006);\n#include <opaque_fragment>');
  };
  return ink;
}

/** Seconds between two blinks, and how long one takes. */
const BLINK_EVERY = 3.3;
const BLINK = 0.2;
/** One round of faces (seconds): the first mood, singing, the second mood, singing. */
const FACES = 10;
const MOODS = [[1.2, 3.1], [6.0, 7.6]] as const;
const SINGING = [[3.4, 5.7], [7.9, 9.8]] as const;
const FACE_EASE = 0.22;

/** 0–1: how far a face that is worn from `from` to `to` is there at `time`. */
const worn = (time: number, [from, to]: readonly [number, number]): number => {
  const x = Math.min(1, Math.max(0, Math.min(time - from, to - time) / FACE_EASE));
  return x * x * (3 - 2 * x);
};

/** Weights of the morph targets at a time: blink, smile, singing, first mood, second mood. */
export function faceAt(clock: number): [number, number, number, number, number] {
  const time = clock % FACES;
  const first = worn(time, MOODS[0]);
  const second = worn(time, MOODS[1]);
  const plain = 1 - Math.max(first, second);
  const since = clock % BLINK_EVERY;
  // A mood may close the eyes itself: no blink on top of it.
  const blink = since < BLINK ? Math.sin((since / BLINK) * Math.PI) * plain : 0;
  const smile = (0.25 + 0.25 * Math.sin(clock * 1.1)) * plain;
  const syllable = 0.5 - 0.5 * Math.cos(clock * 11);
  const singing = Math.max(worn(time, SINGING[0]), worn(time, SINGING[1])) * syllable * (0.7 + 0.3 * Math.sin(clock * 2.3));
  return [blink, smile, singing, first, second];
}

/**
 * A lock of hair as a pendulum on a bone. The locks of long hair hang on each other, so a turn of
 * the head runs down to the tips.
 */
interface Lock {
  /** Bone of the model. Short hair has the bones too, with nothing on them. */
  bone: string;
  /** Length of the pendulum (model units). */
  length: number;
  /** How hard it is pulled back, and how fast it comes to rest. Softer towards the tips. */
  spring: number;
  damping: number;
  /** How much it hangs straight down rather than along what it hangs on (0–1). */
  hang: number;
  /** The furthest it swings away from what it hangs on (radians). */
  swing: number;
  /** It stays behind the chest, or in front of it. */
  side: 'back' | 'front';
}

const LOCKS: readonly Lock[] = [
  { bone: 'hair', length: 0.16, spring: 130, damping: 7, hang: 0.45, swing: 0.42, side: 'back' },
  { bone: 'hairmid', length: 0.15, spring: 75, damping: 4.5, hang: 0.5, swing: 0.32, side: 'back' },
  { bone: 'hairtip', length: 0.14, spring: 55, damping: 3.6, hang: 0.4, swing: 0.42, side: 'back' },
  { bone: 'hairfront', length: 0.2, spring: 80, damping: 4, hang: 0.5, swing: 0.35, side: 'front' },
];
const SPRING_STEP = 1 / 120;

/** Hair that swings after the head and a face that changes. `offset` (seconds) keeps dancers side by side from making the same face at once. Null for a model without a hair bone. */
export function createLively(THREE: ThreeModule, scene: Three.Object3D, offset = 0): { step(seconds: number): void } | null {
  const named = new Map<string, Three.Object3D>();
  const faces: number[][] = [];
  scene.traverse((node) => {
    named.set(node.name, node);
    const influences = (node as Three.Mesh).morphTargetInfluences;
    if (influences && influences.length >= 2 && !faces.includes(influences)) faces.push(influences);
  });
  const chest = named.get('chest');
  const locks = LOCKS.flatMap((lock) => {
    const bone = named.get(lock.bone);
    return bone?.parent ? [{ ...lock, bone, parent: bone.parent, tip: new THREE.Vector3(), speed: new THREE.Vector3(), started: false }] : [];
  });
  if (!chest || locks.length === 0) return null;

  const pivot = new THREE.Vector3();
  const rest = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const pull = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion();
  const chestTurn = new THREE.Quaternion();
  const chestBack = new THREE.Quaternion();
  const swing = new THREE.Quaternion();
  let clock = 0.6 + offset;

  return {
    step(seconds) {
      const passed = Math.min(0.1, Math.max(0, seconds));
      clock += passed;
      const weights = faceAt(clock);
      for (const face of faces) for (let i = 0; i < face.length; i++) face[i] = weights[i] ?? 0;

      // In the space of the model: its size on the stage does not change the swing.
      scene.updateMatrixWorld(true);
      scene.getWorldQuaternion(inverse).invert();
      chest.getWorldQuaternion(chestTurn).premultiply(inverse);
      chestBack.copy(chestTurn).invert();
      // From the head down: each lock hangs on the one before it.
      for (const lock of locks) {
        const { bone, tip, speed, length } = lock;
        scene.worldToLocal(bone.getWorldPosition(pivot));
        lock.parent.getWorldQuaternion(parentTurn).premultiply(inverse);
        rest.set(0, -1, 0).applyQuaternion(parentTurn);
        goal.copy(rest).multiplyScalar(1 - lock.hang);
        goal.y -= lock.hang;
        if (goal.lengthSq() < 1e-6) goal.copy(rest);
        goal.setLength(length).add(pivot);
        if (!lock.started || tip.distanceTo(goal) > length * 1.2) {
          tip.copy(goal);
          speed.set(0, 0, 0);
          lock.started = true;
        }
        for (let left = passed; left > 1e-6; left -= SPRING_STEP) {
          const dt = Math.min(SPRING_STEP, left);
          speed.addScaledVector(pull.copy(goal).sub(tip), lock.spring * dt).multiplyScalar(Math.exp(-lock.damping * dt));
          tip.addScaledVector(speed, dt).sub(pivot).setLength(length).add(pivot);
        }
        const direction = pull.copy(tip).sub(pivot).normalize();
        const angle = rest.angleTo(direction);
        if (angle > lock.swing) direction.lerpVectors(rest, direction, lock.swing / angle).normalize();
        direction.applyQuaternion(chestBack);
        if (lock.side === 'back' && direction.z > -0.03) direction.setZ(-0.03).normalize();
        if (lock.side === 'front' && direction.z < 0) direction.setZ(0).normalize();
        direction.applyQuaternion(chestTurn);
        swing.setFromUnitVectors(rest, direction).multiply(parentTurn);
        bone.quaternion.copy(parentTurn.invert()).multiply(swing);
        bone.updateMatrixWorld(true);
      }
    },
  };
}
