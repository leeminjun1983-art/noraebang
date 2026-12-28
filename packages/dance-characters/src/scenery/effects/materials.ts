import type * as Three from 'three';
import type { QualityProfile } from '../quality';
import type { MaterialKit, Surface, SurfaceOptions, ThreeModule } from '../types';
import { PUDDLE_METRES, createPainter, surfaceMetres, type SurfacePainter, type SurfacePictures } from './surface-paint';

/**
 * M13 (D-215) — what the stages are made of. The pictures of a surface are drawn on the graphics
 * chip when a stage first asks for it (surface-paint.ts); without pictures (textureSize 0, or when
 * they cannot be drawn) a surface has one flat colour.
 */

/** A surface without pictures. */
const PLAIN: Readonly<Record<Surface, readonly [color: number, roughness: number, metalness: number]>> = {
  asphalt: [0x2a2c33, 0.9, 0],
  concrete: [0x7c7d84, 0.92, 0],
  brick: [0x7a4a3c, 0.9, 0],
  tile: [0x9aa0ab, 0.45, 0],
  metal: [0x8a8f99, 0.4, 0.8],
  wood: [0x6b4a32, 0.75, 0],
  plastic: [0xb8bcc6, 0.5, 0],
  glass: [0x1b2430, 0.12, 0.3],
  fabric: [0x4a3b52, 1, 0],
  stagefloor: [0x15161c, 0.35, 0.1],
};

/** Colour and roughness of the pictures on average (measured), to give them the colour and roughness a stage asks for. */
const PAINTED: Readonly<Record<Surface, readonly [color: number, roughness: number]>> = {
  asphalt: [0x353538, 0.845],
  concrete: [0x84827e, 0.875],
  brick: [0x7d5143, 0.83],
  tile: [0x9ca2ab, 0.27],
  metal: [0xa4a8ad, 0.335],
  wood: [0x714d31, 0.66],
  plastic: [0xbabec6, 0.47],
  glass: [0x101c27, 0.087],
  fabric: [0x4e3d57, 0.97],
  stagefloor: [0x191a21, 0.31],
};

/** The dancer is about 1 unit tall here and 1.65 m in life. */
const METRE = 0.6;

/** Big things that stand still: without `repeat` the picture is laid on by the place in the scene, in its true size. */
const BY_PLACE: ReadonlySet<Surface> = new Set<Surface>(['asphalt', 'concrete', 'brick', 'tile', 'wood', 'stagefloor']);
/** Water gathers in puddles on these, where they lie flat. */
const POROUS: ReadonlySet<Surface> = new Set<Surface>(['asphalt', 'concrete']);
/** These would be black without something to mirror. Floors are left out: their mirror picture is made by the floor. */
const SHINY: ReadonlySet<Surface> = new Set<Surface>(['metal', 'glass', 'tile', 'plastic']);

const VERTEX_HEAD = 'uniform vec2 surfaceRepeat;\nvarying vec3 vSurfacePlace;';
const VERTEX = `
  vec4 surfacePlace = vec4(position, 1.0);
  vec3 surfaceFacing = normal;
  #ifdef USE_INSTANCING
    surfacePlace = instanceMatrix * surfacePlace;
    // The normal of a stretched box: divided by the stretch, not multiplied.
    mat3 surfaceTurn = mat3(instanceMatrix);
    surfaceFacing /= vec3(dot(surfaceTurn[0], surfaceTurn[0]), dot(surfaceTurn[1], surfaceTurn[1]), dot(surfaceTurn[2], surfaceTurn[2]));
    surfaceFacing = surfaceTurn * surfaceFacing;
  #endif
  surfacePlace = modelMatrix * surfacePlace;
  surfaceFacing = abs(inverseTransformDirection(normalMatrix * surfaceFacing, viewMatrix));
  // z: how flat it lies.
  vSurfacePlace = vec3(surfacePlace.xz, surfaceFacing.y);
  #ifdef SURFACE_BY_PLACE
    vec2 surfaceUv = surfaceFacing.y > max(surfaceFacing.x, surfaceFacing.z) ? vec2(surfacePlace.x, -surfacePlace.z)
      : surfaceFacing.x > surfaceFacing.z ? surfacePlace.zy : surfacePlace.xy;
  #else
    vec2 surfaceUv = uv;
  #endif
  surfaceUv *= surfaceRepeat;
  #ifdef USE_MAP
    vMapUv = surfaceUv;
  #endif
  #ifdef USE_NORMALMAP
    vNormalMapUv = surfaceUv;
  #endif
  #ifdef USE_ROUGHNESSMAP
    vRoughnessMapUv = surfaceUv;
  #endif
  #ifdef USE_METALNESSMAP
    vMetalnessMapUv = surfaceUv;
  #endif
  #ifdef USE_AOMAP
    vAoMapUv = surfaceUv;
  #endif`;

