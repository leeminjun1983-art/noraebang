import type { Mat3, Vec3 } from '@gk/dance-coach';
import type * as Three from 'three';
import type { Part } from './figure';
import { VIEW, viewHeight } from './render2d';
import { shadowUnder } from './shadow';
import { CHARACTER_LOOK, hasCharacterModel, loadCharacterModel, type LoadedModel } from './model3d';
import type { CharacterRenderer, Companion, RenderOptions } from './renderer';
import { QUALITY, cameraDistance, createGovernor, createScenery, readHints, startTier, type EffectName, type Mood, type Scenery, type SceneryFrame, type StageId, type Tier } from './scenery';

/**
 * M13 — the 3D view (work order §20 "3D 캐릭터: Three.js"). Each shape of the figure is one or a
 * few meshes; a new pose only moves them. The 3D library is loaded when this view is first
 * needed, so that pages without a dancing character never download it.
 */

/** Can this browser draw 3D at all? Checked on a throw-away canvas before the library is loaded. */
export function supportsWebGl(doc: Document = document): boolean {
  try {
    const probe = doc.createElement('canvas');
    return Boolean(probe.getContext('webgl2') ?? probe.getContext('webgl'));
  } catch {
    return false;
  }
}

/** A long lens (D-161): the camera stands about 4.5 body heights away, so near and far parts of the body keep their proportions. */
const LENS_DEG = 16;
const viewDistance = VIEW.height / 2 / Math.tan((LENS_DEG * Math.PI) / 360);

interface Shape {
  /** What the shape was built for: a change means the figure is another one. */
  key: string;
  meshes: Three.Mesh[];
}

export interface ThreeRendererOptions {
  /** The drawing surface was taken away by the browser (memory pressure, driver reset). */
  onContextLost?: () => void;
  /**
   * Where the rigged model of a character is (null: none). Characters with a model are drawn
   * with it once it has loaded; until then, and if it fails to load, with the simple shapes.
   */
  modelUrl?: (characterId: string) => string | null;
  /** D-247: how much is left out from the start (0: nothing), when this device was found slow before, and word of every change. */
  lightness?: Lightness;
  onLightness?: (lightness: Lightness) => void;
  /** A stage round the dancer. Without it the canvas stays see-through, as the page paints it. */
  scenery?: SceneryChoice;
}

/**
 * D-247 — what a slow device leaves out, one after the other, before it gives up on 3D:
 * 1 drawing finer than the screen, 2 the dancers beside the first one, 3 the ink lines, the faces
 * and some of the pixels.
 */
export type Lightness = 0 | 1 | 2 | 3;
/** Slower than this (ms), the steps in between are left out. */
const MUCH_TOO_SLOW = 140;
/** A stage that runs at least this fast (ms) stays: its own levels (scenery/quality.ts) come first. */
const STAGE_KEPT = 70;
/** The most real pixels to one of the page, and the share of them, by lightness. */
const MOST_PIXELS = [2, 1.25, 1, 1] as const;
const BARE_PIXELS = 0.75;

export interface SceneryChoice {
  stage: StageId;
  /** The level to start at (default: guessed from the device), and whether it stays there whatever the speed. */
  tier?: Tier;
  fixed?: boolean;
  /** Effects to leave out. */
  without?: readonly EffectName[];
  /** Colours by the mood of the song (default: the stage as it is). */
  mood?: Mood;
  /** Fewer movements and no flashing. */
  calm?: boolean;
  /** Beats of the song now, or null when its tempo is not known: the lights then sway instead of hitting a wrong beat. */
  beat?: () => number | null;
  /** Seconds, for pictures of a chosen moment (default: the clock of the device). */
  now?: () => number;
  /** The level on screen changed; 'none': no stage is shown. */
  onTier?: (tier: Tier | 'none') => void;
}

/** Beats a minute the lights move at when nobody tells the beat. */
const STAGE_BPM = 120;

/** How much the simple shapes shine by themselves on a stage, whose lamps are dim. */
const STAND_IN_GLOW = 0.6;

