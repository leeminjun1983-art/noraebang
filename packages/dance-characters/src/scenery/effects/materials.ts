import type * as Three from 'three';
import type { QualityProfile } from '../quality';
import type { MaterialKit, Surface, ThreeModule } from '../types';

/** How rough and how metallic a surface is without any texture. */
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

/** The surfaces of the stages. Flat colours for now (owner: textures). */
export function createMaterials(THREE: ThreeModule, _renderer: Three.WebGLRenderer, _quality: QualityProfile): MaterialKit {
  const made = new Map<string, Three.MeshStandardMaterial>();
  return {
    get(surface, options = {}) {
      const id = JSON.stringify([surface, options]);
      let found = made.get(id);
      if (!found) {
        const [color, roughness, metalness] = PLAIN[surface];
        const wet = options.wet ?? 0;
        found = new THREE.MeshStandardMaterial({
          color: options.color ?? color,
          roughness: (options.roughness ?? roughness) * (1 - 0.7 * wet),
          metalness: options.metalness ?? metalness,
        });
        made.set(id, found);
      }
      return found;
    },
    dispose() {
      for (const material of made.values()) material.dispose();
      made.clear();
    },
  };
}