/** Put `code` behind a part of the shader; says so if a new version of the library no longer has that part. */
function after(shader: string, part: string, code: string): string {
  const mark = `#include <${part}>`;
  if (!shader.includes(mark)) throw new Error(`shader part not found: ${part}`);
  return shader.replace(mark, `${mark}\n${code}`);
}

/** The surfaces of the stages. */
export function createMaterials(THREE: ThreeModule, renderer: Three.WebGLRenderer, quality: QualityProfile): MaterialKit {
  const made = new Map<string, Three.MeshStandardMaterial>();
  const painted = new Map<Surface, SurfacePictures | null>();
  let painter: SurfacePainter | null = null;
  let room: Three.WebGLRenderTarget | null | undefined;

  const getPainter = () => (painter ??= createPainter(THREE, renderer, quality.textureSize, quality.detailMaps));
  /** Null when there are no pictures: the flat colour takes their place. */
  const picturesOf = (surface: Surface): SurfacePictures | null => {
    let found = painted.get(surface);
    if (found === undefined) {
      found = null;
      if (quality.textureSize > 0) {
        try {
          found = getPainter().surface(surface);
        } catch (error) {
          console.warn(`no picture for the surface "${surface}"`, error);
        }
      }
      painted.set(surface, found);
    }
    return found;
  };

  /** A dim hall with a few long lamps, mirrored by steel, glass, tiles and plastic. */
  const roomLight = (): Three.Texture | null => {
    if (room !== undefined) return room?.texture ?? null;
    room = null;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x14161f);
    const sheet = new THREE.PlaneGeometry(1, 1);
    const paints: Three.Material[] = [];
    const lamp = (color: number, strength: number, at: readonly [number, number, number], size: readonly [number, number]) => {
      const paint = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength), side: THREE.DoubleSide });
      paints.push(paint);
      const mesh = new THREE.Mesh(sheet, paint);
      mesh.position.set(...at);
      mesh.scale.set(size[0], size[1], 1);
      mesh.lookAt(0, 0, 0);
      scene.add(mesh);
    };
    lamp(0xffffff, 7, [0, 6, 3], [6, 0.8]);
    lamp(0xbfd4ff, 4, [-6, 2, 2], [1.2, 4]);
    lamp(0xffd9c2, 4, [6, 2, 2], [1.2, 4]);
    lamp(0xffffff, 1.5, [0, 1, 7], [8, 1.5]);
    const maker = new THREE.PMREMGenerator(renderer);
    try {
      room = maker.fromScene(scene, 0.03, 0.1, 20);
    } catch (error) {
      console.warn('no mirror light for the surfaces', error);
    } finally {
      maker.dispose();
      sheet.dispose();
      for (const paint of paints) paint.dispose();
    }
    return room?.texture ?? null;
  };

  const make = (surface: Surface, options: SurfaceOptions): Three.MeshStandardMaterial => {
    const [plainColor, plainRoughness, plainMetalness] = PLAIN[surface];
    const wet = Math.min(1, Math.max(0, options.wet ?? 0));
    const pictures = picturesOf(surface);
    if (!pictures) {
      return new THREE.MeshStandardMaterial({
        color: options.color ?? plainColor,
        roughness: (options.roughness ?? plainRoughness) * (1 - 0.7 * wet),
        metalness: options.metalness ?? plainMetalness,
      });
    }

    // Multiplied by this, the picture has the wanted colour on average.
    const color = new THREE.Color(0xffffff);
    const [paintedColor, paintedRoughness] = PAINTED[surface];
    if (options.color !== undefined) {
      const usual = new THREE.Color(paintedColor);
      color.set(options.color);
      color.setRGB(Math.min(8, color.r / usual.r), Math.min(8, color.g / usual.g), Math.min(8, color.b / usual.b));
    }
    const { map, normal, arm } = pictures;
    const material = new THREE.MeshStandardMaterial({
      color,
      map,
      normalMap: normal,
      aoMap: arm,
      roughnessMap: arm,
      roughness: arm ? (options.roughness === undefined ? 1 : options.roughness / paintedRoughness) : (options.roughness ?? plainRoughness),
      // A wish for another metalness replaces the picture. Without a mirror picture metal must not be all metal, or it is black.
      metalnessMap: options.metalness === undefined ? arm : null,
      metalness: options.metalness ?? (arm ? 1 : plainMetalness * 0.4),
    });
    const light = quality.detailMaps && (SHINY.has(surface) || (options.metalness ?? 0) > 0.5) ? roomLight() : null;
    if (light) {
      material.envMap = light;
      material.envMapIntensity = 0.5;
    }

    const byPlace = !options.repeat && BY_PLACE.has(surface);
    const tile = 1 / (surfaceMetres(surface) * METRE);
    const [across, up] = options.repeat ?? (byPlace ? [tile, tile] : [1, 1]);
    const puddles = wet > 0 && POROUS.has(surface);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.surfaceRepeat = { value: new THREE.Vector2(across, up) };
      shader.vertexShader = after(shader.vertexShader, 'common', `${byPlace ? '#define SURFACE_BY_PLACE\n' : ''}${VERTEX_HEAD}`);
      shader.vertexShader = after(shader.vertexShader, 'uv_vertex', VERTEX);
      if (wet === 0) return;
      shader.uniforms.surfaceWet = { value: wet };
      let fragment = after(shader.fragmentShader, 'common', 'uniform float surfaceWet;\nvarying vec3 vSurfacePlace;');
      if (puddles) {
        shader.uniforms.puddleMap = { value: getPainter().puddles() };
        shader.uniforms.puddleTile = { value: 1 / (PUDDLE_METRES * METRE) };
        fragment = after(fragment, 'common', 'uniform sampler2D puddleMap;\nuniform float puddleTile;');
      }
      // Wet stone is darker and smoother; standing water is level, too, and there is more of it the wetter.
      fragment = after(
        fragment,
        'map_fragment',
        `float water = ${puddles ? 'smoothstep(1.0 - 0.62 * surfaceWet, 1.12 - 0.62 * surfaceWet, texture2D(puddleMap, vSurfacePlace.xy * vec2(puddleTile, -puddleTile)).r) * smoothstep(0.9, 0.98, vSurfacePlace.z)' : '0.0'};
        diffuseColor.rgb *= mix(1.0, ${POROUS.has(surface) || surface === 'brick' || surface === 'fabric' ? '0.62' : '0.9'}, surfaceWet) * mix(1.0, 0.6, water);`,
      );
      fragment = after(fragment, 'roughnessmap_fragment', 'roughnessFactor = mix(roughnessFactor * mix(1.0, 0.45, surfaceWet), 0.06, water);');
      if (normal) fragment = after(fragment, 'normal_fragment_maps', 'normal = normalize(mix(normal, nonPerturbedNormal, water * 0.94));');
      shader.fragmentShader = fragment;
    };
    material.customProgramCacheKey = () => `surface:${byPlace}:${wet > 0}:${puddles}:${surface}`;
    return material;
  };

  return {
    get(surface, options = {}) {
      const id = JSON.stringify([surface, options.color === undefined ? null : new THREE.Color(options.color).getHex(), options.repeat ?? null, options.wet ?? 0, options.roughness ?? null, options.metalness ?? null]);
      let found = made.get(id);
      if (!found) {
        found = make(surface, options);
        made.set(id, found);
      }
      return found;
    },
    dispose() {
      for (const material of made.values()) material.dispose();
      made.clear();
      painter?.dispose();
      painter = null;
      painted.clear();
      room?.dispose();
      room = undefined;
    },
  };
}
