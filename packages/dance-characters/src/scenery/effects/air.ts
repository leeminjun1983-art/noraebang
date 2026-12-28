import type * as Three from 'three';
import { AIR_LAYER, type Air, type AirContext, type AirSpec, type BeamSpec, type SceneryFrame } from '../types';

/**
 * Beams of lamps in the mist, haze over the ground, rain.
 *
 * Built to be cheap: no extra passes and no ray marching. All beams are one draw call, all rain
 * another; the graphics chip moves the drops. Everything only adds light, so it looks the same
 * with and without the second pass. Built to keep the dance readable: haze lies behind the
 * dancer, and of beams and rain that would lie over the dancer only a trace (`KEEP`) is drawn.
 */

/** What is left of the rain and the beams in front of the dancer. */
const KEEP = 0.12;
/** The place kept clear: half its width and its height, enough for raised arms. */
const CLEAR_HALF = 0.6;
const CLEAR_HEIGHT = 1.25;
/** Speed of the rain (body heights a second). */
const FALL = 4.6;
/** Radius of a beam at the lamp. */
const LAMP = 0.035;
/** Raindrops for each ring on the floor. */
const DROPS_PER_RING = 12;

type InstancedMesh = Three.Mesh<Three.InstancedBufferGeometry, Three.ShaderMaterial>;

/** Soft clouds that repeat without a seam. */
export function cloudPixels(size: number, random: () => number): Uint8Array {
  const sum = new Float32Array(size * size);
  let total = 0;
  for (let cells = 4, weight = 1; cells <= 32; cells *= 2, weight *= 0.5) {
    const grid = Array.from({ length: cells * cells }, random);
    const at = (x: number, y: number) => grid[(y % cells) * cells + (x % cells)]!;
    const ease = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * cells;
        const v = (y / size) * cells;
        const i = Math.floor(u);
        const j = Math.floor(v);
        const a = ease(u - i);
        const b = ease(v - j);
        sum[y * size + x]! += weight * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
      }
    }
    total += weight;
  }
  return Uint8Array.from(sum, (value) => Math.round((value / total) * 255));
}

/** The far end of a beam at a moment. Lamps with a sweep turn to the left and right as the viewer sees them, and rest when the visitor wants calm. */
export function beamEnd({ from, to, sweep }: BeamSpec, { drift, calm }: Pick<SceneryFrame, 'drift' | 'calm'>): [number, number, number] {
  if (!sweep || calm || !(sweep.beats > 0)) return [to[0], to[1], to[2]];
  const angle = ((sweep.degrees * Math.PI) / 180) * Math.sin((drift / sweep.beats) * Math.PI * 2 + (sweep.phase ?? 0));
  const x = to[0] - from[0];
  const y = to[1] - from[1];
  return [from[0] + x * Math.cos(angle) - y * Math.sin(angle), from[1] + x * Math.sin(angle) + y * Math.cos(angle), to[2]];
}

/** How much of a point is shown: less where it would lie over the dancer, seen from the camera. */
const CLEAR = /* glsl */ `
  uniform vec4 uClear; // x, z, half width, height
    float shown(vec3 at) {
    vec3 ray = at - cameraPosition;
    vec3 seen = cameraPosition + ray * ((uClear.y - cameraPosition.z) / min(ray.z, -1e-3));
    float over = (1.0 - smoothstep(uClear.z * 0.75, uClear.z * 1.25, abs(seen.x - uClear.x)))
      * (1.0 - smoothstep(uClear.w, uClear.w + 0.25, seen.y))
      * smoothstep(uClear.y - 0.6, uClear.y - 0.3, at.z);
    return mix(1.0, ${KEEP.toFixed(2)}, over);
  }`;

const ENDING = /* glsl */ `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>`;

const BEAM_VERTEX = /* glsl */ `
  attribute vec3 aFrom;
  attribute vec3 aTo;
  attribute vec4 aTint; // colour, strength
  attribute vec2 aRadius;
  varying vec3 vAt;
  varying vec3 vOut;
  varying vec3 vAxis;
  varying float vAlong;
  varying vec4 vTint;
  varying float vSpread;
  void main() {
    vAxis = normalize(aTo - aFrom);
    vec3 side = normalize(cross(vAxis, abs(vAxis.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 other = cross(side, vAxis);
    vAlong = position.y;
    vOut = side * position.x + other * position.z;
    float radius = mix(aRadius.x, aRadius.y, vAlong);
    vAt = mix(aFrom, aTo, vAlong) + vOut * radius;
    vTint = aTint;
    // The same light on a wider disc is weaker.
    vSpread = aRadius.x / radius;
    gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0);
  }`;

