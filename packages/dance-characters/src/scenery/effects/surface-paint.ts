import type * as Three from 'three';
import type { Surface, ThreeModule } from '../types';

/**
 * M13 (D-215) — draws the pictures of the surfaces on the graphics chip of the visitor: nothing is
 * downloaded, and no picture of anyone else is used. A picture repeats without a seam. Colours are
 * written the way a screen shows them (sRGB); heights are in metres.
 */

/** Width in metres of the piece that repeats, and the parts of GLSL that paint it. */
interface Recipe {
  metres: number;
  glsl: string;
}

/** Noise that repeats after `f` cells. `p` runs from 0 to 1 over the picture; `s` makes one noise differ from another. */
const TOOLS = `
  uint mixBits(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    return v.x ^ (v.x >> 15u);
  }
  float hash(ivec2 c, int s) { return float(mixBits(uvec3(uint(c.x), uint(c.y), uint(s))) & 0xffffffu) / 16777215.0; }
  vec2 hash2(ivec2 c, int s) { return vec2(hash(c, s), hash(c, s + 517)); }
  ivec2 wrap(ivec2 c, ivec2 f) { return ((c % f) + f) % f; }
  float slope(ivec2 c, vec2 d, ivec2 f, int s) { float a = hash(wrap(c, f), s) * 6.2831853; return dot(vec2(cos(a), sin(a)), d); }
  float noise(vec2 p, ivec2 f, int s) {
    p *= vec2(f);
    ivec2 c = ivec2(floor(p)); vec2 d = fract(p); vec2 e = d * d * d * (d * (d * 6.0 - 15.0) + 10.0);
    return 1.5 * mix(mix(slope(c, d, f, s), slope(c + ivec2(1, 0), d - vec2(1, 0), f, s), e.x),
      mix(slope(c + ivec2(0, 1), d - vec2(0, 1), f, s), slope(c + ivec2(1, 1), d - vec2(1, 1), f, s), e.x), e.y);
  }
  float clouds(vec2 p, int f, int s) {
    return 0.55 * noise(p, ivec2(f), s) + 0.3 * noise(p, ivec2(f * 2), s + 1) + 0.17 * noise(p, ivec2(f * 4), s + 2) + 0.1 * noise(p, ivec2(f * 8), s + 3);
  }
  /** Distance to the nearest and the second nearest of scattered points, and a number for the nearest. */
  vec3 pebbles(vec2 p, int f, int s) {
    p *= float(f);
    ivec2 c = ivec2(floor(p)); vec3 best = vec3(9.0, 9.0, 0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 n = c + ivec2(x, y); ivec2 w = wrap(n, ivec2(f));
      float d = length(vec2(n) + hash2(w, s) - p);
      if (d < best.x) best = vec3(d, best.x, hash(w, s + 91)); else if (d < best.y) best.y = d;
    }
    return best;
  }
  /** Scattered short lines: 1 on a line. "wide" is a part of a cell. */
  float strokes(vec2 p, int f, float wide, float often, int s) {
    p *= float(f);
    ivec2 c = ivec2(floor(p)); float found = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 n = c + ivec2(x, y); ivec2 w = wrap(n, ivec2(f));
      if (hash(w, s) > often) continue;
      float a = hash(w, s + 1) * 3.1416; vec2 along = vec2(cos(a), sin(a)); vec2 d = p - vec2(n) - hash2(w, s + 2);
      float t = clamp(dot(d, along), -0.75, 0.75);
      float bend = (hash(w, s + 5) - 0.5) * 0.35 * t * t;
      float off = length(d - along * t - vec2(-along.y, along.x) * bend);
      found = max(found, (1.0 - smoothstep(wide * 0.4, wide, off)) * (0.25 + 0.75 * hash(w, s + 4)) * (1.0 - smoothstep(0.35, 0.75, abs(t))));
    }
    return found;
  }
  /** Thin winding cracks, in some places only. */
  float cracks(vec2 p, int f, float metresWide, float often, int s) {
    vec2 q = p + 0.012 * vec2(noise(p, ivec2(f * 9), s + 7), noise(p, ivec2(f * 9), s + 8));
    float n = noise(q, ivec2(f), s) + 0.35 * noise(q, ivec2(f * 3), s + 1);
    vec2 stepBy = vec2(0.002, 0.0);
    vec2 g = vec2(noise(q + stepBy.xy, ivec2(f), s) + 0.35 * noise(q + stepBy.xy, ivec2(f * 3), s + 1) - n, noise(q + stepBy.yx, ivec2(f), s) + 0.35 * noise(q + stepBy.yx, ivec2(f * 3), s + 1) - n) / 0.002;
    float off = abs(n) / (length(g) + 0.4) * METRES;
    float wide = max(metresWide, TEXEL);
    return (1.0 - smoothstep(wide * 0.5, wide * 1.6, off)) * smoothstep(1.0 - often, 1.25 - often, 0.5 + noise(p, ivec2(f + 1), s + 3));
  }
  float groove(float off, float wide) { return 1.0 - smoothstep(wide * 0.5, max(wide, TEXEL) * 1.15, off); }
  /** Distance to the nearest line of a grid with cells of this size (metres). */
  float gridLine(vec2 m, vec2 cell) { vec2 d = cell * 0.5 - abs(mod(m, cell) - cell * 0.5); return min(d.x, d.y); }
  float spread(float v, float a, float b) { return smoothstep(a, b, v); }
`;

