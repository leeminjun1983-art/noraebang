import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { seeded } from '../../index';
import { QUALITY, TIERS } from '../../quality';
import { layoutStreet } from './layout';
import { lightAt, paintStreet } from './paint';
import { SIGN_SHEET } from './sheet';
import { MARK_SIGNS, TALL_SIGNS, WIDE_SIGNS } from './signs';

const layoutOf = (crowd: number) => layoutStreet(crowd, seeded(7));
const paintOf = (crowd: number) => paintStreet(THREE, layoutOf(crowd), { signs: null, tube: 2, box: 1, rows: 24, brick: null, plaster: null });

/** The most draw calls and triangles of a whole stage, without the dancer (contract of the stages). */
const BUDGET = { light: [30, 40_000], medium: [60, 120_000], high: [120, 350_000] } as const;

describe('neon street [F-M13-08]', () => {
  it('is the same street every time, and a lighter one for a weaker device', () => {
    expect(layoutOf(1)).toEqual(layoutOf(1));
    expect(layoutOf(QUALITY.light.crowd).solids.length).toBeLessThan(layoutOf(QUALITY.high.crowd).solids.length / 2);
  });

  it('leaves room for the dancer, and nothing stands between the dancer and the camera', () => {
    for (const tier of TIERS) {
      const { solids, signs } = layoutOf(QUALITY[tier].crowd);
      const things = [...solids.map(({ at, size }) => ({ at, half: [size[0] / 2, size[2] / 2] as const })), ...signs.map(({ at, width }) => ({ at, half: [width / 2, 0] as const }))];
      for (const { at, half } of things) {
        const beside = Math.abs(at[0]) - half[0] >= 0.9;
        const behind = at[2] + half[1] <= -0.8;
        expect(beside || behind, JSON.stringify(at)).toBe(true);
      }
    }
  });

  it('shows the gate above the head of the dancer', () => {
    const gate = layoutOf(1).signs.reduce((a, b) => (a.width * a.height > b.width * b.height ? a : b));
    expect(gate.at[0]).toBe(0);
    // The line from the camera (0.73 high, 3.67 in front) over the top of the hair (1.0).
    const over = 0.73 + ((1 - 0.73) / 3.67) * (3.67 - gate.at[2]);
    expect(gate.at[1] - gate.height / 2).toBeGreaterThan(over);
  });

  it('keeps within the draw calls and triangles of each level', () => {
    for (const tier of TIERS) {
      const street = paintOf(QUALITY[tier].crowd);
      let calls = 0;
      let triangles = 0;
      street.group.traverse((node) => {
        if (node instanceof THREE.LineSegments) calls += 1;
        if (!(node instanceof THREE.Mesh)) return;
        calls += 1;
        triangles += ((node.geometry.index?.count ?? node.geometry.attributes.position!.count) / 3) * (node instanceof THREE.InstancedMesh ? node.count : 1);
      });
      // Half is left for the floor, the rain, the beams and the mirror picture.
      expect(calls).toBeLessThanOrEqual(BUDGET[tier][0] / 2);
      expect(triangles, tier).toBeLessThanOrEqual(BUDGET[tier][1] / 2);
      street.dispose();
    }
  });

  it('cleans up every geometry, material and texture it made', () => {
    const street = paintOf(1);
    const alive = new Set<unknown>();
    const watch = (thing: { addEventListener(type: 'dispose', done: () => void): void }) => {
      alive.add(thing);
      thing.addEventListener('dispose', () => alive.delete(thing));
    };
    street.group.traverse((node) => {
      if (!(node instanceof THREE.Mesh || node instanceof THREE.LineSegments)) return;
      watch(node.geometry);
      watch(node.material);
      for (const { value } of Object.values((node.material as THREE.ShaderMaterial).uniforms ?? {})) if (value instanceof THREE.Texture) watch(value);
    });
    expect(alive.size).toBeGreaterThan(10);
    street.dispose();
    expect(alive.size).toBe(0);
  });

  it('stands still for visitors who asked for less movement', () => {
    const street = paintOf(QUALITY.light.crowd);
    const signs = street.group.getObjectByName('neon-street-signs') as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    street.update(3, 1, false);
    expect([signs.material.uniforms.uPulse!.value, signs.material.uniforms.uCalm!.value]).toEqual([1, 1]);
    street.update(4, 1, true);
    expect([signs.material.uniforms.uPulse!.value, signs.material.uniforms.uCalm!.value]).toEqual([0, 0]);
    street.dispose();
  });

  it('takes every face from inside the sign sheet, and the faces do not overlap', () => {
    const cells = [...TALL_SIGNS, ...WIDE_SIGNS, ...MARK_SIGNS].map((cell) => cell.at);
    cells.forEach(([x, y, w, h], i) => {
      expect(x + w).toBeLessThanOrEqual(1);
      expect(y + h).toBeLessThanOrEqual(1);
      for (const [x2, y2, w2, h2] of cells.slice(i + 1)) expect(x + w <= x2 || x2 + w2 <= x || y + h <= y2 || y2 + h2 <= y).toBe(true);
    });
    const bytes = Buffer.from(SIGN_SHEET, 'base64');
    expect(bytes.subarray(8, 12).toString()).toBe('WEBP');
    expect(SIGN_SHEET.length).toBeLessThan(300 * 1024);
  });

  it('throws the light of a sign on what is near and looks at it', () => {
    const lights = [{ at: [0, 1, 0], rgb: [1, 0, 0], strength: 1 }] as const;
    const near: [number, number, number] = [0, 0, 0];
    const far: [number, number, number] = [0, 0, 0];
    const away: [number, number, number] = [0, 0, 0];
    lightAt(lights, [0, 0, 0], [0, 1, 0], near);
    lightAt(lights, [2, 0, 0], [0, 1, 0], far);
    lightAt(lights, [0, 0, 0], [0, -1, 0], away);
    expect(near[0]).toBeGreaterThan(far[0] * 3);
    expect(near.slice(1)).toEqual([0, 0]);
    expect(away[0]).toBe(0);
  });
});
