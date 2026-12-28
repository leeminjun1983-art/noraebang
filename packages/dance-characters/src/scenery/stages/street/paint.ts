import type * as Three from 'three';
import { STREET, type Solid, type SolidKind, type SolidShape, type StreetLayout } from './layout';
import { SIGN_SHEET } from './sheet';

/**
 * Draws the street of layout.ts. Everything is made of copies ("instances") of four simple shapes
 * and one sign face, so the whole street takes ten draw calls.
 *
 * The light of the signs, shops and lamps on walls and road is worked out once, while the street is
 * built, and kept in three small pictures: no lamp of the scene is needed, on any device.
 */
export interface StreetPaint {
  group: Three.Group;
  /** `time` in seconds; `pulse` 0–1 makes the signs swell with the beat; `calm`: no flicker, no pulse. */
  update(time: number, pulse: number, calm: boolean): void;
  dispose(): void;
}

export interface StreetPaintOptions {
  /** The sign sheet (see loadSignSheet). Without it the signs are plain lit boards. */
  signs: Three.Texture | null;
  /** Brightness of tubes and lamps, and of lit boxes and windows. Tubes above 1.5 bloom. */
  tube: number;
  box: number;
  /** Rows of the pictures of light. */
  rows: number;
  /** Patterns of brick and plaster; null: plain. */
  brick: Three.Texture | null;
  plaster: Three.Texture | null;
}

export const HAZE = '#2b2350';
/** The colour far things sink into near the road (linear), as in the shader below. */
export const LOW_AIR = (THREE: typeof Three): Three.Color => new THREE.Color(HAZE).multiplyScalar(1.1).add(new THREE.Color().setRGB(0.13, 0.045, 0.035));
/** Beyond this the pictures of light are cut off. */
export const LIGHT_RANGE = 2.2;
const LIGHT_Z = [2.6, -58] as const;
const LIGHT_X = [-3, 3] as const;
const LIGHT_Y = [0, 4.8] as const;

const KINDS: Record<SolidKind, number> = { plain: 0, house: 1, shop: 2, lamp: 3 };

/** The sign sheet as a texture `width` wide. Decoded from the code itself: nothing is fetched. */
export async function loadSignSheet(THREE: typeof Three, width: number, anisotropy: number): Promise<Three.Texture> {
  const bytes = Uint8Array.from(atob(SIGN_SHEET), (letter) => letter.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }), { imageOrientation: 'flipY', resizeWidth: width, resizeHeight: width / 2, resizeQuality: 'high' });
  const texture = new THREE.Texture(image);
  // An ImageBitmap cannot be turned over later: it was above.
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  texture.addEventListener('dispose', () => image.close());
  return texture;
}

/** The light of the street at a point of a surface looking to `normal`. */
export function lightAt(lights: readonly LinearLight[], point: readonly [number, number, number], normal: readonly [number, number, number], into: [number, number, number]): void {
  into[0] = into[1] = into[2] = 0;
  for (const light of lights) {
    const dz = light.at[2] - point[2];
    if (dz > 5 || dz < -5) continue;
    const dx = light.at[0] - point[0];
    const dy = light.at[1] - point[1];
    const d2 = dx * dx + dy * dy + dz * dz + 0.05;
    const d = Math.sqrt(d2);
    // Softened: a sign is wide, and wet air spreads its light around corners.
    const facing = (dx * normal[0] + dy * normal[1] + dz * normal[2]) / d;
    const amount = (light.strength * Math.max(0, facing * 0.75 + 0.25)) / (d2 + 0.12);
    into[0] += light.rgb[0] * amount;
    into[1] += light.rgb[1] * amount;
    into[2] += light.rgb[2] * amount;
  }
}

export interface LinearLight {
  at: readonly [number, number, number];
  rgb: readonly [number, number, number];
  strength: number;
}