/** Pixels a small stage may be drawn with to keep thin lines whole on a screen of ordinary sharpness. */
const FINE_PIXELS = 900_000;

/** The pixel ratio to draw with: a small stage is drawn up to twice as fine as the screen, a big one (a TV) as it is. */
export function finePixels(width: number, height: number, pixelRatio: number): number {
  return Math.max(pixelRatio, Math.min(2, Math.sqrt(FINE_PIXELS / Math.max(1, width * height))));
}

/** This many slow frames in a row (seconds apart, between the two bounds) mean the device cannot keep up. */
const SLOW_FRAMES = 6;
const SLOW = 0.05;
const PAUSED = 2;

/** Tells once, from the times of the frames, that a device is too slow for drawing finer than its screen. */
export function createSlowWatch(): (now: number) => boolean {
  let last = Number.NaN;
  let slow = 0;
  return (now) => {
    const gap = now - last;
    last = now;
    // A long gap is a pause or a hidden page, not a slow device.
    if (gap > PAUSED) return false;
    slow = gap > SLOW ? slow + 1 : 0;
    return slow === SLOW_FRAMES;
  };
}

export async function createThreeRenderer(canvas: HTMLCanvasElement, options: ThreeRendererOptions = {}): Promise<CharacterRenderer> {
  const THREE = await import('three');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(LENS_DEG, 1, 0.1, 30);
  // Light that a white surface facing the lamp gives back in full.
  const brightness = (Math.PI * 1.08) / (CHARACTER_LOOK.ambient + CHARACTER_LOOK.key);
  const sky = new THREE.HemisphereLight(0xffffff, 0xb8b4d0, CHARACTER_LOOK.ambient * brightness);
  scene.add(sky);
  const key = new THREE.DirectionalLight(0xffffff, CHARACTER_LOOK.key * brightness);
  key.position.set(...CHARACTER_LOOK.keyDirection);
  scene.add(key);

  let scenery: Scenery | null = null;
  const choice = options.scenery;
  const seconds = choice?.now ?? (() => performance.now() / 1000);

  const sphere = new THREE.SphereGeometry(1, 24, 16);
  const tube = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true);
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const cones = new Map<string, Three.CylinderGeometry>();
  const materials = new Map<string, Three.MeshLambertMaterial>();
  const material = (color: string) => {
    let found = materials.get(color);
    if (!found) {
      found = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), fog: false });
      if (scenery) found.emissive.set(color).multiplyScalar(STAND_IN_GLOW);
      materials.set(color, found);
    }
    return found;
  };
  const cone = (ratio: number) => {
    const id = ratio.toFixed(3);
    let found = cones.get(id);
    if (!found) {
      found = ratio <= 1 ? new THREE.CylinderGeometry(ratio, 1, 1, 24) : new THREE.CylinderGeometry(1, 1 / ratio, 1, 24);
      cones.set(id, found);
    }
    return found;
  };

  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 28), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  shadow.visible = false;
  shadow.renderOrder = 1;
  scene.add(shadow);

  const figure = new THREE.Group();
  scene.add(figure);
  const modelSpot = new THREE.Group();
  scene.add(modelSpot);
  /** Loaded models by character (null: none or failed, not tried again); loading ones are pending. */
  const models = new Map<string, LoadedModel | null>();
  const pending = new Set<string>();
  const loads = new AbortController();
  let disposed = false;
  let lightness: Lightness = options.lightness ?? 0;
  let last: { parts: readonly Part[]; view: RenderOptions } | null = null;
  let draw: ((parts: readonly Part[], view: RenderOptions) => void) | null = null;
  /** `slot` tells two dancers of the same character apart: a model stands in one place only. */
  const requestModel = (id: string, slot: string = id) => {
    let url: string | null = null;
    try {
      url = hasCharacterModel(id) ? (options.modelUrl?.(id) ?? null) : null;
    } catch {
      url = null;
    }
    if (!url) {
      models.set(slot, null);
      return;
    }
    pending.add(slot);
    loadCharacterModel(THREE, url, id, loads.signal).then(
      (model) => {
        pending.delete(slot);
        if (disposed) {
          model.dispose();
          return;
        }
        // The fog of a stage is for what stands behind the dancer.
        model.root.traverse((node) => {
          const paint = (node as Three.Mesh).material as Three.MeshLambertMaterial | undefined;
          if (paint) paint.fog = false;
        });
        if (lightness === 3) model.simplify();
        models.set(slot, model);
        // Show it now, even while the dance stands still.
        if (last?.view.figure?.characterId === id || last?.view.companions?.some((one) => one.characterId === id)) {
          try {
            draw?.(last.parts, last.view);
          } catch {
            // Not even the simple shapes could be drawn: the 3D view itself is broken. A paused
            // dance would not draw again, so hand over to the 2D view now.
            options.onContextLost?.();
          }
        }
      },
      () => {
        pending.delete(slot);
        models.set(slot, null);
      },
    );
  };
  /** The model to draw for this picture, or null for the simple shapes. */
  const modelFor = (view: RenderOptions): LoadedModel | null => {
    const id = view.figure?.characterId;
    if (!id) return null;
    if (!models.has(id) && !pending.has(id)) requestModel(id);
    return models.get(id) ?? null;
  };
  /** The dancers beside the first one, each with a shadow. They come when their models have loaded. */
  const troupe = new THREE.Group();
  scene.add(troupe);
  const shadows: Three.Mesh[] = [];
  const showCompanions = (companions: readonly Companion[]) => {
    const taken = new Map<string, number>();
    const present: Three.Object3D[] = [];
    companions.forEach((one, index) => {
      const nth = (taken.get(one.characterId) ?? (last?.view.figure?.characterId === one.characterId ? 1 : 0)) + 1;
      taken.set(one.characterId, nth);
      const slot = nth === 1 ? one.characterId : `${one.characterId}#${nth}`;
      // The first dancer comes first: several models read at once would only hold up each other.
      if (!models.has(slot) && !pending.has(slot) && pending.size === 0) requestModel(one.characterId, slot);
      const model = models.get(slot);
      if (!model) return;
      try {
        model.pose(one);
      } catch {
        models.set(slot, null);
        model.dispose();
        return;
      }
      model.root.position.set(one.x, 0, one.z);
      const spot = (shadows[index] ??= shadow.clone());
      const under = shadowUnder(one.rig);
      spot.visible = true;
      spot.position.set(one.x + under.x, shadow.position.y, one.z + under.z);
      spot.scale.setScalar(under.radius);
      present.push(model.root, spot);
    });
    if (present.length !== troupe.children.length || present.some((object, index) => troupe.children[index] !== object)) {
      troupe.clear();
      if (present.length) troupe.add(...present);
    }
  };
  let shapes: Shape[] = [];
  let signature = '';

  const keyOf = (part: Part): string => (part.kind === 'disc' ? `disc:${part.color}:${(part.radiusTop / part.radiusBottom).toFixed(3)}` : `${part.kind}:${part.color}`);

  const rebuild = (parts: readonly Part[]) => {
    figure.clear();
    shapes = parts.map((part) => {
      const paint = material(part.color);
      let meshes: Three.Mesh[];
      if (part.kind === 'capsule') meshes = [new THREE.Mesh(tube, paint), new THREE.Mesh(sphere, paint), new THREE.Mesh(sphere, paint)];
      else if (part.kind === 'ball') meshes = [new THREE.Mesh(sphere, paint)];
      else if (part.kind === 'box') meshes = [new THREE.Mesh(cube, paint)];
      else meshes = [new THREE.Mesh(cone(part.radiusTop / part.radiusBottom), paint)];
      for (const mesh of meshes) figure.add(mesh);
      return { key: keyOf(part), meshes };
    });
  };

  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const setFrame = (mesh: Three.Mesh, frame: Mat3) => {
    // The columns of the frame are where the x, y and z axes of the shape point.
    basis.set(frame[0], frame[1], frame[2], 0, frame[3], frame[4], frame[5], 0, frame[6], frame[7], frame[8], 0, 0, 0, 0, 1);
    mesh.quaternion.setFromRotationMatrix(basis);
  };
  const place = (mesh: Three.Mesh, at: Vec3) => mesh.position.set(at[0], at[1], at[2]);

  const update = (parts: readonly Part[]) => {
    parts.forEach((part, index) => {
      const { meshes } = shapes[index]!;
      if (part.kind === 'capsule') {
        const [body, endA, endB] = meshes as [Three.Mesh, Three.Mesh, Three.Mesh];
        direction.set(part.b[0] - part.a[0], part.b[1] - part.a[1], part.b[2] - part.a[2]);
        const span = direction.length();
        body.position.set((part.a[0] + part.b[0]) / 2, (part.a[1] + part.b[1]) / 2, (part.a[2] + part.b[2]) / 2);
        if (span > 1e-6) body.quaternion.setFromUnitVectors(up, direction.divideScalar(span));
        body.scale.set(part.radius, Math.max(span, 1e-4), part.radius);
        place(endA, part.a);
        endA.scale.setScalar(part.radius);
        place(endB, part.b);
        endB.scale.setScalar(part.radius);
      } else if (part.kind === 'ball') {
        place(meshes[0]!, part.at);
        meshes[0]!.scale.setScalar(part.radius);
      } else if (part.kind === 'box') {
        place(meshes[0]!, part.at);
        setFrame(meshes[0]!, part.frame);
        meshes[0]!.scale.set(part.size[0], part.size[1], part.size[2]);
      } else {
        const widest = Math.max(part.radiusTop, part.radiusBottom);
        place(meshes[0]!, part.at);
        setFrame(meshes[0]!, part.frame);
        meshes[0]!.scale.set(widest, part.height, widest);
      }
    });
  };

  const onLost = (event: Event) => {
    event.preventDefault();
    options.onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', onLost);

  let aspect = 1;
  let slice = 0;
  /** How far to the side the outermost dancer stands, as it looks at the distance of the first one. */
  let reach = 0;
  const frame = (height: number) => {
    slice = height;
    const view = scenery?.view;
    const floor = view?.floor ?? VIEW.floor;
    // A jump needs more height; a stage shows more round the dancer than the plain view.
    const shown = view ? Math.max(view.height, height - VIEW.floor + view.floor) : height;
    camera.fov = view?.lensDeg ?? LENS_DEG;
    camera.aspect = aspect;
    // As near as the height and the width of the slice allow, in wide and in tall canvases.
    const half = Math.max(shown, Math.max(VIEW.width, reach ? reach * 2 + 0.95 : 0) / aspect) / 2;
    const distance = half / Math.tan((camera.fov * Math.PI) / 360);
    // The floor stays near the bottom of the slice; in a tall canvas the slice is centred.
    const middle = shown / 2 - floor;
    camera.position.set(0, middle + distance * Math.sin(((view?.tiltDeg ?? VIEW.tiltDeg) * Math.PI) / 180), distance);
    camera.lookAt(0, middle, 0);
    camera.far = view ? 120 : 30;
    camera.updateProjectionMatrix();
    // The fog is described for a camera at the usual distance; in a tall canvas it stands further away.
    if (view && scene.fog && fogRange) {
      const further = distance - cameraDistance(view);
      (scene.fog as Three.Fog).near = fogRange[0] + further;
      (scene.fog as Three.Fog).far = fogRange[1] + further;
    }
  };
  let fogRange: readonly [number, number] | null = null;
  aspect = (canvas.clientWidth || 300) / (canvas.clientHeight || 300);
  frame(VIEW.height);

  let size = { width: canvas.clientWidth || 300, height: canvas.clientHeight || 300, pixelRatio: 1 };
  let fine = true;
  const fit = () => {
    const { width, height, pixelRatio } = size;
    let ratio = fine ? finePixels(width, height, pixelRatio) : pixelRatio;
    if (lightness > 0) ratio = Math.min(ratio, MOST_PIXELS[lightness]);
    if (lightness === 3) ratio *= BARE_PIXELS;
    if (scenery) ratio = Math.min(ratio, Math.sqrt(QUALITY[scenery.tier].maxPixels / (width * height)));
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    aspect = width / height;
    frame(slice);
    scenery?.resize(width, height, ratio);
  };

  /** The stage: built beside the picture on screen and put in its place when it is ready. */
  const governor = choice ? createGovernor(choice.tier ?? startTier(readHints(renderer.getContext()))) : null;
  let building = 0;
  let started = Number.NaN;
  let drawnAt = 0;
  let lastBeat = Number.NaN;
  let drift = 0;
  const moment = (view: RenderOptions): SceneryFrame => {
    const now = seconds();
    if (Number.isNaN(started)) started = now;
    const time = now - started;
    const delta = Math.min(0.1, Math.max(0, time - drawnAt));
    drawnAt = time;
    // A beat that stands still tells the stage that there is none (a paused or an unknown song).
    const told = choice?.beat?.();
    const beat = told === undefined ? (time * STAGE_BPM) / 60 : (told ?? 0);
    const still = beat === lastBeat;
    const passed = beat - lastBeat;
    drift += passed > 0 && passed < 1 ? passed : delta;
    lastBeat = beat;
    return { time, delta, beat, drift, pulse: choice?.calm || still ? 0 : (1 - (beat - Math.floor(beat))) ** 2, dancer: { x: (view.shadow?.x ?? 0) + modelSpot.position.x, z: (view.shadow?.z ?? 0) + modelSpot.position.z }, calm: choice?.calm ?? false };
  };
  const leaveStage = () => {
    scenery?.dispose();
    scenery = null;
    fogRange = null;
    sky.visible = key.visible = true;
    for (const paint of materials.values()) paint.emissive.set(0x000000);
  };
  const setStage = async (tier: Tier | 'none') => {
    if (!choice) return;
    const turn = ++building;
    // Take the slow one away first: two stages at once would be slower still.
    leaveStage();
    if (tier !== 'none') {
      try {
        const made = await createScenery({ THREE, renderer, scene, camera, stage: choice.stage, tier, without: choice.without, mood: choice.mood });
        if (disposed || turn !== building) {
          made.dispose();
          return;
        }
        scenery = made;
        const fog = scene.fog as Three.Fog | null;
        fogRange = fog ? [fog.near, fog.far] : null;
        // The stage has its own lamps; the dancer brings its own shading.
        sky.visible = key.visible = false;
        for (const [color, paint] of materials) paint.emissive.set(color).multiplyScalar(STAND_IN_GLOW);
        governor?.settle();
      } catch (error) {
        // The dancer goes on without a stage.
        console.warn('stage not shown', error);
        leaveStage();
      }
    }
    fit();
    choice.onTier?.(scenery ? tier : 'none');
    if (last) draw?.(last.parts, last.view);
  };
  const show = (view: RenderOptions) => {
    if (!scenery) {
      renderer.render(scene, camera);
      return;
    }
    try {
      const now = moment(view);
      scenery.update(now);
      scenery.render(now);
    } catch (error) {
      // The stage broke, not the dancer: go on without it.
      console.warn('stage taken away', error);
      building += 1;
      leaveStage();
      renderer.setRenderTarget(null);
      fit();
      choice?.onTier?.('none');
      renderer.render(scene, camera);
    }
  };

  draw = (parts: readonly Part[], view: RenderOptions) => {
    last = { parts, view };
    const alone = lightness >= 2;
    const place = alone ? undefined : view.place;
    const companions = alone ? [] : (view.companions ?? []);
    const height = Math.max(viewHeight(view.figure?.rig), ...companions.map((one) => viewHeight(one.rig)));
    const far = scenery ? cameraDistance(scenery.view) : viewDistance;
    const outermost = Math.max(Math.abs(place?.x ?? 0), ...companions.map((one) => (Math.abs(one.x) * far) / (far - one.z)));
    if (height !== slice || outermost !== reach) {
      reach = outermost;
      frame(height);
    }
    modelSpot.position.set(place?.x ?? 0, 0, place?.z ?? 0);
    figure.position.copy(modelSpot.position);
    const model = modelFor(view);
    showCompanions(companions);
    shadow.visible = view.shadow !== null;
    if (view.shadow) {
      shadow.position.x = view.shadow.x + modelSpot.position.x;
      shadow.position.z = view.shadow.z + modelSpot.position.z;
      shadow.scale.setScalar(view.shadow.radius);
    }
    let drawn = false;
    if (model && view.figure) {
      try {
        if (modelSpot.children[0] !== model.root) {
          modelSpot.clear();
          modelSpot.add(model.root);
        }
        model.pose(view.figure);
        modelSpot.visible = true;
        figure.visible = false;
        show(view);
        drawn = true;
      } catch {
        // This model cannot be drawn: forget it and draw the simple shapes. Only a failure of the
        // 3D view itself (below) makes the stage change to 2D.
        models.set(view.figure.characterId, null);
        modelSpot.clear();
        try {
          model.dispose();
        } catch {
          // gone anyway
        }
      }
    }
    if (!drawn) {
      modelSpot.visible = false;
      figure.visible = true;
      const next = parts.map(keyOf).join('|');
      if (next !== signature) {
        rebuild(parts);
        signature = next;
      }
      update(parts);
      show(view);
    }
  };

  const isSlow = createSlowWatch();
  // Not waited for: the dancer is there first.
  if (governor) void setStage(governor.tier());

  const gpu = readHints(renderer.getContext()).gpu;

  return {
    kind: '3d',
    busy: () => pending.size > 0,
    lighten(milliseconds) {
      if (scenery) {
        if (milliseconds <= STAGE_KEPT) return false;
        void setStage('none');
        return true;
      }
      if (lightness === 3) return false;
      const beside = (last?.view.companions?.length ?? 0) > 0;
      // Each step must leave something out: not the fine drawing that is off already, nor others who are not there.
      const finer = renderer.getPixelRatio() > MOST_PIXELS[1];
      lightness = milliseconds > MUCH_TOO_SLOW ? 3 : lightness === 0 && finer ? 1 : lightness < 2 && beside ? 2 : 3;
      if (lightness === 3) for (const model of models.values()) model?.simplify();
      fit();
      options.onLightness?.(lightness);
      return true;
    },
    describe() {
      const { width, height } = size;
      return `lightness ${lightness}, ${Math.round(width)}x${Math.round(height)}@${renderer.getPixelRatio().toFixed(2)}, ${1 + troupe.children.length / 2} dancers, ${renderer.info.render.triangles} triangles, ${scenery ? scenery.tier : 'no'} stage, ${gpu || 'unknown chip'}`;
    },
    render(parts: readonly Part[], view: RenderOptions) {
      const now = performance.now() / 1000;
      if (fine && isSlow(now)) {
        fine = false;
        fit();
      }
      if (scenery && !choice?.fixed) {
        const next = governor?.frame(now);
        if (next) void setStage(next);
      }
      draw!(parts, view);
    },
    resize(width, height, pixelRatio) {
      size = { width: Math.max(1, width), height: Math.max(1, height), pixelRatio };
      fit();
    },
    dispose() {
      disposed = true;
      leaveStage();
      loads.abort();
      canvas.removeEventListener('webglcontextlost', onLost);
      modelSpot.clear();
      troupe.clear();
      for (const model of models.values()) model?.dispose();
      models.clear();
      figure.clear();
      sphere.dispose();
      tube.dispose();
      cube.dispose();
      for (const geometry of cones.values()) geometry.dispose();
      for (const paint of materials.values()) paint.dispose();
      shadow.geometry.dispose();
      (shadow.material as Three.Material).dispose();
      renderer.dispose();
      // A page keeps only a few WebGL contexts: give this one back now, not when the garbage
      // collector gets to the canvas (the stage is made anew when the crew or the coach changes).
      try {
        renderer.forceContextLoss();
      } catch {
        // Already lost.
      }
    },
  };
}
