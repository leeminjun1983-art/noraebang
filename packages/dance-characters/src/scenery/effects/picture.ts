import type * as Three from 'three';
import type { Picture, PictureContext, PictureSpec, SceneryFrame } from '../types';
import { mixPictures, moodPicture, type Mood } from './moods';

/**
 * M13 — from the scene to the canvas: bright things get a halo (bloom) and the picture gets the
 * colors of a film (grading).
 *
 * A frame: the scene → a texture with room for light brighter than white; what is brighter than the
 * threshold → blurred at several sizes, each half of the one before; the silhouette of the dancers;
 * all of it put together on the canvas. The dancers stay as they were drawn: no halo lies over their
 * faces and outlines, and they take on only a part of the colors.
 */

/** Camera layer of the silhouette of the dancers. They stay on layer 0 as well. */
export const DANCER_LAYER = 30;
/** How much of the color of the picture the dancers take on, 0–1. */
const DANCER_COLOR = 0.25;
/** Halvings of the picture for the halo: more reach further. */
const BLURS = { light: 4, medium: 5, high: 6 } as const;
/** Seconds from one mood to another. */
const MOOD_SECONDS = 0.8;

const VERTEX = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** What is brighter than the threshold, at half the size. Each point is judged by itself, so that a thin tube does not flicker. */
const BRIGHT = `
uniform sampler2D map;
uniform vec2 texel;
uniform float threshold;
varying vec2 vUv;
vec3 bright(vec2 at) {
  vec3 c = min(texture2D(map, at).rgb, vec3(8.0));
  return c * smoothstep(threshold, threshold + 0.4, max(c.r, max(c.g, c.b)));
}
void main() {
  vec2 off = texel * 0.5;
  gl_FragColor = vec4((bright(vUv + off) + bright(vUv - off) + bright(vUv + vec2(off.x, -off.y)) + bright(vUv + vec2(-off.x, off.y))) * 0.25, 1.0);
}`;

const DOWN = `
uniform sampler2D map;
uniform vec2 texel;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(map, vUv).rgb * 4.0;
  sum += texture2D(map, vUv + texel).rgb + texture2D(map, vUv - texel).rgb;
  sum += texture2D(map, vUv + vec2(texel.x, -texel.y)).rgb + texture2D(map, vUv + vec2(-texel.x, texel.y)).rgb;
  gl_FragColor = vec4(sum / 8.0, 1.0);
}`;

/** The next smaller blur, enlarged softly and mixed with the picture of this size. */
const UP = `
uniform sampler2D map, own;
uniform vec2 texel;
uniform float radius;
varying vec2 vUv;
void main() {
  vec2 off = texel * 0.5;
  vec3 sum = texture2D(map, vUv + vec2(texel.x, 0.0)).rgb + texture2D(map, vUv - vec2(texel.x, 0.0)).rgb;
  sum += texture2D(map, vUv + vec2(0.0, texel.y)).rgb + texture2D(map, vUv - vec2(0.0, texel.y)).rgb;
  sum += 2.0 * (texture2D(map, vUv + off).rgb + texture2D(map, vUv - off).rgb);
  sum += 2.0 * (texture2D(map, vUv + vec2(off.x, -off.y)).rgb + texture2D(map, vUv + vec2(-off.x, off.y)).rgb);
  gl_FragColor = vec4(texture2D(own, vUv).rgb * mix(0.65, 0.3, radius) + sum / 12.0 * mix(0.6, 0.95, radius), 1.0);
}`;