const BEAM_FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  varying vec3 vAt;
  varying vec3 vOut;
  varying vec3 vAxis;
  varying float vAlong;
  varying vec4 vTint;
  varying float vSpread;
  ${CLEAR}
  void main() {
    // How much lit air lies behind this point: most in the middle of the beam, none at its edge.
    vec3 view = normalize(cameraPosition - vAt);
    vec3 across = view - vAxis * dot(view, vAxis);
    float depth = clamp(dot(normalize(vOut), across / max(length(across), 1e-3)), 0.0, 1.0);
    float light = depth * depth * depth * mix(0.12, 1.0, vSpread) * smoothstep(1.0, 0.25, vAlong) * smoothstep(0.0, 0.02, vAlong);
    // A beam from above melts into the floor instead of ending in a hard line.
    if (vAxis.y < 0.0) light *= smoothstep(0.0, 0.45, vAt.y);
    #ifdef DUST
    float dust = texture2D(uNoise, vec2(vAt.x * 0.45 + uTime * 0.018, vAt.y * 0.45 - uTime * 0.03)).r;
    light *= 0.55 + 0.9 * dust;
    #endif
    gl_FragColor = vec4(vTint.rgb * light * vTint.a * shown(vAt), 1.0);
    ${ENDING}
  }`;

const RAIN_VERTEX = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform float uPixel; // size of a pixel at distance 1
  uniform float uWind;
  #if LAMPS > 0
  uniform vec3 uFrom[LAMPS];
  uniform vec3 uTo[LAMPS];
  uniform vec4 uTint[LAMPS];
  uniform vec2 uRadius[LAMPS];
  #endif
  uniform vec3 uMin;
  uniform vec3 uMax;
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec3 vLight;
  varying vec2 vUv;
  ${CLEAR}
  void main() {
    float speed = ${FALL.toFixed(1)} * (0.8 + 0.4 * aSeed.w);
    float tall = uMax.y - uMin.y;
    float fall = aSeed.y * tall + uTime * speed;
    float turn = floor(fall / tall);
    float high = tall - mod(fall, tall);
    // Each time a drop starts again it falls somewhere else.
    vec2 spot = fract(aSeed.xz + turn * vec2(0.618, 0.414));
    vec3 at = vec3(mix(uMin.x, uMax.x, spot.x), uMin.y + high, mix(uMin.z, uMax.z, spot.y));
    vec3 way = normalize(vec3(uWind / ${FALL.toFixed(1)}, -1.0, 0.0));
    at.x -= way.x * high;
    float away = max(cameraPosition.z - at.z, 0.5);
    // Never thinner than a pixel, or the streaks would flicker: paler instead.
    float thin = 0.0022;
    float wide = max(thin, away * uPixel * 1.1);
    float size = 0.14 + 0.18 * aSeed.w;
    vLight = uColor * 0.4;
    #if LAMPS > 0
    for (int i = 0; i < LAMPS; i++) {
      vec3 axis = uTo[i] - uFrom[i];
      float along = clamp(dot(at - uFrom[i], axis) / dot(axis, axis), 0.0, 1.0);
      float off = length(at - uFrom[i] - axis * along);
      float radius = mix(uRadius[i].x, uRadius[i].y, along);
      vLight += uTint[i].rgb * uTint[i].a * 2.2 * (1.0 - smoothstep(radius * 0.4, radius * 1.1, off)) * (1.0 - along * 0.7);
    }
    #endif
    vLight *= uStrength * (thin / wide) * shown(at) * smoothstep(0.0, 0.15, high);
    vUv = uv;
    at += way * (uv.y - 0.5) * size + vec3(1.0, 0.0, 0.0) * (uv.x - 0.5) * wide;
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }`;

const RAIN_FRAGMENT = /* glsl */ `
  varying vec3 vLight;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(vLight * smoothstep(0.0, 0.7, vUv.y) * smoothstep(1.0, 0.9, vUv.y), 1.0);
    ${ENDING}
  }`;

const RING_VERTEX = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform vec4 uClear;
  uniform vec3 uMin;
  uniform vec3 uMax;
  varying vec2 vUv;
  varying float vAge;
  varying float vPale;
  void main() {
    float beat = aSeed.y + uTime * (1.1 + aSeed.w);
    vAge = fract(beat);
    vec2 spot = fract(aSeed.xz + floor(beat) * vec2(0.618, 0.414));
    vec3 at = vec3(mix(uMin.x, uMax.x, spot.x), max(uMin.y, 0.0) + 0.004, mix(uMin.z, uMax.z, spot.y));
    // The feet stay easy to see.
    vPale = mix(0.15, 1.0, smoothstep(0.35, 0.7, length(at.xz - uClear.xy)));
    vUv = uv * 2.0 - 1.0;
    at.xz += vUv * (0.008 + 0.042 * vAge);
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }`;

const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec2 vUv;
  varying float vAge;
  varying float vPale;
  void main() {
    float ring = 1.0 - smoothstep(0.0, 0.28, abs(length(vUv) - 0.7));
    gl_FragColor = vec4(uColor * uStrength * ring * (1.0 - vAge) * vPale * 0.4, 1.0);
    ${ENDING}
  }`;

