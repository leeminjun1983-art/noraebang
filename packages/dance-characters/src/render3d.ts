import type { Mat3, Vec3 } from '@gk/dance-coach';
import type * as Three from 'three';
import type { Part } from './figure';
import { VIEW, viewHeight } from './render2d';
import { CHARACTER_LOOK, hasCharacterModel, loadCharacterModel, type LoadedModel } from './model3d';
import type { CharacterRenderer, RenderOptions } from './renderer';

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
}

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
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b4d0, CHARACTER_LOOK.ambient * brightness));
  const key = new THREE.DirectionalLight(0xffffff, CHARACTER_LOOK.key * brightness);
  key.position.set(...CHARACTER_LOOK.keyDirection);
  scene.add(key);

  const sphere = new THREE.SphereGeometry(1, 24, 16);
  const tube = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true);
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const cones = new Map<string, Three.CylinderGeometry>();
  const materials = new Map<string, Three.MeshLambertMaterial>();
  const material = (color: string) => {
    let found = materials.get(color);
    if (!found) {
      found = new THREE.MeshLambertMaterial({ color: new THREE.Color(color) });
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
  let last: { parts: readonly Part[]; view: RenderOptions } | null = null;
  let draw: ((parts: readonly Part[], view: RenderOptions) => void) | null = null;
  const requestModel = (id: string) => {
    let url: string | null = null;
    try {
      url = hasCharacterModel(id) ? (options.modelUrl?.(id) ?? null) : null;
    } catch {
      url = null;
    }
    if (!url) {
      models.set(id, null);
      return;
    }
    pending.add(id);
    loadCharacterModel(THREE, url, id, loads.signal).then(
      (model) => {
        pending.delete(id);
        if (disposed) {
          model.dispose();
          return;
        }
        models.set(id, model);
        // Show it now, even while the dance stands still.
        if (last?.view.figure?.characterId === id) {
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
        pending.delete(id);
        models.set(id, null);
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
  const frame = (height: number) => {
    slice = height;
    camera.aspect = aspect;
    // As near as the height and the width of the slice allow, in wide and in tall canvases.
    const half = Math.max(height, VIEW.width / aspect) / 2;
    const distance = half / Math.tan((camera.fov * Math.PI) / 360);
    // The floor stays near the bottom of the slice; in a tall canvas the slice is centred.
    const middle = height / 2 - VIEW.floor;
    camera.position.set(0, middle + distance * Math.sin((VIEW.tiltDeg * Math.PI) / 180), distance);
    camera.lookAt(0, middle, 0);
    camera.updateProjectionMatrix();
  };
  aspect = (canvas.clientWidth || 300) / (canvas.clientHeight || 300);
  frame(VIEW.height);

  draw = (parts: readonly Part[], view: RenderOptions) => {
    last = { parts, view };
    const height = viewHeight(view.figure?.rig);
    if (height !== slice) frame(height);
    shadow.visible = view.shadow !== null;
    if (view.shadow) {
      shadow.position.x = view.shadow.x;
      shadow.position.z = view.shadow.z;
      shadow.scale.setScalar(view.shadow.radius);
    }
    const model = modelFor(view);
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
        renderer.render(scene, camera);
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
      renderer.render(scene, camera);
    }
  };

  const isSlow = createSlowWatch();
  let fine = true;
  let screenRatio = 1;

  return {
    kind: '3d',
    render(parts: readonly Part[], view: RenderOptions) {
      if (fine && isSlow(performance.now() / 1000)) {
        fine = false;
        renderer.setPixelRatio(screenRatio);
      }
      draw!(parts, view);
    },
    resize(width, height, pixelRatio) {
      screenRatio = pixelRatio;
      renderer.setPixelRatio(fine ? finePixels(width, height, pixelRatio) : pixelRatio);
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      aspect = Math.max(1, width) / Math.max(1, height);
      frame(slice);
    },
    dispose() {
      disposed = true;
      loads.abort();
      canvas.removeEventListener('webglcontextlost', onLost);
      modelSpot.clear();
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
