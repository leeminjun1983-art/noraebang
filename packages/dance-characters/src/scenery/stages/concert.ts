import type * as Three from 'three';
import { AIR_LAYER, type BeamSpec, type SceneryContext, type SceneryFrame, type StageBuild, type StageModule, type ThreeModule } from '../types';
import { CONCERT_PALETTES, HALL_FLOOR, crowdSeats, createTempoWatch, crowdSize, frontSeats, frontSize, showAt, type Seat } from './concert/show';

/**
 * A concert hall round the dancer: a deck with light edges, a big screen, a bridge of lamps and a
 * crowd holding light sticks. Every kind of thing is one instanced mesh and all movement happens
 * on the graphics chip, so the hall is about a dozen draw calls whatever the size of the crowd.
 * Nothing here copies a real venue, artist, logo or light stick.
 */

type Place = readonly [number, number, number];

/** The bridge the lamps hang from. */
const BRIDGE = { y: 1.56, z: -3.1, halfWidth: 2.7 } as const;
const DECK = { halfWidth: 2.9, back: -3.3, front: 1.6 } as const;
const SCREEN = { width: 2.1, height: 1.12, y: 0.99, z: -4 } as const;

/** Written to the picture like the built-in materials do: linear light, then the colour space of the target. */
const FINISH = /* glsl */ `
  #include <colorspace_fragment>
`;

/** One raised arm: the turn of a point around the shoulder, the same for the arm and for the stick in its hand. */
const PERSON = /* glsl */ `
  attribute float aChance;
  uniform float uSway, uScatter, uHop, uEnergy;
  const vec3 SHOULDER = vec3(0.13, 0.86, 0.0);
  vec3 person(vec3 p, float arm, vec3 seat) {
    float own = fract(aChance * 7.31);
    // The swing runs through the hall as a wave.
    float phase = uSway + seat.x * 0.12 + (aChance - 0.5) * uScatter * 2.0;
    float reach = mix(0.25, 1.0, uEnergy);
    float tilt = sin(phase) * mix(0.25, 0.5, own) * reach;
    if (arm > 0.5 && arm < 1.5) {
      vec3 q = p - SHOULDER;
      float c = cos(tilt), s = sin(tilt);
      q.xy = mat2(c, s, -s, c) * q.xy;
      float lean = mix(0.7, 0.12, uEnergy) + (own - 0.5) * 0.3;
      c = cos(lean); s = sin(lean);
      q.yz = mat2(c, s, -s, c) * q.yz;
      p = q + SHOULDER;
    } else {
      p.x += sin(phase) * 0.035 * p.y * reach;
    }
    if (abs(arm - 2.0) < 0.5 && p.y < 1.06 && p.z < 0.0) p.y -= step(0.45, own) * 0.13 * (1.06 - p.y) / 0.06;
    p.y += uHop * uEnergy * 0.05 * step(0.35, own);
    return p;
  }
`;

/** Several shapes as one geometry. `mark` is written to every corner of the shape as `aMark`. */
function join(THREE: ThreeModule, shapes: ReadonlyArray<{ geometry: Three.BufferGeometry; mark?: number }>): Three.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const marks: number[] = [];
  for (const { geometry, mark = 0 } of shapes) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    position.push(...(flat.getAttribute('position').array as Float32Array));
    normal.push(...(flat.getAttribute('normal').array as Float32Array));
    for (let i = 0; i < flat.getAttribute('position').count; i += 1) marks.push(mark);
    if (flat !== geometry) flat.dispose();
    geometry.dispose();
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  joined.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  joined.setAttribute('aMark', new THREE.Float32BufferAttribute(marks, 1));
  return joined;
}