const FINAL = `
uniform sampler2D map, halo, dancers;
uniform float exposure, contrast, saturation, vignette, grain, strength, seed;
uniform vec3 shadows, highlights;
varying vec2 vUv;
// Very bright light runs softly into white instead of being cut off.
vec3 shoulder(vec3 c) {
  return min(c, 0.85) + 0.15 * (1.0 - exp(-max(c - 0.85, 0.0) / 0.15));
}
vec3 encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 tint(vec3 c) {
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(grey), c, saturation), 0.0) * mix(shadows, highlights, smoothstep(0.0, 0.8, grey));
}
float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float speck(vec2 p) { return fract(sin(dot(p + seed, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 drawn = texture2D(map, vUv).rgb;
  float dancer = clamp(texture2D(dancers, vUv).a, 0.0, 1.0);

  vec3 stage = encode(shoulder((drawn + texture2D(halo, vUv).rgb * strength) * exposure));
  stage = tint((stage - 0.42) * contrast + 0.42);
  stage *= 1.0 - vignette * smoothstep(0.3, 0.75, length((vUv - 0.5) * vec2(1.0, 0.9)));
  stage += (speck(gl_FragCoord.xy) - 0.5) * grain * 0.16;
  // The dancer: as drawn, with a part of the tint but neither halo, contrast, grain nor dark corners.
  vec3 plain = encode(clamp(drawn, 0.0, 1.0));
  vec3 person = mix(plain, tint(plain), ${DANCER_COLOR.toFixed(2)});

  gl_FragColor = vec4(mix(stage, person, dancer) + (noise(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;

export interface MoodPicture extends Picture {
  /** Change the colors to the mood of a song, softly. */
  setMood(mood: Mood): void;
}

export function createPicture({ THREE, renderer, scene, camera, quality }: PictureContext, spec: PictureSpec): MoodPicture {
  let shown = spec;
  let from = spec;
  let goal = spec;
  let part = 1;
  const setMood = (mood: Mood) => {
    from = shown;
    goal = moodPicture(spec, mood);
    part = 0;
  };
  // Without the second pass the scene is drawn as it is; the stage has its glows.
  if (!quality.bloom) return { render: () => renderer.render(scene, camera), resize: () => undefined, setMood: () => undefined, dispose: () => undefined };

  // The scene inside another one: seen through the layer of the dancers it has none of its lights,
  // background and fog, and the lights of the real scene are not worked out anew for each picture.
  const only = new THREE.Scene();
  only.matrixWorldAutoUpdate = false;

  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const sheet = new THREE.Mesh(shape);
  sheet.frustumCulled = false;
  const page = new THREE.Scene();
  page.add(sheet);
  const shader = (fragmentShader: string, names: readonly string[]) =>
    new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader,
      uniforms: Object.fromEntries(names.map((name) => [name, { value: null as unknown }])),
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
  const bright = shader(BRIGHT, ['map', 'texel', 'threshold']);
  const down = shader(DOWN, ['map', 'texel']);
  const up = shader(UP, ['map', 'own', 'texel', 'radius']);
  const final = shader(FINAL, ['map', 'halo', 'dancers', 'exposure', 'contrast', 'saturation', 'vignette', 'grain', 'strength', 'seed', 'shadows', 'highlights']);
  const texel = new THREE.Vector2();
  const pass = (paint: Three.ShaderMaterial, values: Record<string, unknown>, target: Three.WebGLRenderTarget | null) => {
    for (const [name, value] of Object.entries(values)) paint.uniforms[name]!.value = value;
    sheet.material = paint;
    renderer.setRenderTarget(target);
    renderer.render(page, flat);
  };
  const texelOf = (target: Three.WebGLRenderTarget) => texel.set(1 / target.width, 1 / target.height);

  interface Targets {
    picture: Three.WebGLRenderTarget;
    dancers: Three.WebGLRenderTarget;
    /** From large to small: the bright things, and their blurs. */
    downs: Three.WebGLRenderTarget[];
    ups: Three.WebGLRenderTarget[];
  }
  let targets: Targets | null = null;
  const free = () => {
    if (targets) for (const target of [targets.picture, targets.dancers, ...targets.downs, ...targets.ups]) target.dispose();
    targets = null;
  };
  const size = new THREE.Vector2();
  const ready = (): Targets => {
    renderer.getDrawingBufferSize(size);
    if (targets && targets.picture.width === size.x && targets.picture.height === size.y) return targets;
    free();
    // Without half floats light is cut off at white: the colors still work, the halo stays away.
    const fine = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    const color: Three.RenderTargetOptions = fine ? { type: THREE.HalfFloatType } : { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace };
    const target = (width: number, height: number, more: Three.RenderTargetOptions = {}) =>
      new THREE.WebGLRenderTarget(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), { ...color, depthBuffer: false, ...more });
    const downs: Three.WebGLRenderTarget[] = [];
    for (let i = 1; i <= BLURS[quality.tier]; i++) downs.push(target(size.x / 2 ** i, size.y / 2 ** i));
    targets = {
      picture: target(size.x, size.y, { depthBuffer: true, samples: quality.samples }),
      dancers: target(size.x, size.y, { type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace, depthBuffer: true, samples: quality.samples }),
      downs,
      ups: downs.slice(0, -1).map((one) => target(one.width, one.height)),
    };
    return targets;
  };

  /** Only the dancers are skinned; they arrive and change while the stage stands. */
  const findDancers = (node: Three.Object3D) => {
    if ((node as Three.SkinnedMesh).isSkinnedMesh) node.layers.enable(DANCER_LAYER);
  };

  const clearColor = new THREE.Color();
  const draw = (frame: SceneryFrame) => {
    const output = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const shadows = renderer.shadowMap.autoUpdate;
    const counts = renderer.info.autoReset;
    const mask = camera.layers.mask;
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColor);
    const { picture, dancers, downs, ups } = ready();
    // The draw calls of all passes are counted together.
    renderer.info.reset();
    renderer.info.autoReset = false;
    try {
      scene.traverse(findDancers);
      renderer.autoClear = true;
      renderer.setRenderTarget(picture);
      renderer.render(scene, camera);

      renderer.shadowMap.autoUpdate = false;
      renderer.setClearColor(0x000000, 0);
      only.children = [scene];
      camera.layers.set(DANCER_LAYER);
      renderer.setRenderTarget(dancers);
      renderer.render(only, camera);
      camera.layers.mask = mask;

      const { grade, bloom } = shown;
      pass(bright, { map: picture.texture, texel: texelOf(picture), threshold: bloom.threshold }, downs[0]!);
      for (let i = 1; i < downs.length; i++) pass(down, { map: downs[i - 1]!.texture, texel: texelOf(downs[i - 1]!) }, downs[i]!);
      let smaller = downs[downs.length - 1]!;
      for (let i = ups.length - 1; i >= 0; i--) {
        pass(up, { map: smaller.texture, own: downs[i]!.texture, texel: texelOf(smaller), radius: bloom.radius }, ups[i]!);
        smaller = ups[i]!;
      }
      // The grain stands still for a visitor who asked for less movement.
      const seed = frame.calm ? 0 : Math.floor(frame.time * 24) % 97;
      pass(final, { map: picture.texture, halo: smaller.texture, dancers: dancers.texture, strength: bloom.strength, seed, ...grade }, output);
    } finally {
      only.children = [];
      camera.layers.mask = mask;
      renderer.info.autoReset = counts;
      renderer.shadowMap.autoUpdate = shadows;
      renderer.autoClear = autoClear;
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(output);
    }
  };

  let broken = false;
  return {
    setMood,
    update(frame) {
      if (part >= 1) return;
      part = Math.min(1, part + frame.delta / MOOD_SECONDS);
      shown = mixPictures(from, goal, part * part * (3 - 2 * part));
    },
    render(frame) {
      if (!broken) {
        try {
          draw(frame);
          return;
        } catch {
          // The finish is an extra: the dance goes on without it. If the scene itself is broken,
          // the line below says so to the caller.
          broken = true;
          free();
        }
      }
      renderer.render(scene, camera);
    },
    // The pictures are made anew at the next frame, when the renderer has its new size.
    resize: () => undefined,
    dispose() {
      free();
      shape.dispose();
      for (const paint of [bright, down, up, final]) paint.dispose();
    },
  };
}
