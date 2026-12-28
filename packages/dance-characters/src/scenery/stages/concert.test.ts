import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMaterials } from '../effects/materials';
import { seeded } from '../index';
import { QUALITY, TIERS, type Tier } from '../quality';
import type { SceneryFrame, StageBuild } from '../types';
import { lampPlan, stage } from './concert';
import { MOST_PULSES_PER_SECOND, createTempoWatch, crowdSeats, frontSeats, showAt } from './concert/show';

const renderer = { capabilities: { getMaxAnisotropy: () => 1, maxTextureSize: 4096 }, getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer;
const build = (tier: Tier) => {
  const quality = { ...QUALITY[tier], textureSize: 0 };
  return stage.build({ THREE, renderer, quality, materials: createMaterials(THREE, renderer, quality), random: seeded(7) }) as StageBuild;
};
const at = (time: number, over: Partial<SceneryFrame> = {}): SceneryFrame => ({ time, delta: 1 / 60, beat: time * 2, drift: time * 2, pulse: 0, dancer: { x: 0, z: 0 }, calm: false, ...over });
const meshes = (made: StageBuild) => {
  const found: THREE.Mesh[] = [];
  made.object.traverse((node) => (node as THREE.Mesh).isMesh && found.push(node as THREE.Mesh));
  return found;
};
const triangles = (mesh: THREE.Mesh) => ((mesh.geometry.index ?? mesh.geometry.getAttribute('position')).count / 3) * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);

describe('concert hall [F-M13-08]', () => {
  it('stays well inside what each level may draw, and uses no more lamps and shafts than allowed', () => {
    const budget = { light: [30, 40_000], medium: [60, 120_000], high: [120, 350_000] } as const;
    for (const tier of TIERS) {
      const made = build(tier);
      const all = meshes(made);
      const sum = all.reduce((total, mesh) => total + triangles(mesh), 0);
      expect(all.length, tier).toBeLessThanOrEqual(budget[tier][0] / 2);
      // The rest is for the floor, the shafts and the mirror picture.
      expect(sum, tier).toBeLessThanOrEqual(budget[tier][1] * 0.8);
      let lamps = 0;
      made.object.traverse((node) => (node as THREE.SpotLight).isSpotLight && (lamps += 1));
      expect(lamps).toBeLessThanOrEqual(QUALITY[tier].lamps);
      expect(made.air.beams!.length).toBeLessThanOrEqual(QUALITY[tier].beams);
      made.dispose();
    }
  });

  it('gives everything back at the end', () => {
    const made = build('light');
    let open = 0;
    for (const mesh of meshes(made)) {
      for (const thing of [mesh.geometry, mesh.material as THREE.Material]) {
        open += 1;
        const done = () => {
          open -= 1;
          thing.removeEventListener('dispose', done);
        };
        thing.addEventListener('dispose', done);
      }
    }
    expect(open).toBeGreaterThan(10);
    made.dispose();
    expect(open).toBeLessThanOrEqual(0);
    expect(made.object.children).toHaveLength(0);
  });

  it('moves without a broken number, also when the song jumps, stops or the visitor wants it calm', () => {
    const made = build('light');
    const lamps = made.object.getObjectByName('concert-lamps') as THREE.InstancedMesh;
    for (const frame of [at(0, { delta: 0 }), at(1), at(1, { delta: 0.1 }), at(200), at(3, { beat: -4 }), at(5, { calm: true })]) {
      made.update!(frame);
      expect([...lamps.instanceMatrix.array].every(Number.isFinite)).toBe(true);
    }
    made.dispose();
  });

  it('keeps the place of the dancer free and stands the same way every time', () => {
    for (const seat of [...crowdSeats(850, seeded(7)), ...frontSeats(12, seeded(7))]) expect(Math.abs(seat.z) > 1.2 || Math.abs(seat.x) > 0.9).toBe(true);
    // Nobody between the camera and the dancer.
    for (const seat of frontSeats(12, seeded(3))) expect(Math.abs(seat.x)).toBeGreaterThan(0.38);
    expect(crowdSeats(300, seeded(7))).toEqual(crowdSeats(300, seeded(7)));
    for (const count of [200, 700, 850]) expect(Math.abs(crowdSeats(count, seeded(7)).length - count)).toBeLessThanOrEqual(count * 0.05);
  });

  it('answers the beat, never more than three flashes a second, and not at all when calm', () => {
    const show = (beat: number, beatsPerSecond = 2, calm = false) => showAt({ seconds: beat / 2, beat, beatsPerSecond, calm });
    expect(show(8).pulse).toBeCloseTo(1);
    expect(show(8.9).pulse).toBeLessThan(0.05);
    // 240 beats a minute: every second beat.
    expect(4).toBeGreaterThan(MOST_PULSES_PER_SECOND);
    expect(show(9, 4).pulse).toBeCloseTo(0.25);
    expect(show(10, 4).pulse).toBeCloseTo(1);
    const calm = [0, 0.25, 0.5, 0.75].map((part) => show(8 + part, 2, true));
    expect(new Set(calm.map((one) => one.pulse)).size).toBe(1);
    expect(calm.every((one) => one.hop === 0)).toBe(true);
    // The arms are at the same place again after two beats.
    expect(show(4).sway).toBeCloseTo(show(6).sway);
  });

  it('reads the tempo from the pictures: a pause is told, a jump is not a tempo', () => {
    const tempo = createTempoWatch();
    let rate = 0;
    for (let i = 0; i < 240; i += 1) rate = tempo((i / 60) * 1.5, 1 / 60);
    expect(rate).toBeCloseTo(1.5, 1);
    expect(tempo(400, 1 / 60)).toBeCloseTo(1.5, 1);
    for (let i = 0; i < 30; i += 1) rate = tempo(400, 1 / 60);
    expect(rate).toBe(0);
    expect(tempo(400.025, 1 / 60)).toBeCloseTo(1.5, 1);
  });

  it('points no lamp at the camera', () => {
    for (const limit of [3, 6, 12]) {
      const { heads, beams } = lampPlan(limit);
      expect(beams.length).toBeLessThanOrEqual(limit);
      for (const head of heads) expect(head.to[2]).toBeLessThan(0);
    }
  });
});