const RECIPES: Readonly<Record<Surface, Recipe>> = {
  asphalt: {
    metres: 3,
    glsl: `
      vec3 stone = pebbles(p, 150, 1);
      float bump = 1.0 - spread(stone.x, 0.15, 0.72), wide = clouds(p, 2, 2), fine = noise(p, ivec2(330), 3);
      float crack = cracks(p, 3, 0.006, 0.42, 4), stain = spread(clouds(p, 3, 5) + 0.12 * fine, 0.02, 0.42);
      color = mix(vec3(0.13, 0.135, 0.15), vec3(0.31, 0.31, 0.32), clamp(0.28 + 0.42 * bump * (0.5 + stone.z) + 0.2 * fine + 0.25 * wide, 0.0, 1.0));
      color = mix(color, vec3(0.5, 0.49, 0.47), step(0.93, stone.z) * bump * 0.65);
      color *= mix(1.0, 0.72, stain) * mix(1.0, 0.35, crack);
      height = bump * 0.0024 + fine * 0.0003 + wide * 0.002 - crack * 0.006;
      rough = 0.93 - 0.12 * bump - 0.12 * stain; ao = 0.68 + 0.32 * bump - 0.45 * crack;`,
  },
  concrete: {
    // Cast in boards of 1.5 × 1 m, with the holes of the ties and streaks of rain.
    metres: 3,
    glsl: `
      ivec2 board = wrap(ivec2(floor(m / vec2(1.5, 1.0))), ivec2(2, 3));
      vec2 tie = mod(m, vec2(0.75, 0.5)) - vec2(0.375, 0.25); float hole = length(tie);
      float seam = groove(gridLine(m, vec2(1.5, 1.0)), 0.009), pit = 1.0 - spread(hole, 0.015, 0.022), rim = 1.0 - spread(abs(hole - 0.027), 0.002, 0.009);
      float wide = clouds(p, 2, 11), cloud = clouds(p, 9, 12), grain = noise(p, ivec2(260), 13);
      float streak = spread(noise(p, ivec2(46, 4), 14) + 0.4 * noise(p, ivec2(110, 6), 15), 0.16, 0.85) * spread(clouds(p, 3, 16), -0.12, 0.3);
      vec3 pore = pebbles(p, 60, 17); float pores = step(0.8, pore.z) * (1.0 - spread(pore.x, 0.05, 0.14));
      float crack = cracks(p, 2, 0.003, 0.2, 18);
      color = mix(vec3(0.36, 0.355, 0.35), vec3(0.65, 0.64, 0.615), clamp(0.52 + 0.28 * (hash(board, 19) - 0.5) + 0.35 * wide + 0.42 * cloud + 0.05 * grain, 0.0, 1.0));
      color = mix(color, vec3(0.23, 0.225, 0.22), streak * 0.6);
      color *= (1.0 - 0.5 * clamp(seam + pores * 0.8 + crack, 0.0, 1.0)); color = mix(color, vec3(0.1), pit * 0.9);
      height = wide * 0.003 + cloud * 0.0016 + grain * 0.0001 - seam * 0.004 - pores * 0.0012 - crack * 0.002 - pit * 0.009 + rim * 0.0007;
      rough = 0.88 + 0.1 * cloud - 0.14 * streak; ao = 1.0 - 0.5 * seam - 0.8 * pit - 0.4 * pores;`,
  },
  brick: {
    // 200 × 67 mm with the joint.
    metres: 1.6,
    glsl: `
      vec2 q = m + 0.0014 * vec2(noise(p, ivec2(40), 21), noise(p, ivec2(40), 22));
      vec2 size = vec2(0.2, 1.6 / 24.0); float row = floor(q.y / size.y); q.x += mod(row, 2.0) * 0.1;
      ivec2 id = wrap(ivec2(floor(q / size)), ivec2(8, 24));
      float one = hash(id, 23), odd = hash(id, 24), tilt = hash(id, 25) - 0.5, grain = noise(p, ivec2(230), 26), cloud = clouds(p, 14, 27), wide = clouds(p, 2, 28);
      float face = spread(gridLine(q, size) + 0.0016 * noise(p, ivec2(70), 29), 0.0042, 0.0042 + max(0.0042, TEXEL));
      vec3 clay = mix(vec3(0.40, 0.185, 0.14), vec3(0.625, 0.335, 0.235), clamp(one + 0.3 * grain + 0.35 * cloud, 0.0, 1.0));
      clay = mix(clay, vec3(0.24, 0.15, 0.14), step(0.87, odd) * 0.8); clay = mix(clay, vec3(0.7, 0.48, 0.36), step(odd, 0.08) * 0.55);
      color = mix(mix(vec3(0.42, 0.40, 0.375), vec3(0.57, 0.545, 0.51), clamp(0.5 + 0.5 * grain + cloud, 0.0, 1.0)), clay, face);
      color *= mix(1.0, 0.68, spread(wide, 0.0, 0.5));
      height = face * (0.0055 + grain * 0.0005 + cloud * 0.0012 + tilt * 0.0022) + (1.0 - face) * grain * 0.0006;
      rough = 0.93 - 0.13 * face + 0.1 * grain; ao = 0.5 + 0.5 * face;`,
  },
  tile: {
    // Glazed wall tiles, 100 mm.
    metres: 1,
    glsl: `
      ivec2 id = ivec2(floor(m / 0.1)); float one = hash(id, 31), wide = clouds(p, 2, 32), wave = noise(p, ivec2(17), 33);
      float face = spread(gridLine(m, vec2(0.1)), 0.0016, 0.0016 + max(0.0022, TEXEL));
      vec2 lean = (hash2(id, 34) - 0.5) * 0.012; float dirt = spread(clouds(p, 5, 35), 0.1, 0.6);
      color = mix(vec3(0.33, 0.335, 0.35), vec3(0.64, 0.665, 0.70) * (0.93 + 0.13 * one), face);
      color *= mix(1.0, 0.8, dirt * (1.0 - 0.5 * face)) * (1.0 + 0.1 * wide);
      height = face * (0.0018 + dot(mod(m, 0.1) - 0.05, lean) + wave * 0.00015);
      rough = mix(0.9, 0.16 + 0.22 * dirt + 0.05 * one, face); ao = 0.6 + 0.4 * face;`,
  },
  metal: {
    // Galvanised steel, scratched in use.
    metres: 1,
    glsl: `
      vec2 q = p + 0.008 * vec2(noise(p, ivec2(24), 41), noise(p, ivec2(24), 42)); vec3 flake = pebbles(q, 17, 43);
      float brush = noise(p, ivec2(9, 260), 44), scratch = max(strokes(p, 7, 0.013, 0.75, 45), strokes(p, 13, 0.02, 0.5, 46)), wide = clouds(p, 2, 47);
      float grime = spread(clouds(p, 3, 48) + 0.15 * noise(p, ivec2(80), 49), 0.12, 0.62), rust = spread(clouds(p, 5, 50) + 0.18 * noise(p, ivec2(100), 51), 0.52, 0.72);
      color = mix(vec3(0.56, 0.575, 0.595), vec3(0.72, 0.735, 0.755), clamp(0.5 + 0.38 * (flake.z - 0.5) + 0.2 * brush, 0.0, 1.0));
      color = mix(color, vec3(0.88), scratch * 0.45); color = mix(color, vec3(0.32, 0.305, 0.29), grime * 0.45); color = mix(color, vec3(0.42, 0.22, 0.12), rust * 0.85);
      height = wide * 0.0022 + flake.z * 0.00012 + brush * 0.00004 - scratch * 0.0003 - rust * 0.0004;
      rough = 0.33 + 0.05 * (flake.z - 0.5) + 0.05 * brush + 0.25 * grime + 0.4 * rust; metal = 1.0 - 0.3 * grime - 0.85 * rust; ao = 1.0 - 0.2 * grime;`,
  },
  wood: {
    // Eight boards of 125 mm, the grain along y.
    metres: 1,
    glsl: `
      float board = floor(m.x / 0.125); ivec2 id = ivec2(int(board), 0); float one = hash(id, 61);
      vec2 q = vec2(p.x + 0.006 * noise(p, ivec2(8, 3), 62), p.y); float shift = hash(id, 63);
      float ring = noise(vec2(q.x, fract(q.y + shift)), ivec2(26, 2), 64); float grain = 0.5 + 0.5 * sin(ring * 26.0 + q.x * 150.0);
      float fibre = noise(p, ivec2(240, 7), 65), wear = clouds(p, 3, 66);
      float gap = groove(abs(mod(m.x + 0.0625, 0.125) - 0.0625), 0.0022); float butt = groove(abs(mod(m.y - shift, 1.0) - 0.5), 0.0022); gap = max(gap, butt);
      color = mix(vec3(0.30, 0.195, 0.125), vec3(0.53, 0.375, 0.255), clamp(0.25 + 0.42 * one + 0.3 * grain + 0.35 * fibre + 0.3 * wear, 0.0, 1.0));
      color *= 1.0 - 0.8 * gap;
      height = grain * 0.0003 + fibre * 0.0003 + one * 0.0006 - gap * 0.004;
      rough = 0.72 - 0.12 * grain + 0.25 * wear; ao = 1.0 - 0.7 * gap;`,
  },
  plastic: {
    metres: 0.5,
    glsl: `
      vec3 dot_ = pebbles(p, 90, 71); float wide = clouds(p, 2, 72), scratch = strokes(p, 6, 0.012, 0.6, 73), dust = spread(clouds(p, 4, 74), 0.1, 0.6);
      color = vec3(0.725, 0.74, 0.775) * (1.0 + 0.06 * wide - 0.07 * dust) + scratch * 0.05;
      height = (1.0 - dot_.x) * 0.00016 - scratch * 0.0001; rough = 0.46 + 0.14 * dust + 0.15 * scratch; ao = 1.0 - 0.1 * dust;`,
  },
  glass: {
    // Not quite even, with dust and the marks of old rain.
    metres: 2,
    glsl: `
      float wave = clouds(p, 2, 81), dust = spread(clouds(p, 3, 82) + 0.3 * noise(p, ivec2(60, 5), 83), 0.0, 0.8); vec3 spot = pebbles(p, 70, 84);
      float mark = step(0.75, spot.z) * (1.0 - spread(abs(spot.x - 0.22), 0.02, 0.09));
      color = mix(vec3(0.085, 0.125, 0.165), vec3(0.17, 0.21, 0.24), 0.4 * dust + 0.5 * mark);
      height = wave * 0.004; rough = 0.06 + 0.2 * dust + 0.25 * mark; metal = 0.3; ao = 1.0;`,
  },
  fabric: {
    // A heavy curtain, woven; the folds are left to the shape.
    metres: 0.4,
    glsl: `
      vec2 t = p * 80.0; vec2 c = floor(t); vec2 d = fract(t) - 0.5; float over = mod(c.x + c.y, 2.0);
      float thread = mix(cos(d.x * 3.0) * (0.55 + 0.45 * cos(d.y * 3.1416)), cos(d.y * 3.0) * (0.55 + 0.45 * cos(d.x * 3.1416)), over);
      float wide = clouds(p, 3, 91), fuzz = noise(p, ivec2(150), 92);
      color = vec3(0.345, 0.275, 0.38) * (0.66 + 0.42 * thread + 0.1 * fuzz + 0.18 * wide);
      height = thread * 0.0011; rough = 0.97; ao = 0.6 + 0.4 * thread;`,
  },
  stagefloor: {
    // Black decks of 1 × 1 m, screwed down, with the marks of shoes.
    metres: 2,
    glsl: `
      vec2 deck = mod(m, 1.0); vec2 edge = min(deck, 1.0 - deck); float seam = groove(min(edge.x, edge.y), 0.0055), screw = 1.0 - spread(length(edge - 0.045), 0.009, 0.013);
      float one = hash(wrap(ivec2(floor(m)), ivec2(2)), 101), wide = clouds(p, 2, 102), grit = noise(p, ivec2(210), 103);
      float smear = spread(clouds(p, 5, 104), 0.05, 0.6), scuff = max(strokes(p, 9, 0.05, 0.5, 105) * 0.8, strokes(p, 14, 0.014, 0.6, 106)), dust = spread(grit + 1.3 * wide, 0.6, 1.3);
      color = mix(vec3(0.075, 0.078, 0.095), vec3(0.15, 0.155, 0.18), clamp(0.4 + 0.3 * one + 0.45 * wide + 0.15 * grit, 0.0, 1.0));
      color = mix(color, vec3(0.34, 0.345, 0.37), clamp(scuff * 0.28 + dust * 0.2, 0.0, 1.0)); color *= 1.0 - 0.85 * seam; color = mix(color, vec3(0.42, 0.43, 0.45), screw * 0.8);
      height = grit * 0.00022 + wide * 0.0008 - seam * 0.0026 + screw * 0.0005;
      rough = 0.28 + 0.12 * wide + 0.12 * smear + 0.24 * scuff + 0.14 * dust + 0.4 * seam; metal = screw * 0.9; ao = 1.0 - 0.7 * seam;`,
  },
};