function build({ THREE, quality, random }: SceneryContext): StageBuild {
  const root = new THREE.Group();
  root.name = 'concert';
  const trash: Array<{ dispose(): void }> = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };

  const colorA = new THREE.Color();
  const colorB = new THREE.Color();
  const colorC = new THREE.Color();
  const uniforms = {
    uTime: { value: 0 },
    uSway: { value: 0 },
    uScatter: { value: 1 },
    uHop: { value: 0 },
    uPulse: { value: 0 },
    uEnergy: { value: 0 },
    uScene: { value: 0 },
    uA: { value: colorA },
    uB: { value: colorB },
    uC: { value: colorC },
  };

  const shader = (vertexShader: string, fragmentShader: string, extra: Partial<Three.ShaderMaterialParameters> = {}) =>
    keep(new THREE.ShaderMaterial({ ...extra, uniforms: { ...uniforms, ...extra.uniforms }, vertexShader, fragmentShader }));
  const glowing = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;

  const add = (name: string, geometry: Three.BufferGeometry, material: Three.Material, order = 0) => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    mesh.name = name;
    mesh.renderOrder = order;
    root.add(mesh);
    return mesh;
  };

  // ---- The hall: haze that takes the colour of the show ------------------------------------------
  add(
    'concert-hall',
    new THREE.CylinderGeometry(18, 18, 14, 40, 1, true, Math.PI / 2 + 0.2, Math.PI - 0.4).translate(0, 4, 0),
    shader(
      /* glsl */ `varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      /* glsl */ `
        uniform vec3 uA, uB; uniform float uPulse, uEnergy; varying vec3 vAt;
        void main() {
          float up = smoothstep(-1.0, 6.0, vAt.y);
          float side = smoothstep(-7.0, 7.0, vAt.x);
          vec3 haze = mix(uA, uB, side) * mix(0.1, 0.015, up) * (0.55 + 0.35 * uEnergy + 0.2 * uPulse * uEnergy);
          gl_FragColor = vec4(vec3(0.006, 0.007, 0.016) + haze, 1.0);
          ${FINISH}
        }`,
      { side: THREE.BackSide },
    ),
    -3,
  );

  // ---- The deck and its light edges --------------------------------------------------------------
  const deckDepth = DECK.front - DECK.back;
  const deckMiddle = (DECK.front + DECK.back) / 2;
  // Light on the floor, laid over whatever the floor is: the followspot and two coloured pools.
  add(
    'concert-pools',
    new THREE.PlaneGeometry(DECK.halfWidth * 2, deckDepth).rotateX(-Math.PI / 2).translate(0, 0.004, deckMiddle),
    shader(
      /* glsl */ `varying vec2 vAt; void main() { vAt = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      /* glsl */ `
        uniform vec3 uA, uB, uC; uniform float uPulse, uEnergy; varying vec2 vAt;
        float pool(vec2 at, float size) { return pow(max(0.0, 1.0 - length((vAt - at) * vec2(1.0, 0.75)) / size), 1.4); }
        void main() {
          vec3 light = mix(vec3(1.0), uC, 0.35) * pool(vec2(0.0), 1.05) * 0.24;
          light += uA * pool(vec2(-1.4, -1.2), 1.6) * (0.14 + 0.16 * uPulse) * uEnergy;
          light += uB * pool(vec2(1.4, -1.2), 1.6) * (0.14 + 0.16 * uPulse) * uEnergy;
          gl_FragColor = vec4(light, 1.0);
          ${FINISH}
        }`,
      { ...glowing, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 },
    ),
    -1,
  );

  const strip = (width: number, height: number, depth: number, x: number, y: number, z: number) => ({ geometry: new THREE.BoxGeometry(width, height, depth).translate(x, y, z) });
  add(
    'concert-edges',
    join(THREE, [
      strip(DECK.halfWidth * 2, 0.02, 0.02, 0, 0.005, DECK.front),
      strip(DECK.halfWidth * 2, 0.035, 0.03, 0, 0.01, DECK.back),
      strip(0.03, 0.035, deckDepth, -DECK.halfWidth, 0.01, deckMiddle),
      strip(0.03, 0.035, deckDepth, DECK.halfWidth, 0.01, deckMiddle),
      // The frame of the big screen.
      strip(SCREEN.width + 0.08, 0.025, 0.04, 0, SCREEN.y + SCREEN.height / 2 + 0.03, SCREEN.z),
      strip(SCREEN.width + 0.08, 0.025, 0.04, 0, SCREEN.y - SCREEN.height / 2 - 0.03, SCREEN.z),
    ]),
    shader(
      /* glsl */ `varying float vX; void main() { vX = position.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      /* glsl */ `
        uniform vec3 uA, uB; uniform float uPulse, uEnergy; varying float vX;
        void main() {
          vec3 color = mix(uA, uB, smoothstep(-2.2, 2.2, vX));
          gl_FragColor = vec4(mix(color, vec3(1.0), 0.06) * ${quality.bloom ? '1.9' : '1.0'} * (0.5 + 0.5 * uEnergy + 0.7 * uPulse * uEnergy), 1.0);
          ${FINISH}
        }`,
    ),
  );

  // ---- The bridge and the towers -----------------------------------------------------------------
  const bars: Array<{ geometry: Three.BufferGeometry }> = [];
  const bar = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number) => {
    const from = new THREE.Vector3(ax, ay, az);
    const along = new THREE.Vector3(bx, by, bz).sub(from);
    const length = along.length();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.divideScalar(length));
    const middle = new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    bars.push({ geometry: new THREE.CylinderGeometry(thick, thick, length, 5, 1, true).applyQuaternion(turn).translate(middle.x, middle.y, middle.z) });
  };
  const deep = 0.16;
  for (const y of [BRIDGE.y, BRIDGE.y + deep]) for (const z of [BRIDGE.z, BRIDGE.z - deep]) bar(-BRIDGE.halfWidth, y, z, BRIDGE.halfWidth, y, z, 0.012);
  const bays = 22;
  for (let i = 0; i < bays; i += 1) {
    const x = -BRIDGE.halfWidth + (i / bays) * BRIDGE.halfWidth * 2;
    const next = x + (BRIDGE.halfWidth * 2) / bays;
    bar(x, BRIDGE.y + (i % 2 ? deep : 0), BRIDGE.z, next, BRIDGE.y + (i % 2 ? 0 : deep), BRIDGE.z, 0.007);
  }
  for (const side of [-1, 1]) {
    const x = side * BRIDGE.halfWidth;
    for (const dx of [0, side * deep]) for (const dz of [0, -deep]) bar(x + dx, HALL_FLOOR, BRIDGE.z + dz, x + dx, BRIDGE.y + 0.3, BRIDGE.z + dz, 0.012);
    for (let i = 0; i < 11; i += 1) {
      const y = HALL_FLOOR + i * 0.22;
      bar(x + (i % 2 ? side * deep : 0), y, BRIDGE.z, x + (i % 2 ? 0 : side * deep), y + 0.22, BRIDGE.z, 0.007);
    }
    // The big screen stands on two legs.
    bar(side * SCREEN.width * 0.42, HALL_FLOOR, SCREEN.z - 0.06, side * SCREEN.width * 0.42, SCREEN.y, SCREEN.z - 0.06, 0.03);
  }
  add(
    'concert-metal',
    join(THREE, bars),
    shader(
      /* glsl */ `
        varying vec3 vN; varying float vX;
        void main() { vN = normalize(normal); vX = position.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      /* glsl */ `
        uniform vec3 uA, uB; uniform float uEnergy; varying vec3 vN; varying float vX;
        void main() {
          vec3 light = mix(uA, uB, smoothstep(-2.5, 2.5, vX));
          vec3 color = vec3(0.035, 0.037, 0.05) + light * 0.22 * (0.3 + 0.7 * uEnergy) * max(0.0, 0.3 - 0.7 * vN.y);
          gl_FragColor = vec4(color, 1.0);
          ${FINISH}
        }`,
    ),
  );

  // ---- The big screen ----------------------------------------------------------------------------
  add(
    'concert-screen',
    new THREE.PlaneGeometry(SCREEN.width, SCREEN.height).translate(0, SCREEN.y, SCREEN.z),
    shader(
      /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      /* glsl */ `
        uniform vec3 uA, uB, uC; uniform float uTime, uPulse, uEnergy, uScene;
        varying vec2 vUv;
        float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
        void main() {
          vec2 p = (vUv - 0.5) * vec2(${(SCREEN.width / SCREEN.height).toFixed(4)}, 1.0);
          float r = length(p);
          vec3 back = mix(uA, uB, clamp(vUv.x + 0.25 * sin(uTime * 0.3), 0.0, 1.0)) * mix(0.34, 0.1, vUv.y);
          vec3 color = back;
          if (uScene < 0.5) {
            // Rings that widen.
            float ring = smoothstep(0.42, 0.5, abs(fract(r * 3.2 - uTime * 0.35) - 0.5));
            color += mix(uB, uC, r) * ring * 0.55;
          } else if (uScene < 1.5) {
            // Columns of light. They follow the beat, not the sound: the app does not hear the video.
            float column = floor(vUv.x * 22.0);
            float height = 0.18 + 0.5 * hash(column) * (0.45 + 0.55 * uPulse) + 0.1 * sin(uTime * 1.3 + column);
            float inside = step(0.18, fract(vUv.x * 22.0)) * step(abs(vUv.y - 0.5) * 2.0, height);
            color += mix(uA, uC, abs(vUv.y - 0.5) * 2.0) * inside * 0.6;
          } else if (uScene < 2.5) {
            // Rays that turn.
            float ray = smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(atan(p.y, p.x) * 12.0 + uTime * 0.5));
            color += mix(uC, uA, smoothstep(0.0, 0.9, r)) * ray * 0.45 * smoothstep(0.05, 0.4, r);
          } else {
            // Slanted bands.
            float band = smoothstep(0.35, 0.45, abs(fract((p.x + p.y * 0.6) * 2.2 - uTime * 0.18) - 0.5));
            color += mix(uB, uA, vUv.y) * band * 0.6;
          }
          color *= 0.75 + 0.4 * uPulse * uEnergy;
          // The dots of the wall, as long as they are big enough to be seen as lamps.
          vec2 lamp = vUv * vec2(160.0, 90.0);
          float fine = smoothstep(0.5, 0.2, max(fwidth(lamp.x), fwidth(lamp.y)));
          vec2 dotAt = fract(lamp) - 0.5;
          color *= mix(1.0, 1.25 * smoothstep(0.55, 0.3, length(dotAt)), fine * 0.6);
          gl_FragColor = vec4(color * mix(0.35, 1.0, uEnergy), 1.0);
          ${FINISH}
        }`,
    ),
  );
  add(
    'concert-screen-back',
    new THREE.BoxGeometry(SCREEN.width + 0.06, SCREEN.height + 0.06, 0.06).translate(0, SCREEN.y, SCREEN.z - 0.04),
    keep(new THREE.MeshBasicMaterial({ color: 0x05060a })),
  );

  // ---- The crowd ---------------------------------------------------------------------------------
  const front = frontSize(quality.crowd);
  const seats = [...crowdSeats(crowdSize(quality.crowd), random), ...frontSeats(front, random)];
  const chances = new Float32Array(seats.map((seat) => seat.chance));
  const placer = new THREE.Object3D();
  const people = (name: string, geometry: Three.BufferGeometry, material: Three.Material, who: readonly Seat[], order = 0, first = 0, layer = 0) => {
    const own = keep(geometry);
    own.setAttribute('aChance', new THREE.InstancedBufferAttribute(chances.slice(first, first + who.length), 1));
    const mesh = keep(new THREE.InstancedMesh(own, material, who.length));
    who.forEach((seat, index) => {
      placer.position.set(seat.x, seat.y, seat.z);
      placer.rotation.set(0, seat.yaw, 0);
      placer.scale.setScalar(seat.scale);
      placer.updateMatrix();
      mesh.setMatrixAt(index, placer.matrix);
    });
    mesh.name = name;
    mesh.renderOrder = order;
    // They move in the shader; the box around the resting crowd would hide the ones at the edge.
    mesh.frustumCulled = false;
    mesh.layers.set(layer);
    root.add(mesh);
  };

  /** Colours go through the crowd in blocks, with a few people who hold another one. */
  const stickColor = /* glsl */ `
    uniform vec3 uA, uB, uC;
    vec3 stickColor(vec3 seat) {
      float block = step(0.5, fract(seat.x * 0.11 + seat.z * 0.07 + 0.25));
      if (seat.z > 0.0) block = step(0.0, seat.x);
      vec3 color = mix(uA, uB, block);
      return mix(color, uC, step(0.8, fract(aChance * 3.7)));
    }`;

  const outline = [[0.11, 0.3], [0.1, 0.55], [0.15, 0.8], [0.16, 0.87], [0.12, 0.91], [0.04, 0.94], [0.038, 1.0]] as const;
  /** Hips to neck in one turned shape, flatter than wide; head, hair, the raised arm and the hanging one. `fine` is for the rows near the stage. */
  const person = (fine: boolean) => {
    const profile = (fine ? outline : [outline[0], outline[2], outline[4], outline[6]]).map(([x, y]) => new THREE.Vector2(x, y));
    const head = fine ? new THREE.SphereGeometry(0.085, 7, 5) : new THREE.IcosahedronGeometry(0.09, 0);
    return join(THREE, [
      { geometry: new THREE.LatheGeometry(profile, fine ? 7 : 5).scale(1, 1, 0.62) },
      { geometry: head.scale(0.92, 1.12, 1).translate(0, 1.04, 0.01) },
      // Hair: a cap over the back of the head; how far it hangs differs in the shader.
      { geometry: new THREE.SphereGeometry(0.102, fine ? 8 : 5, fine ? 4 : 2, 0, Math.PI * 2, 0, Math.PI * 0.62).rotateX(-0.45).translate(0, 1.055, -0.012), mark: 2 },
      { geometry: new THREE.CylinderGeometry(0.028, 0.04, 0.4, fine ? 5 : 3, 1, true).translate(0.13, 1.06, 0), mark: 1 },
      ...(fine ? [{ geometry: new THREE.CylinderGeometry(0.034, 0.03, 0.3, 4, 1, true).rotateZ(-0.35).translate(-0.2, 0.74, 0.02) }] : []),
    ]);
  };
  const personPaint = shader(
      /* glsl */ `
        ${PERSON} ${stickColor}
        attribute float aMark; uniform float uPulse; varying vec3 vColor;
        void main() {
          vec3 seat = instanceMatrix[3].xyz;
          vec4 at = instanceMatrix * vec4(person(position, aMark, seat), 1.0);
          vec3 n = normalize(mat3(instanceMatrix) * normal);
          // Lit by the stage they look at, and a little by the stick in their own hand.
          vec3 toStage = normalize(vec3(0.0, 1.5, -1.0) - at.xyz);
          float lit = max(0.0, dot(n, toStage));
          float near = 7.0 / max(5.0, length(at.xyz));
          vec3 cloth = mix(vec3(0.05, 0.05, 0.075), vec3(0.13, 0.11, 0.14), fract(aChance * 13.7));
          float hair = step(1.5, aMark);
          cloth = mix(cloth, vec3(0.02, 0.016, 0.02), hair);
          // Haze swallows the far rows.
          near *= near;
          vColor = cloth * 0.3 + (cloth + 0.035 * (1.0 - hair)) * mix(uA, uB, smoothstep(-3.0, 3.0, seat.x)) * lit * near * (0.8 + 0.6 * uPulse * uEnergy);
          vColor += stickColor(seat) * 0.035 * smoothstep(0.8, 1.2, position.y) * (0.4 + 0.6 * uEnergy);
          gl_Position = projectionMatrix * modelViewMatrix * at;
        }`,
      /* glsl */ `varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); ${FINISH} }`,
    );
  const behind = seats.length - front;
  const near = Math.round(behind * 0.3);
  // Dark, and many triangles: the mirror picture of the floor does without the bodies (AIR_LAYER).
  people('concert-people', person(true), personPaint, seats.slice(0, near), 0, 0, AIR_LAYER);
  people('concert-people-far', person(false), personPaint, seats.slice(near, behind), 0, near, AIR_LAYER);

  const stick = (sides: number, caps: number) =>
    join(THREE, [
      { geometry: new THREE.CapsuleGeometry(0.022, 0.2, caps, sides).translate(0.13, 1.4, 0), mark: 1 },
      { geometry: new THREE.CylinderGeometry(0.016, 0.016, 0.1, sides, 1, true).translate(0.13, 1.25, 0) },
    ]);
  const stickPaint = shader(
    /* glsl */ `
      ${PERSON} ${stickColor}
      attribute float aMark; varying vec3 vColor, vN, vEye; varying float vLit;
      uniform float uPulse;
      void main() {
        vec3 seat = instanceMatrix[3].xyz;
        vec4 at = modelViewMatrix * instanceMatrix * vec4(person(position, 1.0, seat), 1.0);
        vColor = stickColor(seat) * ${quality.bloom ? '2.1' : '0.85'} * (1.0 + 0.5 * uPulse * uEnergy) * (seat.z > 0.0 ? 0.6 : 1.0);
        vLit = aMark;
        vN = mat3(modelViewMatrix) * mat3(instanceMatrix) * normal;
        vEye = -at.xyz;
        gl_Position = projectionMatrix * at;
      }`,
    /* glsl */ `
      varying vec3 vColor, vN, vEye; varying float vLit;
      void main() {
        // A white core inside a coloured shell.
        float core = pow(max(0.0, dot(normalize(vN), normalize(vEye))), 3.0);
        gl_FragColor = vec4(mix(vec3(0.03), mix(vColor, vec3(${quality.bloom ? '2.4' : '1.1'}), ${quality.bloom ? '0.3' : '0.5'} * core), vLit), 1.0);
        ${FINISH}
      }`,
  );
  people('concert-sticks', stick(5, 1), stickPaint, seats.slice(0, near));
  const far = new THREE.CylinderGeometry(0.02, 0.022, 0.24, 4).translate(0.13, 1.4, 0);
  people('concert-sticks-far', join(THREE, [{ geometry: far, mark: 1 }]), stickPaint, seats.slice(near, behind), 0, near);
  // The few near the camera are big in the picture: rounder ones.
  people('concert-front', stick(14, 5), stickPaint, seats.slice(behind), 0, behind);

  // The glow of the sticks where no bloom makes one. createGlows stands still; these swing with the arms.
  if (!quality.bloom) {
    people(
      'concert-halos',
      new THREE.PlaneGeometry(1, 1),
      shader(
        /* glsl */ `
          ${PERSON} ${stickColor}
          varying vec2 vUv; varying vec3 vColor; uniform float uPulse;
          void main() {
            vUv = uv - 0.5;
            vec3 seat = instanceMatrix[3].xyz;
            // The ends of the stick as the camera sees them; the halo is laid around that line.
            vec4 low = modelViewMatrix * instanceMatrix * vec4(person(vec3(0.13, 1.3, 0.0), 1.0, seat), 1.0);
            vec4 high = modelViewMatrix * instanceMatrix * vec4(person(vec3(0.13, 1.5, 0.0), 1.0, seat), 1.0);
            vec2 along = normalize(high.xy - low.xy + vec2(0.0, 1e-4));
            vec4 middle = (low + high) * 0.5;
            middle.xy += (along * position.y * 0.42 + vec2(along.y, -along.x) * position.x * 0.24);
            // Near the camera a halo covers much of the picture: thinner there.
            vColor = stickColor(seat) * (0.22 + 0.22 * uPulse * uEnergy) * (seat.z > 0.0 ? 0.18 : 1.0);
            gl_Position = projectionMatrix * middle;
          }`,
        /* glsl */ `
          varying vec2 vUv; varying vec3 vColor;
          void main() {
            float glow = max(0.0, 1.0 - length(vUv) * 2.0);
            gl_FragColor = vec4(vColor * glow * glow, 1.0);
            ${FINISH}
          }`,
        glowing,
      ),
      seats,
      2,
      0,
      AIR_LAYER,
    );
  }

  // ---- The lamps ---------------------------------------------------------------------------------
  // The shafts themselves come from the air of the stage; the heads here point the same way.
  const { heads, beams } = lampPlan(quality.beams);
  const cans = heads.map((head) => {
    const from = new THREE.Vector3(...head.from);
    return { from, rest: new THREE.Vector3(...head.to).sub(from), color: new THREE.Color(head.color), ...head.sweep };
  });
  const lampShape = join(THREE, [
    { geometry: new THREE.CylinderGeometry(0.045, 0.06, 0.14, 10, 1, true).translate(0, -0.02, 0) },
    { geometry: new THREE.CircleGeometry(0.055, 12).rotateX(Math.PI / 2).translate(0, -0.088, 0), mark: 1 },
  ]);
  const lampPaint = shader(
    /* glsl */ `
      attribute float aMark; uniform float uPulse, uEnergy; varying vec3 vColor;
      void main() {
        vec3 lens = mix(instanceColor, vec3(1.0), 0.35) * ${quality.bloom ? '2.6' : '1.2'} * (0.4 + 0.6 * uEnergy) * (0.75 + 0.25 * uPulse);
        vColor = mix(vec3(0.03, 0.03, 0.04), lens, aMark);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    /* glsl */ `varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); ${FINISH} }`,
    { side: THREE.DoubleSide },
  );
  const lampMesh = keep(new THREE.InstancedMesh(keep(lampShape), lampPaint, cans.length));
  lampMesh.name = 'concert-lamps';
  lampMesh.frustumCulled = false;
  lampMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cans.forEach((can, index) => lampMesh.setColorAt(index, can.color));
  root.add(lampMesh);
  const down = new THREE.Vector3(0, -1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const ahead = new THREE.Vector3(0, 0, 1);
  const aim = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  // ---- Light for the floor and whatever else is lit ----------------------------------------------
  root.add(new THREE.HemisphereLight(0x7d86ff, 0x1a1420, 1));
  const spots: ReadonlyArray<{ color: string; from: Place; to: Place; power: number; angle: number }> = [
    { color: '#fff1e0', from: [0, 3.4, 1.6], to: [0, 0, 0], power: 22, angle: 0.3 },
    { color: HEAD_COLORS[0], from: [-2.2, 2.6, -2.6], to: [-1.3, 0, -1], power: 34, angle: 0.75 },
    { color: HEAD_COLORS[1], from: [2.2, 2.6, -2.6], to: [1.3, 0, -1], power: 34, angle: 0.75 },
  ];
  const lit = quality.lamps >= 3 ? spots : quality.lamps === 2 ? spots.slice(1) : spots.slice(0, quality.lamps);
  const colored: Array<{ light: Three.SpotLight; power: number }> = [];
  for (const spot of lit) {
    const light = keep(new THREE.SpotLight(spot.color, spot.power, 0, spot.angle, 0.9));
    light.position.set(...spot.from);
    light.target.position.set(...spot.to);
    root.add(light, light.target);
    if (spot !== spots[0]) colored.push({ light, power: spot.power });
  }

  const palettes = CONCERT_PALETTES.map((set) => set.map((color) => new THREE.Color(color)) as [Three.Color, Three.Color, Three.Color]);
  const tempo = createTempoWatch();
  let energy = 1;

  const update = ({ time, delta, beat, drift, calm }: SceneryFrame) => {
    const beatsPerSecond = tempo(beat, delta);
    const show = showAt({ seconds: time, beat, beatsPerSecond, calm });
    // The hall settles when the song stops and wakes up when it goes on.
    energy += ((beatsPerSecond > 0 ? 1 : 0.35) - energy) * (1 - Math.exp(-delta * 2.5));
    const shown = calm ? energy * 0.6 : energy;

    uniforms.uTime.value = calm ? time * 0.4 : time;
    uniforms.uSway.value = show.sway;
    uniforms.uScatter.value = show.scatter;
    uniforms.uHop.value = show.hop;
    uniforms.uPulse.value = show.pulse;
    uniforms.uScene.value = show.scene;
    uniforms.uEnergy.value = shown;
    const now = palettes[show.palette]!;
    const next = palettes[(show.palette + 1) % palettes.length]!;
    colorA.lerpColors(now[0], next[0], show.blend);
    colorB.lerpColors(now[1], next[1], show.blend);
    colorC.lerpColors(now[2], next[2], show.blend);
    for (const { light, power } of colored) light.intensity = power * (0.55 + 0.45 * show.pulse) * shown;

    cans.forEach((can, index) => {
      // The swing of a BeamSpec: to the left and right as the viewer sees it, at rest when calm.
      const swing = calm ? 0 : ((can.degrees * Math.PI) / 180) * Math.sin((drift / can.beats) * Math.PI * 2 + can.phase);
      aim.copy(can.rest).applyAxisAngle(ahead, swing).normalize();
      lampMesh.setMatrixAt(index, matrix.compose(can.from, turn.setFromUnitVectors(down, aim), one));
    });
    lampMesh.instanceMatrix.needsUpdate = true;
  };
  update({ time: 0, delta: 0, pulse: 0, beat: 0, drift: 0, dancer: { x: 0, z: 0 }, calm: false });

  return {
    object: root,
    background: 0x07060f,
    fog: { color: 0x07060f, near: 7, far: 30 },
    floor: { surface: 'stagefloor', color: 0x2a2c38, size: [DECK.halfWidth * 2, deckDepth], center: [0, deckMiddle], wet: 0.25, reflect: 0.55, repeat: [4, 4] },
    air: { beams, haze: { color: 0x3a2a66, density: 0.25 } },
    picture: {
      grade: { exposure: 1, contrast: 1.06, saturation: 1.05, shadows: [0.97, 0.96, 1.06], highlights: [1.02, 1, 0.99], vignette: 0.28, grain: 0.02 },
      bloom: { strength: 0.55, radius: 0.5, threshold: 1.5 },
    },
    update,
    dispose() {
      root.removeFromParent();
      root.clear();
      for (const thing of trash.splice(0)) thing.dispose();
    },
  };
}

/** The colours of the lamps stay, whatever the crowd and the screen do: the air draws their shafts once. */
const HEAD_COLORS = ['#ff4fa3', '#4f7bff'] as const;

interface Head extends BeamSpec {
  sweep: { degrees: number; beats: number; phase: number };
}

/** The lamps on the bridge, and those of them that throw a shaft of light: every second one when only a few can. */
export function lampPlan(limit: number): { heads: Head[]; beams: Head[] } {
  const sparse = limit < 5;
  const count = sparse ? Math.max(3, limit * 2 - 1) : limit;
  const heads = Array.from({ length: count }, (_, index): Head => {
    const side = (index / (count - 1)) * 2 - 1;
    const x = side * BRIDGE.halfWidth * (count < 8 ? 0.68 : 0.9);
    // They cross behind the dancer and end on the deck, never in the camera.
    return {
      from: [x, BRIDGE.y - 0.07, BRIDGE.z],
      to: [x * 0.45, 0, BRIDGE.z + 1.5],
      color: HEAD_COLORS[index % 2]!,
      angle: 6,
      strength: 0.85,
      // Neighbours follow one another: a wave along the bridge.
      sweep: { degrees: 14, beats: 16, phase: side * 1.6 },
    };
  });
  return { heads, beams: sparse ? heads.filter((_, index) => index % 2 === 0).slice(0, limit) : heads };
}

/** Concert hall. */
export const stage: StageModule = { id: 'concert', name: { ko: '콘서트장', en: 'Concert hall' }, build };
