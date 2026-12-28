import { createGlows } from '../effects/glow';
import type { BeamSpec, GlowSpec, StageModule } from '../types';
import { STREET, layoutStreet } from './street/layout';
import { LOW_AIR, loadSignSheet, paintStreet } from './street/paint';

/**
 * A back street of Seoul on a rainy night: signs, shops, cables, umbrellas, and a neon gate far
 * behind the dancer. What stands where is in street/layout.ts, how it is drawn in street/paint.ts,
 * the faces of the signs in street/signs.ts.
 */
export const stage: StageModule = {
  id: 'street',
  name: { ko: '비 오는 네온 거리', en: 'Rainy neon street' },
  async build({ THREE, renderer, quality, materials, random }) {
    const layout = layoutStreet(quality.crowd, random);
    const width = Math.min(2048, renderer.capabilities.maxTextureSize, quality.textureSize >= 1024 ? 2048 : 1024);
    // Signs that cannot be decoded are plain lit boards: still a street.
    const signs = await loadSignSheet(THREE, width, Math.min(8, renderer.capabilities.getMaxAnisotropy())).catch(() => null);
    const street = paintStreet(THREE, layout, {
      signs,
      tube: quality.bloom ? 2.4 : 1.25,
      box: quality.bloom ? 0.95 : 0.85,
      rows: quality.crowd > 0.5 ? 192 : 96,
      brick: materials.get('brick').map,
      plaster: materials.get('concrete').map,
    });

    // For the floor, which is a material of the kit: the sky, and the nearest signs of both sides.
    const lamps = [new THREE.HemisphereLight(0x8f96e8, 0x20222c, 0.35)];
    const near = layout.signs.filter((sign) => sign.turn === 0 && sign.at[2] > -9).sort((a, b) => b.width * b.height - a.width * a.height);
    const points = near.slice(0, Math.min(quality.lamps, 4)).map((sign) => {
      const point = new THREE.PointLight(sign.cell.color, 1.6, 7, 1.6);
      point.position.set(sign.at[0] * 0.8, sign.at[1], sign.at[2] + 0.3);
      return point;
    });
    street.group.add(...lamps, ...points);

    const glows = quality.bloom
      ? null
      : createGlows(THREE, [
          ...layout.signs
            .filter((sign) => sign.turn === 0 && sign.cell.tube)
            .map((sign): GlowSpec => ({ at: [sign.at[0], sign.at[1], sign.at[2] + 0.06], size: [sign.width * 2.1 + 0.2, sign.height * 1.5 + 0.2], color: sign.cell.color, strength: sign.width > 1 ? 0.1 : 0.2 })),
          ...layout.lamps.map((lamp): GlowSpec => ({ at: lamp.at, size: [0.9, 0.7], color: lamp.color, strength: 0.5 })),
        ]);
    if (glows) street.group.add(glows.object);

    return {
      object: street.group,
      background: 0x120f28,
      fog: { color: LOW_AIR(THREE), near: 6, far: 78 },
      floor: { surface: 'asphalt', color: 0x1a1c24, size: [STREET.road * 2 + 0.2, 74], center: [0, -26], wet: 0.9, reflect: 0.65, repeat: [2, 42] },
      air: {
        beams: layout.lamps.slice(0, 8).map((lamp): BeamSpec => ({ from: lamp.at, to: [lamp.at[0], 0, lamp.at[2]], color: lamp.color, angle: 26, strength: 0.4 })),
        rain: { amount: 0.6, min: [-4, 0, -16], max: [4, 4.5, 2.4], color: 0xaebcff, wind: 0.25 },
        haze: { color: 0x5a4a8c, density: 0.3 },
      },
      picture: {
        // Blue shadows, warm lights; the middle stays as it is, for the face of the dancer.
        grade: { exposure: 1.04, contrast: 1.06, saturation: 1.06, shadows: [0.94, 0.97, 1.12], highlights: [1.04, 1, 0.97], vignette: 0.28, grain: 0.02 },
        bloom: { strength: 0.55, radius: 0.55, threshold: 1.5 },
      },
      view: { tiltDeg: 3 },
      update(frame) {
        street.update(frame.time, frame.pulse, frame.calm);
        glows?.update?.(frame);
      },
      dispose() {
        glows?.dispose();
        for (const light of [...lamps, ...points]) light.dispose();
        street.dispose();
      },
    };
  },
};
