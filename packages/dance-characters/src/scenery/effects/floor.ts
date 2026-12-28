import type * as Three from 'three';
import type { Floor, FloorContext, FloorSpec, Surface, ThreeModule } from '../types';

/**
 * The floor of a stage, with the mirror picture of what stands on it (planar reflection): a wet
 * street, a polished stage. The scene is drawn once more, as seen from below the floor, into a
 * texture that the floor material shows. The material of the kit goes on working: its bumps bend
 * the reflection and its roughness blurs it.
 *
 * Bending and blurring grow with the length of the way from the floor to the mirrored thing. At
 * a foot that touches the floor that way is zero, so the foot and its reflection always meet.
 *
 * Light devices (`mirrorSize` 0) draw no second picture while the dance goes on: the stage is
 * mirrored once, without the dancer, and that picture is kept.
 */

interface Mirroring {
  /** The longest side of the mirror picture. */
  longest: number;
  /** Samples of it for each pixel of the floor. */
  taps: number;
  /** Anti-aliasing samples of the mirror picture. */
  edgeSamples: number;
  /** Drawn once and kept. */
  still: boolean;
}

/** The kept mirror picture of light devices. */
const STILL_SIZE = 320;
/** From this size on the mirror picture is a fine one: more samples, rings of raindrops. */
const FINE_SIZE = 768;

export function mirroring(mirrorSize: number): Mirroring {
  if (mirrorSize <= 0) return { longest: STILL_SIZE, taps: 4, edgeSamples: 0, still: true };
  const fine = mirrorSize >= FINE_SIZE;
  return { longest: mirrorSize, taps: fine ? 20 : 7, edgeSamples: fine ? 4 : 0, still: false };
}

/** Floors in the open: water stands on them in puddles. The others are only polished by it. */
const OPEN: ReadonlySet<Surface> = new Set<Surface>(['asphalt', 'concrete', 'brick']);

/** How a floor mirrors. */
export interface Look {
  /** 0–1: how much of the mirror picture is seen looking straight down, and at a flat angle. */
  facing: number;
  grazing: number;
  /** 0–1: the part under water; 1: all of it, without puddles. */
  water: number;
  /** Roughness of that part. */
  roughness: number;
  /** Steepness of the slow waves, and 0–1: how many raindrops make rings. */
  waves: number;
  rain: number;
}

export function lookOf(spec: Pick<FloorSpec, 'surface' | 'wet' | 'reflect'>): Look {
  const reflect = Math.min(1, Math.max(0, spec.reflect));
  const wet = Math.min(1, Math.max(0, spec.wet));
  const mirror = { facing: reflect * 0.35, grazing: Math.min(1, reflect * 1.15) };
  if (!OPEN.has(spec.surface)) return { ...mirror, water: 1, roughness: 0.32 - 0.2 * wet, waves: 0, rain: 0 };
  return { ...mirror, water: wet * 0.92, roughness: 0.18, waves: 0.012 * wet, rain: wet > 0.5 ? wet * 0.6 : 0 };
}

/** Size of a puddle (the dancer is about 1 tall). */
const PUDDLE = 1.1;