const HAZE_VERTEX = /* glsl */ `
  attribute vec2 aLayer; // depth, number
  uniform float uWide;
  varying vec2 vUv;
  varying vec2 vAt;
  varying float vLayer;
  void main() {
    // Wide enough for any screen at that distance; further layers are also higher.
    float away = cameraPosition.z - aLayer.x;
    vec3 at = vec3((uv.x - 0.5) * away * uWide, uv.y * (0.6 + away * 0.12), aLayer.x);
    vUv = uv;
    vAt = at.xy;
    vLayer = aLayer.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }`;

const HAZE_FRAGMENT = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec2 vUv;
  varying vec2 vAt;
  varying float vLayer;
  void main() {
    vec2 drift = vec2(uTime * (0.010 + 0.004 * vLayer), uTime * 0.004) + vLayer * 0.37;
    float cloud = texture2D(uNoise, vAt * vec2(0.16, 0.30) + drift).r * texture2D(uNoise, vAt * vec2(0.31, 0.47) - drift * 0.7).r;
    float shape = smoothstep(0.0, 0.3, vUv.y) * pow(1.0 - vUv.y, 1.6);
    gl_FragColor = vec4(uColor * smoothstep(0.08, 0.5, cloud) * shape * uStrength, 1.0);
    ${ENDING}
  }`;

/** Beams of light, haze and rain. */
export function createAir({ THREE, renderer, camera, quality, random, floorSpec }: AirContext, spec: AirSpec): Air {
  const object = new THREE.Group();
  object.name = 'air';
  // A stage lists its most important lamps first: a slow device draws only those.
  const beams = (spec.beams ?? []).slice(0, quality.beams);
  const drops = spec.rain ? Math.round(quality.raindrops * Math.min(1, Math.max(0, spec.rain.amount))) : 0;
  const haze = spec.haze && spec.haze.density > 0 ? spec.haze : null;

  let noise: Three.DataTexture | null = null;
  if (haze || beams.length > 0) {
    const size = 128;
    noise = new THREE.DataTexture(cloudPixels(size, random), size, size, THREE.RedFormat);
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
    noise.magFilter = THREE.LinearFilter;
    noise.minFilter = THREE.LinearMipmapLinearFilter;
    noise.generateMipmaps = true;
    noise.needsUpdate = true;
  }
  const shared = { uTime: { value: 0 }, uPixel: { value: 0.001 }, uNoise: { value: noise }, uClear: { value: new THREE.Vector4(0, 0, CLEAR_HALF, CLEAR_HEIGHT) } };

  const meshes: InstancedMesh[] = [];
  /** Many copies of one simple shape in one draw call; the shaders place them. */
  const add = (name: string, shape: Three.BufferGeometry, count: number, copies: Record<string, Three.InstancedBufferAttribute>, material: Three.ShaderMaterialParameters): InstancedMesh => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(shape.index);
    for (const key of ['position', 'uv'] as const) geometry.setAttribute(key, shape.getAttribute(key));
    for (const [key, attribute] of Object.entries(copies)) geometry.setAttribute(key, attribute);
    geometry.instanceCount = count;
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, ...material }));
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 10 + meshes.length;
    mesh.layers.set(AIR_LAYER);
    meshes.push(mesh);
    object.add(mesh);
    return mesh;
  };
  const plane = () => new THREE.PlaneGeometry(1, 1);
  const seeds = (count: number) => ({ aSeed: new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4) });

  if (haze) {
    // From the back of the floor to just behind the dancer.
    const layers = quality.beams > 6 ? 4 : quality.beams > 3 ? 3 : 2;
    const back = Math.max(-9, Math.min(-2.5, (floorSpec.center?.[1] ?? 0) - floorSpec.size[1] / 2 + 0.3));
    const depths = Array.from({ length: layers }, (_, i) => [back + ((-1.1 - back) * i) / (layers - 1), i]).flat();
    add('haze', plane(), layers, { aLayer: new THREE.InstancedBufferAttribute(new Float32Array(depths), 2) }, {
      vertexShader: HAZE_VERTEX,
      fragmentShader: HAZE_FRAGMENT,
      uniforms: { ...shared, uColor: { value: new THREE.Color(haze.color) }, uStrength: { value: (1.1 * Math.min(1, haze.density)) / layers }, uWide: { value: 1 } },
    });
  }

  const lamps = {
    uFrom: { value: beams.map((beam) => new THREE.Vector3(...beam.from)) },
    uTo: { value: beams.map((beam) => new THREE.Vector3(...beam.to)) },
    uTint: { value: beams.map((beam) => new THREE.Vector4(...new THREE.Color(beam.color).toArray(), beam.strength)) },
    uRadius: { value: beams.map((beam) => new THREE.Vector2(LAMP, LAMP + Math.tan((beam.angle * Math.PI) / 180) * Math.hypot(beam.to[0] - beam.from[0], beam.to[1] - beam.from[1], beam.to[2] - beam.from[2]))) },
  };
  const per = (size: number, values: readonly { toArray(): number[] }[]) => new THREE.InstancedBufferAttribute(new Float32Array(values.flatMap((value) => value.toArray())), size);
  let aTo: Three.InstancedBufferAttribute | null = null;
  let aTint: Three.InstancedBufferAttribute | null = null;
  if (beams.length > 0) {
    aTo = per(3, lamps.uTo.value).setUsage(THREE.DynamicDrawUsage) as Three.InstancedBufferAttribute;
    aTint = per(4, lamps.uTint.value).setUsage(THREE.DynamicDrawUsage) as Three.InstancedBufferAttribute;
    const tube = new THREE.CylinderGeometry(1, 1, 1, 28, 6, true).translate(0, 0.5, 0);
    add('beams', tube, beams.length, { aFrom: per(3, lamps.uFrom.value), aTo, aTint, aRadius: per(2, lamps.uRadius.value) }, {
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      uniforms: shared,
      defines: quality.detailMaps ? { DUST: '' } : {},
    });
  }

  let fitRain: ((slope: number) => void) | null = null;
  if (spec.rain && drops > 0) {
    const { min, max, color = 0xaebfd8, wind = 0.25 } = spec.rain;
    const uniforms = { ...shared, ...lamps, uColor: { value: new THREE.Color(color) }, uStrength: { value: 0.9 }, uWind: { value: wind }, uMin: { value: new THREE.Vector3(...min) }, uMax: { value: new THREE.Vector3(...max) } };
    const rings = Math.round(drops / DROPS_PER_RING);
    add('rings', plane(), rings, seeds(rings), { side: THREE.DoubleSide, vertexShader: RING_VERTEX, fragmentShader: RING_FRAGMENT, uniforms });
    add('rain', plane(), drops, seeds(drops), { side: THREE.DoubleSide, vertexShader: RAIN_VERTEX, fragmentShader: RAIN_FRAGMENT, uniforms, defines: { LAMPS: beams.length } });
    // No drops are spent on what a narrow screen does not show.
    fitRain = (slope) => {
      const half = (slope * camera.aspect * Math.max(1, camera.position.z - min[2]) * 1.1) / 2;
      const middle = Math.min(max[0], Math.max(min[0], camera.position.x));
      uniforms.uMin.value.x = Math.max(min[0], middle - half);
      uniforms.uMax.value.x = Math.min(max[0], middle + half);
    };
  }

  return {
    object,
    update(frame) {
      // Kept small: the numbers of phone graphics chips lose their fine steps after some minutes.
      shared.uTime.value = frame.time % 600;
      const slope = 2 * Math.tan((camera.fov * Math.PI) / 360);
      shared.uPixel.value = slope / Math.max(1, renderer.domElement.height);
      shared.uClear.value.x = frame.dancer.x;
      shared.uClear.value.y = frame.dancer.z;
      const wide = meshes[0]?.material.uniforms.uWide;
      if (wide) wide.value = slope * camera.aspect * 1.15;
      fitRain?.(slope);
      if (!aTo || !aTint) return;
      beams.forEach((beam, i) => {
        lamps.uTo.value[i]!.set(...beamEnd(beam, frame)).toArray(aTo!.array, i * 3);
        // Moving lamps breathe a little with the beat; street lamps do not.
        lamps.uTint.value[i]!.w = beam.strength * (beam.sweep && !frame.calm ? 0.85 + 0.15 * frame.pulse : 1);
        lamps.uTint.value[i]!.toArray(aTint!.array, i * 4);
      });
      aTo.needsUpdate = true;
      aTint.needsUpdate = true;
    },
    dispose() {
      object.removeFromParent();
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      noise?.dispose();
    },
  };
}
