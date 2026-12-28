import type { Air, AirContext, AirSpec } from '../types';

/** Beams of light, haze and rain. Empty for now (owner: beams and rain). */
export function createAir({ THREE }: AirContext, _spec: AirSpec): Air {
  return { object: new THREE.Group(), dispose: () => undefined };
}
