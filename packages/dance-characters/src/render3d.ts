import type { Mat3, Vec3 } from '@gk/dance-coach';
import type * as Three from 'three';
import type { Part } from './figure';
import { VIEW } from './render2d';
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

interface Shape {
  /** What the shape was built for: a change means the figure is another one. */
  key: string;
  meshes: Three.Mesh[];
}

export interface ThreeRendererOptions {
  /** The drawing surface was taken away by the browser (memory pressure, driver reset). */
  onContextLost?: () => void;
}

export async function createThreeRenderer(canvas: HTMLCanvasElement, options: ThreeRendererOptions = {}): Promise<CharacterRenderer> {
  const THREE = await import('three');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9ab8, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(1.4, 3, 2.6);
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

  const frame = (width: number, height: number) => {
    const aspect = width / Math.max(1, height);
    camera.aspect = aspect;
    // Far enough to show the same slice of the world as the 2D view, in wide and in tall canvases.
    const fit = VIEW.height / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const distance = (fit / Math.min(1, aspect)) * 1.02;
    const middle = VIEW.height / 2 - VIEW.floor;
    camera.position.set(0, middle + distance * Math.sin((VIEW.tiltDeg * Math.PI) / 180), distance);
    camera.lookAt(0, middle, 0);
    camera.updateProjectionMatrix();
  };
  frame(canvas.clientWidth || 300, canvas.clientHeight || 300);

  return {
    kind: '3d',
    render(parts: readonly Part[], view: RenderOptions) {
      const next = parts.map(keyOf).join('|');
      if (next !== signature) {
        rebuild(parts);
        signature = next;
      }
      update(parts);
      shadow.visible = view.shadow !== null;
      if (view.shadow) {
        shadow.position.x = view.shadow.x;
        shadow.position.z = view.shadow.z;
        shadow.scale.setScalar(view.shadow.radius);
      }
      renderer.render(scene, camera);
    },
    resize(width, height, pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      frame(width, height);
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onLost);
      figure.clear();
      sphere.dispose();
      tube.dispose();
      cube.dispose();
      for (const geometry of cones.values()) geometry.dispose();
      for (const paint of materials.values()) paint.dispose();
      shadow.geometry.dispose();
      (shadow.material as Three.Material).dispose();
      renderer.dispose();
    },
  };
}
