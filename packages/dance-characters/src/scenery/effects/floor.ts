import type { Floor, FloorContext, FloorSpec } from '../types';

/** The floor of a stage. Plain for now: the mirror picture is made here (owner: floor reflections). */
export function createFloor({ THREE, materials }: FloorContext, spec: FloorSpec): Floor {
  const geometry = new THREE.PlaneGeometry(spec.size[0], spec.size[1]);
  const mesh = new THREE.Mesh(geometry, materials.get(spec.surface, { color: spec.color, wet: spec.wet, repeat: spec.repeat }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(spec.center?.[0] ?? 0, 0, spec.center?.[1] ?? 0);
  return { object: mesh, dispose: () => geometry.dispose() };
}