/** Size of the mirror picture for a part of the drawing of this size (real pixels): never finer than the drawing needs. */
export function mirrorPixels(width: number, height: number, longest: number): { width: number; height: number } {
  const factor = Math.min(0.75, longest / Math.max(1, width, height));
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

/**
 * Put `mirror` where the reflection of `camera` in the plane is, and cut away everything below
 * the plane. The mirrored camera is turned, not flipped, so front faces stay front faces (the
 * outlines of the characters depend on that). False when the camera is not above the plane.
 */
export function mirrorCamera(THREE: ThreeModule, camera: Three.PerspectiveCamera, plane: Three.Plane, mirror: Three.PerspectiveCamera): boolean {
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const above = plane.distanceToPoint(eye);
  if (above <= 1e-4) return false;
  const turn = new THREE.Matrix4().extractRotation(camera.matrixWorld);
  const ahead = new THREE.Vector3(0, 0, -1).applyMatrix4(turn).reflect(plane.normal);
  const up = new THREE.Vector3(0, 1, 0).applyMatrix4(turn).reflect(plane.normal);
  mirror.position.copy(eye).addScaledVector(plane.normal, -2 * above);
  mirror.up.copy(up);
  mirror.lookAt(ahead.add(mirror.position));
  mirror.near = camera.near;
  mirror.far = camera.far;
  mirror.updateMatrixWorld(true);
  mirror.projectionMatrix.copy(camera.projectionMatrix);
  // An off-centre picture (setViewOffset) is off-centre to the other side in the mirror.
  mirror.projectionMatrix.elements[8]! *= -1;

  // The near plane of the mirrored camera becomes the floor (Lengyel, "Oblique View Frustum Depth Projection").
  const seen = plane.clone().applyMatrix4(mirror.matrixWorldInverse);
  const cut = new THREE.Vector4(seen.normal.x, seen.normal.y, seen.normal.z, seen.constant);
  const e = mirror.projectionMatrix.elements;
  const corner = new THREE.Vector4((Math.sign(cut.x) + e[8]!) / e[0]!, (Math.sign(cut.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
  cut.multiplyScalar(2 / cut.dot(corner));
  e[2] = cut.x;
  e[6] = cut.y;
  e[10] = cut.z + 1;
  e[14] = cut.w;
  mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  return true;
}

/**
 * The part of the picture the floor covers, as x, y, width, height from 0 to 1 (y upwards), or
 * null when it is out of sight. Only this part of the mirror picture is drawn.
 */
export function floorWindow(THREE: ThreeModule, corners: readonly Three.Vector3[], camera: Three.PerspectiveCamera): [number, number, number, number] | null {
  const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  let points = corners.map((corner) => new THREE.Vector4(corner.x, corner.y, corner.z, 1).applyMatrix4(view));
  // Cut the outline of the floor at the six sides of the picture; what is left is in sight.
  const sides: ((p: Three.Vector4) => number)[] = [(p) => p.w + p.z, (p) => p.w - p.z, (p) => p.w + p.x, (p) => p.w - p.x, (p) => p.w + p.y, (p) => p.w - p.y];
  for (const inside of sides) {
    const kept: Three.Vector4[] = [];
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length]!;
      const a = inside(point);
      const b = inside(next);
      if (a >= 0) kept.push(point);
      if (a >= 0 !== b >= 0) kept.push(point.clone().lerp(next, a / (a - b)));
    });
    points = kept;
    if (points.length === 0) return null;
  }
  const xs = points.map((p) => (p.x / p.w + 1) / 2);
  const ys = points.map((p) => (p.y / p.w + 1) / 2);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}

const VERTEX_HEAD = 'varying vec3 vMirrorPlace;\n';
const FRAGMENT_HEAD = /* glsl */ `
varying vec3 vMirrorPlace;
uniform sampler2D mirrorColor;
uniform highp sampler2D mirrorDepth;
uniform mat4 mirrorView;
uniform mat4 mirrorBack;
uniform vec4 mirrorPlane;
uniform vec2 mirrorPixels;
uniform float mirrorLens;
uniform vec2 mirrorCrop;
uniform int mirrorTaps;
uniform float mirrorTime;
uniform float mirrorFacing;
uniform float mirrorGrazing;
uniform float mirrorWetness;
uniform float mirrorPuddle;
uniform float mirrorWetRoughness;
uniform float mirrorWaves;
uniform float mirrorRain;

float mirrorHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float mirrorNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mirrorHash(i), mirrorHash(i + vec2(1, 0)), f.x), mix(mirrorHash(i + vec2(0, 1)), mirrorHash(i + vec2(1, 1)), f.x), f.y);
}
/** 0 dry … 1 under water. */
float mirrorWater(vec2 at) {
  if (mirrorWetness >= 1.0) return 1.0;
  vec2 p = at / mirrorPuddle;
  float ground = mirrorNoise(p) * 0.6 + mirrorNoise(p * 2.3 + 7.1) * 0.28 + mirrorNoise(p * 6.1 + 3.7) * 0.12;
  // The middle values of the noise are the common ones: spread them so that wetness is about the wet part.
  float level = mix(0.18, 0.82, mirrorWetness);
  return smoothstep(level + 0.07, level - 0.07, ground);
}
/** Slope of the slow waves. */
vec2 mirrorSlope(vec2 at) {
  vec2 a = at * 5.0 + mirrorTime * vec2(0.35, 0.22);
  vec2 b = at * 11.0 - mirrorTime * vec2(0.27, 0.41);
  return vec2(mirrorNoise(a) - 0.5 + 0.5 * (mirrorNoise(b) - 0.5), mirrorNoise(a + 19.7) - 0.5 + 0.5 * (mirrorNoise(b + 5.3) - 0.5));
}
/** Slope of the rings of raindrops: one drop at a time in each square. */
vec2 mirrorRings(vec2 at) {
  vec2 slope = vec2(0.0);
  for (int layer = 0; layer < 2; layer++) {
    vec2 p = at * (layer == 0 ? 3.4 : 5.2) + float(layer) * 4.7;
    vec2 cell = floor(p);
    float clock = mirrorTime * 1.1 + mirrorHash(cell) * 7.0;
    float age = fract(clock);
    float round_ = floor(clock);
    if (mirrorHash(cell + round_ * 1.7) > mirrorRain) continue;
    vec2 drop = 0.3 + 0.4 * vec2(mirrorHash(cell + round_ * 3.1), mirrorHash(cell + round_ * 5.3 + 11.0));
    vec2 away = fract(p) - drop;
    float far = length(away);
    float ring = far - age * 0.3;
    slope += away / max(far, 0.02) * sin(ring * 90.0) * exp(-ring * ring * 900.0) * (1.0 - age);
  }
  return slope;
}
/** Height above the floor of the thing that is mirrored at this place of the texture. */
float mirrorHeight(vec2 uv) {
  vec4 place = mirrorBack * vec4(vec3(uv, textureLod(mirrorDepth, uv, 0.0).r) * 2.0 - 1.0, 1.0);
  // Nothing there, or endlessly far: as good as very high.
  return place.w <= 1e-5 ? 1e3 : max(0.0, dot(mirrorPlane, vec4(place.xyz / place.w, 1.0)));
}
/** Half the length of the blurred spot (part of the picture's height) for a thing this far on from the floor. */
float mirrorSpread(float way, float eyeWay, float blur) {
  float far = min(way, 2.5);
  return blur * far / (eyeWay + far);
}
/** The size of the texture whose pixels are about as wide as the gaps between the samples. */
float mirrorLevel(float spread, float side) {
  return clamp(log2(max(1.0, spread * mirrorCrop.y * mirrorPixels.y * max(1.8 * sqrt(side / float(mirrorTaps)), 2.4 / float(mirrorTaps)))), 0.0, 4.0);
}
vec2 mirrorAt(vec3 place) {
  vec4 p = mirrorView * vec4(place, 1.0);
  return clamp(p.xy / p.w, 0.5 / mirrorPixels, 1.0 - 0.5 / mirrorPixels);
}
`;

/** After the normal and the roughness of the material are known: water makes both smoother. */
const FRAGMENT_WATER = /* glsl */ `
float mirrorWet = mirrorWater(vMirrorPlace.xz);
roughnessFactor = mix(roughnessFactor, mirrorWetRoughness, mirrorWet);
diffuseColor.rgb *= mirrorWetness < 1.0 ? mix(1.0, 0.5, mirrorWet) : 1.0;
vec3 mirrorNormal = inverseTransformDirection(normal, viewMatrix);
// Water lies flat over the bumps of the ground.
mirrorNormal = normalize(mix(mirrorNormal, mirrorPlane.xyz, mirrorWetness < 1.0 ? mirrorWet * 0.9 : 0.0));
`;

const FRAGMENT_MIRROR = /* glsl */ `
if (mirrorTaps > 0) {
  vec3 toFloor = vMirrorPlace - cameraPosition;
  float eyeWay = length(toFloor);
  toFloor /= eyeWay;
  float steep = max(-dot(toFloor, mirrorPlane.xyz), 0.02);
  vec2 slope = vec2(0.0);
  if (mirrorWaves > 0.0) slope += mirrorSlope(vMirrorPlace.xz) * mirrorWaves;
  if (mirrorRain > 0.0 && mirrorTaps > 10) slope += mirrorRings(vMirrorPlace.xz) * 0.018;
  vec3 bent = normalize(mirrorNormal + vec3(slope.x, 0.0, slope.y) * mirrorWet);
  // The bent ray goes up from the floor; what it meets first is looked for along it, in steps that grow.
  vec3 ray = reflect(toFloor, bent);
  float rise = dot(ray, mirrorPlane.xyz);
  ray += mirrorPlane.xyz * (max(rise, 0.02) - rise);
  float way = 0.0;
  vec2 uv = mirrorAt(vMirrorPlace);
  float met = mirrorHeight(uv) / steep;
  if (mirrorWet > 0.0 && mirrorWaves + mirrorRain > 0.0) {
    int steps = mirrorTaps > 10 ? 9 : mirrorTaps > 5 ? 4 : 1;
    float reach = mirrorTaps > 10 ? 0.03 : 0.12;
    for (int i = 0; i < steps && met > way; i++) {
      way = min(reach, met);
      reach *= mirrorTaps > 10 ? 1.9 : 3.2;
      uv = mirrorAt(vMirrorPlace + ray * way);
      met = mirrorHeight(uv) / steep;
    }
    way = min(met, 8.0);
    uv = mirrorAt(vMirrorPlace + ray * way);
  } else way = min(met, 8.0);

  // A rough floor blurs: long up and down, narrow sideways, as lights on a wet street.
  float blur = roughnessFactor * roughnessFactor * 1.8 * mirrorLens;
  float side = max(steep, 0.18);
  // At a very flat angle the way grows long a hand's breadth above the floor; shoes stay sharp all the same.
  float shorter = steep / max(steep, 0.2);
  float spread = mirrorSpread(way * shorter, eyeWay, blur);
  vec4 seen = textureLod(mirrorColor, uv, mirrorLevel(spread, side));
  float total = 1.0;
  for (int i = 1; i <= mirrorTaps; i++) {
    // An even spiral over the blurred spot.
    float out_ = sqrt(float(i) / float(mirrorTaps));
    float turn = float(i) * 2.39996;
    vec2 at = clamp(uv + vec2(cos(turn) * side, sin(turn)) * mirrorCrop * out_ * spread, 0.5 / mirrorPixels, 1.0 - 0.5 / mirrorPixels);
    // Each thing is blurred by its own way to the floor: a leg close to it stays sharp and does
    // not smear over the far background, and the background does not smear over the leg.
    float own = min(mirrorSpread(mirrorHeight(at) / steep * shorter, eyeWay, blur), spread);
    float weight = smoothstep(0.3, 1.0, own / max(out_ * spread, 1e-5)) * exp(-1.6 * out_ * out_);
    seen += textureLod(mirrorColor, at, mirrorLevel(own, side)) * weight;
    total += weight;
  }
  seen /= total;
  float angle = 1.0 - clamp(-dot(toFloor, bent), 0.0, 1.0);
  float amount = mix(mirrorFacing, mirrorGrazing, angle * angle * angle);
  // The bare, rough ground gives back much less.
  amount *= mix(1.0 - 0.85 * smoothstep(0.15, 0.9, roughnessFactor), 1.0, mirrorWet);
  // The texture is empty (alpha 0) where nothing stands: there the floor stays as it is.
  outgoingLight = outgoingLight * (1.0 - amount * clamp(seen.a, 0.0, 1.0)) + seen.rgb * amount;
}
`;

/** Room round the floor in the mirror picture, for samples beside the pixel (part of the drawing). */
const MARGIN = 0.03;
/** A kept mirror picture is drawn again when the camera has moved, but not more often than this (seconds). */
const STILL_FOR = 2;

/** The floor lies at y = 0. */
export function createFloor(context: FloorContext, spec: FloorSpec): Floor {
  const { THREE, materials, quality, scene, camera, renderer } = context;
  const { longest, taps, edgeSamples, still } = mirroring(quality.mirrorSize);
  const look = lookOf(spec);
  const mirrors = spec.reflect > 0;

  const uniforms = {
    mirrorColor: { value: null as Three.Texture | null },
    mirrorDepth: { value: null as Three.Texture | null },
    mirrorView: { value: new THREE.Matrix4() },
    mirrorBack: { value: new THREE.Matrix4() },
    mirrorPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
    mirrorPixels: { value: new THREE.Vector2(1, 1) },
    mirrorCrop: { value: new THREE.Vector2(1, 1) },
    mirrorLens: { value: 1 },
    mirrorTaps: { value: 0 },
    mirrorTime: { value: 0 },
    mirrorFacing: { value: look.facing },
    // Without the colour pass of better devices a full reflection looks washed out.
    mirrorGrazing: { value: look.grazing * (still ? 0.8 : 1) },
    mirrorWetness: { value: look.water },
    mirrorPuddle: { value: PUDDLE },
    mirrorWetRoughness: { value: look.roughness },
    mirrorWaves: { value: look.waves },
    mirrorRain: { value: look.rain },
  };

  // The water is laid on here, in step with the mirror picture, so the kit is asked for the dry
  // surface. Its material is shared: the floor gets a copy.
  const base = materials.get(spec.surface, { color: spec.color, repeat: spec.repeat });
  const material = base.clone();
  material.onBeforeCompile = (shader, by) => {
    base.onBeforeCompile(shader, by);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvMirrorPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_HEAD}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAGMENT_WATER}`)
      .replace('#include <opaque_fragment>', `${FRAGMENT_MIRROR}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `${base.customProgramCacheKey()}|mirror`;

  const geometry = new THREE.PlaneGeometry(spec.size[0], spec.size[1]);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  const [x, z] = spec.center ?? [0, 0];
  mesh.position.set(x, 0, z);
  const [w, d] = [spec.size[0] / 2, spec.size[1] / 2];
  const corners = [new THREE.Vector3(x - w, 0, z + d), new THREE.Vector3(x + w, 0, z + d), new THREE.Vector3(x + w, 0, z - d), new THREE.Vector3(x - w, 0, z - d)];

  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  // It sees layer 0 only: rain, beams, haze and the shadow of the dancer are on AIR_LAYER.
  const mirror = new THREE.PerspectiveCamera();
  const crop = new THREE.Matrix4();
  const toTexture = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const oldColor = new THREE.Color();
  const drawing = new THREE.Vector2();
  let target: Three.WebGLRenderTarget | null = null;

  const drop = () => {
    uniforms.mirrorTaps.value = 0;
    uniforms.mirrorColor.value = uniforms.mirrorDepth.value = null;
    target?.depthTexture?.dispose();
    target?.dispose();
    target = null;
  };
  const makeTarget = (width: number, height: number) => {
    // Half floats: signs brighter than white stay so and glow in the reflection too, and dark streets show no bands.
    const deep = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    return new THREE.WebGLRenderTarget(width, height, {
      type: deep ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      samples: edgeSamples,
      depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType),
    });
  };

  const draw = () => {
    camera.updateWorldMatrix(true, false);
    const seen = floorWindow(THREE, corners, camera);
    if (!seen || !mirrorCamera(THREE, camera, plane, mirror)) {
      uniforms.mirrorTaps.value = 0;
      return;
    }
    // Left and right are exchanged in the mirror; a pixel of the floor is at the same height in both.
    const left = Math.max(0, 1 - seen[0] - seen[2] - MARGIN);
    const width = Math.min(1, 1 - seen[0] + MARGIN) - left;
    const bottom = Math.max(0, seen[1] - MARGIN);
    const height = Math.min(1, seen[1] + seen[3] + MARGIN) - bottom;
    // The whole texture is used for that part. Its size stays while the camera follows a jump.
    if (!target) {
      renderer.getDrawingBufferSize(drawing);
      const size = mirrorPixels(drawing.x * width, drawing.y * height, longest);
      target = makeTarget(size.width, size.height);
    }
    crop.set(1 / width, 0, 0, (1 - 2 * left - width) / width, 0, 1 / height, 0, (1 - 2 * bottom - height) / height, 0, 0, 1, 0, 0, 0, 0, 1);
    mirror.projectionMatrix.premultiply(crop);
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();

    // A kept picture is of the stage alone: a dancer who stands still in it would be a ghost.
    let stage: Three.Object3D = mesh;
    while (stage.parent && stage.parent !== scene) stage = stage.parent;
    const hidden = still ? scene.children.filter((child) => child !== stage && child.visible) : [];
    // The outlines are half of the triangles of a dancer and thinner than a pixel of a small mirror picture.
    if (!still && !edgeSamples) {
      for (const child of scene.children) {
        if (child !== stage) child.traverse((node) => ((node as Three.Mesh).material as Three.Material | undefined)?.side === THREE.BackSide && node.visible && hidden.push(node));
      }
    }
    hidden.push(mesh);
    const oldTarget = renderer.getRenderTarget();
    const oldAlpha = renderer.getClearAlpha();
    const oldAuto = renderer.autoClear;
    renderer.getClearColor(oldColor);
    for (const object of hidden) object.visible = false;
    try {
      renderer.autoClear = true;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(target);
      renderer.render(scene, mirror);
    } finally {
      for (const object of hidden) object.visible = true;
      renderer.setRenderTarget(oldTarget);
      renderer.autoClear = oldAuto;
      renderer.setClearColor(oldColor, oldAlpha);
    }
    uniforms.mirrorView.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    uniforms.mirrorBack.value.copy(uniforms.mirrorView.value).invert();
    uniforms.mirrorView.value.premultiply(toTexture);
    uniforms.mirrorPixels.value.set(target.width, target.height);
    uniforms.mirrorCrop.value.set(1 / (camera.aspect * width), 1 / height);
    uniforms.mirrorLens.value = camera.projectionMatrix.elements[5]! / 2;
    uniforms.mirrorColor.value = target.texture;
    uniforms.mirrorDepth.value = target.depthTexture;
    uniforms.mirrorTaps.value = taps;
  };

  let keptAt = Number.NaN;
  const keptFrom = new THREE.Vector3();
  return {
    object: mesh,
    update({ time, calm }) {
      uniforms.mirrorTime.value = time % 3600;
      uniforms.mirrorRain.value = calm ? 0 : look.rain;
      if (!mirrors) return;
      if (still && target) {
        const moved = camera.position.distanceToSquared(keptFrom) > 1e-6;
        if (!moved || Math.abs(time - keptAt) < STILL_FOR) return;
      }
      draw();
      keptAt = time;
      keptFrom.copy(camera.position);
    },
    // The next picture makes the texture anew at the right size.
    resize: drop,
    dispose() {
      drop();
      geometry.dispose();
      material.dispose();
    },
  };
}