/** Width in metres of one repeat. */
export const surfaceMetres = (surface: Surface): number => RECIPES[surface].metres;

export const PUDDLE_METRES = 11;
/** Where water stands: a much wider pattern than any surface, so that no two places look the same. */
const PUDDLES = 'float w = clouds(p, 3, 111) + 0.10 * noise(p, ivec2(40), 112) + 0.05 * noise(p, ivec2(90), 113); picture = vec4(vec3(smoothstep(-0.30, 0.55, w)), 1.0);';

export interface SurfacePictures {
  map: Three.Texture;
  /** Bumps, and ambient shadow / roughness / metalness in red, green and blue; only with detail. */
  normal: Three.Texture | null;
  arm: Three.Texture | null;
}

export interface SurfacePainter {
  surface(surface: Surface): SurfacePictures;
  puddles(): Three.Texture;
  dispose(): void;
}

export function createPainter(THREE: ThreeModule, renderer: Three.WebGLRenderer, size: number, detail: boolean): SurfacePainter {
  const targets = new Set<Three.WebGLRenderTarget>();
  const sheet = new THREE.PlaneGeometry(2, 2);
  const camera = new THREE.Camera();
  const anisotropy = Math.min(detail ? 8 : 4, renderer.capabilities.getMaxAnisotropy());

  const paint = (width: number, count: number, metres: number, body: string, colored: boolean): Three.Texture[] => {
    const target = new THREE.WebGLRenderTarget(width, width, {
      count,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      anisotropy,
    });
    targets.add(target);
    // Kept as sRGB, for the dark steps: the graphics chip converts when writing and when reading.
    if (colored) target.texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      vertexShader: 'in vec3 position; out vec2 at; void main() { at = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; precision highp int;
        #define METRES ${metres.toFixed(4)}
        #define TEXEL ${(metres / width).toFixed(7)}
        in vec2 at;
        layout(location = 0) out vec4 picture;
        ${count > 1 ? 'layout(location = 1) out vec4 bumps;\nlayout(location = 2) out vec4 arm;' : ''}
        ${TOOLS}
        ${body}`,
    });
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(sheet, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const before = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(before);
      material.dispose();
    }
    return target.textures;
  };

  let water: Three.Texture | null = null;
  return {
    surface(surface) {
      const { metres, glsl } = RECIPES[surface];
      const look = `void look(vec2 p, out vec3 color, out float height, out float rough, out float metal, out float ao) {
        vec2 m = p * METRES; metal = 0.0;
        ${glsl}
      }`;
      const [map, normal, arm] = paint(
        size,
        detail ? 3 : 1,
        metres,
        `${look}
        void main() {
          vec3 color, unused; float height, right, above, rough, metal, ao, r, t, o;
          look(at, color, height, rough, metal, ao);
          ${
            detail
              ? `look(at + vec2(TEXEL / METRES, 0.0), unused, right, r, t, o);
          look(at + vec2(0.0, TEXEL / METRES), unused, above, r, t, o);
          bumps = vec4(normalize(vec3(height - right, height - above, TEXEL)) * 0.5 + 0.5, 1.0);
          arm = vec4(clamp(vec3(ao, rough, metal), 0.0, 1.0), 1.0);`
              : 'color *= mix(1.0, ao, 0.6);'
          }
          picture = vec4(pow(clamp(color, 0.0, 1.0), vec3(2.2)), 1.0);
        }`,
        true,
      );
      return { map: map!, normal: normal ?? null, arm: arm ?? null };
    },
    puddles() {
      water ??= paint(Math.min(256, size), 1, PUDDLE_METRES, `void main() { vec2 p = at; ${PUDDLES} }`, false)[0]!;
      return water;
    },
    dispose() {
      for (const target of targets) target.dispose();
      targets.clear();
      sheet.dispose();
    },
  };
}