const COMMON = /* glsl */ `
  uniform vec3 uHaze;
  uniform float uTube, uBox;
  /* Wet air: far things sink into it, warmer near the road where the lamps are. */
  vec3 haze(vec3 color, float depth, float y) {
    float amount = 1.0 - exp(-max(depth - 7.0, 0.0) * 0.024);
    vec3 air = mix(uHaze * 1.1 + vec3(0.13, 0.045, 0.035), uHaze * 0.4, smoothstep(0.0, 5.0, y));
    return mix(color, air, amount);
  }
  float hash(vec2 p) {
    p = fract(p * vec2(0.1031, 0.11369));
    p += dot(p, p.yx + 19.19);
    return fract((p.x + p.y) * p.x * 7.13);
  }
  vec3 stored(sampler2D map, vec2 uv) {
    vec3 v = texture2D(map, uv).rgb;
    return v * v * ${LIGHT_RANGE.toFixed(1)};
  }
`;
const OUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const uvOf = (value: string, [from, to]: readonly [number, number]) => `((${value} - (${from.toFixed(2)})) / (${(to - from).toFixed(2)}))`;

export function paintStreet(THREE: typeof Three, layout: StreetLayout, options: StreetPaintOptions): StreetPaint {
  const group = new THREE.Group();
  group.name = 'neon-street';
  const trash: Array<{ dispose(): void }> = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };

  // The pictures of light: road (x, z) and the two walls (y, z).
  const color = new THREE.Color();
  const lights: LinearLight[] = layout.lights.map((light) => {
    color.set(light.color);
    return { at: light.at, rgb: [color.r, color.g, color.b], strength: light.strength };
  });
  const rows = options.rows;
  const picture = (columns: number, across: readonly [number, number], point: (across: number, z: number) => [number, number, number], normal: [number, number, number]) => {
    const data = new Uint8Array(columns * rows * 4);
    const sum: [number, number, number] = [0, 0, 0];
    for (let row = 0; row < rows; row += 1) {
      const z = LIGHT_Z[0] + ((row + 0.5) / rows) * (LIGHT_Z[1] - LIGHT_Z[0]);
      for (let column = 0; column < columns; column += 1) {
        lightAt(lights, point(across[0] + ((column + 0.5) / columns) * (across[1] - across[0]), z), normal, sum);
        const at = (row * columns + column) * 4;
        for (let k = 0; k < 3; k += 1) data[at + k] = Math.round(255 * Math.sqrt(Math.min(1, sum[k]! / LIGHT_RANGE)));
        data[at + 3] = 255;
      }
    }
    const texture = keep(new THREE.DataTexture(data, columns, rows));
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  };
  const roadLight = picture(32, LIGHT_X, (x, z) => [x, 0, z], [0, 1, 0]);
  const leftLight = picture(20, LIGHT_Y, (y, z) => [-STREET.wall, y, z], [1, 0, 0]);
  const rightLight = picture(20, LIGHT_Y, (y, z) => [STREET.wall, y, z], [-1, 0, 0]);

  const shared = {
    uHaze: { value: new THREE.Color(HAZE) },
    uTube: { value: options.tube },
    uBox: { value: options.box },
    uTime: { value: 0 },
    uPulse: { value: 0 },
    /** 0: calm. */
    uCalm: { value: 1 },
  };

  const blank = keep(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
  blank.needsUpdate = true;
  const solidPaint = keep(
    new THREE.ShaderMaterial({
      name: 'neon-street-solid',
      uniforms: { ...shared, uLeft: { value: leftLight }, uRight: { value: rightLight }, uBrick: { value: options.brick ?? blank }, uPlaster: { value: options.plaster ?? blank } },
      vertexShader: /* glsl */ `
        attribute vec3 tint;
        attribute vec2 mode;
        varying vec3 vTint, vNormal, vAt, vLocal;
        varying vec2 vMode;
        varying float vDepth;
        void main() {
          vTint = tint;
          vMode = mode;
          vLocal = position;
          vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
          // Size and turn are taken apart so that flat boxes keep straight normals.
          vec3 squared = vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
          vNormal = mat3(modelMatrix) * mat3(instanceMatrix) * (normal / squared);
          vAt = world.xyz;
          vec4 seen = viewMatrix * world;
          vDepth = -seen.z;
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uLeft, uRight, uBrick, uPlaster;
        uniform float uPulse;
        varying vec3 vTint, vNormal, vAt, vLocal;
        varying vec2 vMode;
        varying float vDepth;
        ${COMMON}
        void main() {
          vec3 n = normalize(vNormal);
          if (vMode.x > 2.5) {
            gl_FragColor = vec4(haze(vTint * vMode.y * uTube * (1.0 + uPulse * 0.35), vDepth * 0.6, vAt.y), 1.0);
            ${OUT}
            return;
          }
          vec2 at = vec2(${uvOf('vAt.y', LIGHT_Y)}, ${uvOf('vAt.z', LIGHT_Z)});
          vec3 spill = mix(stored(uLeft, at), stored(uRight, at), smoothstep(-1.6, 1.6, vAt.x));
          // What faces the middle of the street or the camera catches it, tops and backs less.
          float open = clamp(0.62 + 0.38 * max(n.z, -sign(vAt.x) * n.x) - 0.35 * abs(n.y), 0.12, 1.0);
          vec3 sky = mix(vec3(0.018, 0.015, 0.040), vec3(0.045, 0.055, 0.130), n.y * 0.5 + 0.5);
          vec3 paint = vTint;
          vec3 shine = vec3(0.0);
          if (vMode.x > 0.5 && vMode.x < 1.5 && abs(n.y) < 0.5) {
            // The pattern of the wall, laid on in the measure of the street, against its own average.
            vec2 lay = vec2(mix(vAt.x, vAt.z, step(0.5, abs(n.x))), vAt.y) * 0.8;
            vec3 brick = texture2D(uBrick, lay).rgb / max(texture2D(uBrick, lay, 12.0).rgb, 0.03);
            vec3 plaster = texture2D(uPlaster, lay).rgb / max(texture2D(uPlaster, lay, 12.0).rgb, 0.03);
            paint *= clamp(mix(plaster, brick, step(0.45, fract(vMode.y * 7.0))), 0.3, 1.8);
          }

          if (vMode.x > 1.5) {
            // A shop window: lit from the ceiling, shelves and goods in front of the light.
            float along = mix(vAt.x * 3.0, vAt.z, step(0.5, abs(n.x))) * 5.2;
            float bay = abs(fract(along * 0.5) - 0.5);
            float sharp = 1.0 / (1.0 + fwidth(along) * 5.0);
            float shelf = step(0.72, fract(vLocal.y * 4.0 + 0.1)) * 0.35;
            float ware = hash(floor(vec2(along * 4.0, vLocal.y * 4.0 + 0.1)) + vMode.y * 40.0);
            float goods = step(0.42, ware) * step(vLocal.y, 0.26) * smoothstep(0.02, 0.1, 0.5 - abs(fract(along * 4.0) - 0.5)) * step(fract(vLocal.y * 4.0 + 0.1), 0.5 + 0.2 * ware);
            vec3 wares = mix(vec3(0.95, 0.35, 0.25), mix(vec3(0.25, 0.6, 0.75), vec3(0.9, 0.75, 0.35), step(0.8, ware)), step(0.6, ware)) * 0.55;
            float light = (0.22 + 0.62 * smoothstep(-0.5, 0.5, vLocal.y)) * (1.0 - shelf * sharp);
            light *= mix(1.0, smoothstep(0.012, 0.05, bay), sharp);
            shine = vTint * mix(vec3(1.0), wares, goods * sharp) * light * uBox * 0.85;
            paint = vec3(0.05);
          } else if (vMode.x > 0.5 && abs(n.y) < 0.5 && vAt.y > 1.1) {
            float side = step(0.5, abs(n.x));
            vec2 grid = vec2(mix(vAt.x, vAt.z, side) / 0.46, (vAt.y - 1.02) / 0.78);
            vec2 room = floor(grid);
            vec2 spot = fract(grid);
            vec2 soft = max(fwidth(grid), 1e-4);
            float half_ = 0.27 + 0.08 * step(0.5, vMode.y);
            vec2 edge = smoothstep(vec2(half_, 0.31) + soft, vec2(half_, 0.31) - soft, abs(spot - vec2(0.5, 0.52)));
            // Far away single windows are finer than a pixel: their average is shown instead.
            float plainness = smoothstep(0.35, 1.0, max(soft.x, soft.y));
            float window = mix(edge.x * edge.y, half_ * 1.24, plainness);
            float dice = hash(room + floor(vMode.y * 97.0) + side * 31.0);
            float lit = mix(step(0.56, dice), 0.42, plainness);
            vec3 lamp = mix(vec3(1.0, 0.58, 0.24), vec3(0.62, 0.80, 1.0), step(0.86, dice));
            lamp = mix(lamp, vec3(1.0, 0.42, 0.55), step(0.965, dice));
            float curtain = mix(1.0, 0.55 + 0.45 * smoothstep(0.02, 0.05, abs(spot.x - 0.5)), 1.0 - plainness) * (0.6 + 0.5 * spot.y);
            paint = mix(paint, vec3(0.06, 0.08, 0.14), window);
            shine = lamp * window * lit * curtain * (0.35 + 0.95 * fract(dice * 17.0)) * uBox;
            spill *= 1.0 + window * 0.6;
          }
          // Dirt and rain darken a wall towards the ground.
          float foot = 0.72 + 0.28 * smoothstep(0.0, 0.5, vAt.y);
          vec3 color = paint * (sky + spill * (0.35 + 0.5 * spill) * open) * foot + shine;
          gl_FragColor = vec4(haze(color, vDepth, vAt.y), 1.0);
          ${OUT}
        }`,
    }),
  );

  // One mesh of copies for each shape.
  const shapes: Record<SolidShape, () => Three.BufferGeometry> = {
    box: () => new THREE.BoxGeometry(1, 1, 1),
    tube: () => new THREE.CylinderGeometry(1, 1, 1, 10),
    cone: () => new THREE.CylinderGeometry(0.12, 1, 1, 10),
    ball: () => new THREE.SphereGeometry(1, 10, 7),
  };
  const matrix = new THREE.Matrix4();
  const spin = new THREE.Quaternion();
  const angles = new THREE.Euler(0, 0, 0, 'YZX');
  const position = new THREE.Vector3();
  const size = new THREE.Vector3();
  for (const shape of Object.keys(shapes) as SolidShape[]) {
    const own: Solid[] = layout.solids.filter((solid) => solid.shape === shape);
    if (!own.length) continue;
    const geometry = keep(shapes[shape]());
    const tint = new Float32Array(own.length * 3);
    const mode = new Float32Array(own.length * 2);
    const mesh = keep(new THREE.InstancedMesh(geometry, solidPaint, own.length));
    own.forEach((solid, i) => {
      matrix.compose(position.set(...solid.at), spin.setFromEuler(angles.set(0, solid.turn ?? 0, solid.lean ?? 0)), size.set(...solid.size));
      mesh.setMatrixAt(i, matrix);
      color.set(solid.color).toArray(tint, i * 3);
      mode[i * 2] = KINDS[solid.kind];
      mode[i * 2 + 1] = solid.amount ?? 0;
    });
    geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
    geometry.setAttribute('mode', new THREE.InstancedBufferAttribute(mode, 2));
    mesh.name = `neon-street-${shape}`;
    group.add(mesh);
  }

  // The faces of the signs.
  {
    const count = layout.signs.length;
    const geometry = keep(new THREE.PlaneGeometry(1, 1));
    const cells = new Float32Array(count * 4);
    const glow = new Float32Array(count * 3);
    const tint = new Float32Array(count * 3);
    const paint = keep(
      new THREE.ShaderMaterial({
        name: 'neon-street-signs',
        uniforms: { ...shared, uSheet: { value: options.signs }, uPainted: { value: options.signs ? 1 : 0 } },
        vertexShader: /* glsl */ `
          attribute vec4 cell;
          attribute vec3 glow;
          attribute vec3 tint;
          uniform float uCalm, uTime, uPulse, uTube, uBox;
          varying vec2 vUv;
          varying vec3 vTint;
          varying float vBright, vDepth, vY;
          void main() {
            vUv = vec2(cell.x + uv.x * cell.z, 1.0 - cell.y - (1.0 - uv.y) * cell.w);
            vTint = tint;
            // An old tube: a short, shallow dip every few seconds, never a strobe.
            float t = uTime * 0.21 + glow.y * 9.0;
            float dip = uCalm * step(0.001, glow.y) * step(0.94, fract(t)) * (0.5 + 0.5 * sin(uTime * 14.0));
            vBright = glow.x * mix(uBox, uTube, glow.z) * (1.0 - 0.45 * dip) * (1.0 + uPulse * 0.35);
            vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vY = world.y;
            vec4 seen = viewMatrix * world;
            vDepth = -seen.z;
            gl_Position = projectionMatrix * seen;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uSheet;
          uniform float uPainted;
          varying vec2 vUv;
          varying vec3 vTint;
          varying float vBright, vDepth, vY;
          ${COMMON}
          void main() {
            vec3 face = uPainted > 0.5 ? texture2D(uSheet, vUv).rgb : vTint * 0.8;
            // Light cuts through the wet air better than a wall does.
            gl_FragColor = vec4(haze(face * vBright, vDepth * 0.5, vY), 1.0);
            ${OUT}
          }`,
      }),
    );
    const mesh = keep(new THREE.InstancedMesh(geometry, paint, count));
    layout.signs.forEach((sign, i) => {
      matrix.compose(position.set(...sign.at), spin.setFromEuler(angles.set(0, sign.turn, 0)), size.set(sign.width, sign.height, 1));
      mesh.setMatrixAt(i, matrix);
      cells.set(sign.cell.at, i * 4);
      glow.set([sign.bright, sign.flicker, sign.cell.tube ? 1 : 0], i * 3);
      color.set(sign.cell.color).toArray(tint, i * 3);
    });
    geometry.setAttribute('cell', new THREE.InstancedBufferAttribute(cells, 4));
    geometry.setAttribute('glow', new THREE.InstancedBufferAttribute(glow, 3));
    geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
    mesh.name = 'neon-street-signs';
    group.add(mesh);
  }

  // Cables.
  {
    const points: number[] = [];
    for (const wire of layout.wires) for (let i = 1; i < wire.length; i += 1) points.push(...wire[i - 1]!, ...wire[i]!);
    const geometry = keep(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    const lines = new THREE.LineSegments(geometry, keep(new THREE.LineBasicMaterial({ color: '#0b0c16', transparent: true, opacity: 0.85 })));
    lines.name = 'neon-street-wires';
    group.add(lines);
  }

  // The floor itself is made elsewhere (floor.ts). Laid over it: the light of the street and the worn
  // paint on the road (added to what is there), and the pavements, which are of stone.
  const flat = (width: number, x: number, y: number, material: Three.Material, name: string) => {
    const shape = keep(new THREE.PlaneGeometry(width, 74));
    shape.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(shape, material);
    mesh.position.set(x, y, -26);
    mesh.name = name;
    group.add(mesh);
    return mesh;
  };
  const floorPaint = (pavement: boolean) =>
    keep(
      new THREE.ShaderMaterial({
        name: pavement ? 'neon-street-pavement' : 'neon-street-road-light',
        defines: pavement ? { PAVEMENT: 1 } : {},
        transparent: !pavement,
        depthWrite: pavement,
        blending: pavement ? THREE.NormalBlending : THREE.AdditiveBlending,
        polygonOffset: !pavement,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        uniforms: { ...shared, uRoad: { value: roadLight } },
        vertexShader: /* glsl */ `
          varying vec3 vAt;
          varying float vDepth;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vAt = world.xyz;
            vec4 seen = viewMatrix * world;
            vDepth = -seen.z;
            gl_Position = projectionMatrix * seen;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uRoad;
          varying vec3 vAt;
          varying float vDepth;
          ${COMMON}
          float line(float distance_, float width) {
            float soft = fwidth(distance_) + 1e-4;
            return 1.0 - smoothstep(width - soft, width + soft, abs(distance_));
          }
          void main() {
            vec2 p = vAt.xz;
            vec3 spill = stored(uRoad, vec2(${uvOf('p.x', LIGHT_X)}, ${uvOf('p.y', LIGHT_Z)}));
            #ifdef PAVEMENT
              vec2 slab = p / vec2(0.17, 0.34);
              vec2 joint = abs(fract(slab) - 0.5);
              vec2 soft = fwidth(slab);
              float seam = max(smoothstep(0.46 - soft.x, 0.5, joint.x), smoothstep(0.47 - soft.y, 0.5, joint.y)) * (1.0 - smoothstep(0.3, 0.9, max(soft.x, soft.y)));
              vec3 stone = vec3(0.24, 0.22, 0.27) * (0.85 + 0.3 * hash(floor(slab))) * (1.0 - 0.45 * seam);
              gl_FragColor = vec4(haze(stone * (vec3(0.10, 0.11, 0.22) + spill * 0.8), vDepth, 0.0), 1.0);
            #else
              float side = abs(p.x);
              float worn = mix(0.62 + 0.38 * hash(floor(p * 22.0)), 0.8, smoothstep(0.25, 0.8, fwidth(p.y * 22.0)));
              float yellow = line(side - ${(STREET.road - 0.16).toFixed(2)}, 0.02);
              float crossing = step(-9.6, p.y) * step(p.y, -7.6) * step(side, 1.4) * line(fract(p.x / 0.4) - 0.5, 0.26);
              vec3 paint = vec3(0.105, 0.11, 0.15) + (vec3(0.52, 0.34, 0.03) * yellow + vec3(0.42) * crossing) * worn * 0.8;
              // A soft pool of light where the dancer stands.
              float pool = exp(-dot(p * vec2(0.62, 0.72), p * vec2(0.62, 0.72)) * 0.9);
              vec3 light = paint * (spill * 1.1 + vec3(0.40, 0.38, 0.60) * pool) + (paint - vec3(0.105, 0.11, 0.15)) * vec3(0.10, 0.11, 0.22);
              gl_FragColor = vec4(light * exp(-max(vDepth - 7.0, 0.0) * 0.024), 1.0);
            #endif
            ${OUT}
          }`,
      }),
    );
  const roadGlow = flat(STREET.road * 2, 0, 0.003, floorPaint(false), 'neon-street-road-light');
  // Before the shadow of the dancer, which darkens it.
  roadGlow.renderOrder = -1;
  const stone = floorPaint(true);
  for (const side of [-1, 1]) flat(8, side * (STREET.road + 4), 0.03, stone, 'neon-street-pavement');

  // The end of the street: haze, the hill with its tower, and the blocks in front of it.
  const back = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(90, 46)),
    keep(
      new THREE.ShaderMaterial({
        name: 'neon-street-sky',
        uniforms: shared,
        vertexShader: /* glsl */ `
          varying vec2 vAt;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vAt = world.xy;
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          varying vec2 vAt;
          ${COMMON}
          void main() {
            vec2 p = vAt;
            float soft = fwidth(p.y) * 1.5;
            vec3 color = mix(uHaze * 1.2 + vec3(0.16, 0.055, 0.04), uHaze * 0.26, smoothstep(0.0, 8.0, p.y));
            float hill = 2.9 + 1.2 * exp(-(p.x - 1.0) * (p.x - 1.0) * 0.05) + 0.5 * sin(p.x * 0.33 + 1.0);
            color = mix(color, uHaze * 0.55, (1.0 - smoothstep(hill - soft, hill + soft, p.y)) * 0.75);
            float dx = abs(p.x - 1.0);
            float mast = max(max(step(dx, 0.055) * step(p.y, 5.2), step(dx, 0.26 - abs(p.y - 5.32) * 0.5) * step(abs(p.y - 5.32), 0.17)), step(dx, 0.02) * step(p.y, 6.2)) * step(hill - 0.1, p.y);
            color = mix(color, uHaze * 0.4, mast * 0.85);
            color += vec3(0.35, 0.75, 0.95) * uTube * step(dx, 0.24) * step(abs(p.y - 5.34), 0.035) * 0.8;
            color += vec3(1.0, 0.18, 0.2) * uTube * smoothstep(0.09, 0.0, length(vec2(dx, p.y - 6.2)));
            float block = floor(p.x / 0.9);
            float roof = 1.4 + 2.0 * hash(vec2(block, 3.0));
            float house = 1.0 - smoothstep(roof - soft, roof + soft, p.y);
            color = mix(color, uHaze * 0.62 + vec3(0.03, 0.01, 0.02), house * 0.9);
            vec2 grid = p / vec2(0.15, 0.2);
            float lit = step(0.72, hash(floor(grid) + 11.0)) * step(abs(fract(grid.x) - 0.5), 0.3) * step(abs(fract(grid.y) - 0.5), 0.26);
            color += vec3(0.9, 0.6, 0.35) * lit * house * 0.4 * uBox;
            gl_FragColor = vec4(color, 1.0);
            ${OUT}
          }`,
      }),
    ),
  );
  back.name = 'neon-street-sky';
  back.position.set(0, 18, -62.5);
  group.add(back);

  // Nothing of the street moves: its places need no working out again, and it is always in view.
  group.traverse((node) => {
    node.updateMatrix();
    node.matrixAutoUpdate = false;
    node.frustumCulled = false;
  });

  return {
    group,
    update(time, pulse, calm) {
      shared.uTime.value = time;
      shared.uPulse.value = calm ? 0 : Math.min(1, Math.max(0, pulse));
      shared.uCalm.value = calm ? 0 : 1;
    },
    dispose() {
      group.removeFromParent();
      group.clear();
      for (const thing of trash) thing.dispose();
      options.signs?.dispose();
    },
  };
}
