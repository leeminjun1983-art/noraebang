import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY, seeded, type Tier } from '../index';
import { AIR_LAYER, type AirContext, type AirSpec, type BeamSpec, type SceneryFrame } from '../types';
import { beamEnd, cloudPixels, createAir } from './air';

const moment = (change: Partial<SceneryFrame> = {}): SceneryFrame => ({ time: 2, delta: 0.016, pulse: 0, beat: 3.3, drift: 3.3, dancer: { x: 0, z: 0 }, calm: false, ...change });
const context = (tier: Tier, aspect = 1.6) => {
  const camera = new THREE.PerspectiveCamera(24, aspect, 0.1, 60);
  camera.position.set(0, 0.8, 3.7);
  return { THREE, camera, quality: QUALITY[tier], random: seeded(7), renderer: { domElement: { height: 720 } }, floorSpec: { surface: 'asphalt', color: 0, size: [40, 40], center: [0, -12], wet: 1, reflect: 0 } } as unknown as AirContext;
};
const lamp: BeamSpec = { from: [1, 2, -2], to: [0.5, 0, -1], color: 0xffffff, angle: 6, strength: 0.8, sweep: { degrees: 12, beats: 8 } };
const spec: AirSpec = {
  beams: Array.from({ length: 20 }, () => lamp),
  rain: { amount: 0.5, min: [-4, 0, -7], max: [4, 3, 1] },
  haze: { color: 0x886644, density: 0.5 },
};
type Part = THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
const part = (object: THREE.Object3D, name: string) => object.getObjectByName(name) as Part;

describe('beams, haze and rain [F-M13-08]', () => {
  it('draws as many beams and drops as the level allows, each kind in one draw call', () => {
    for (const tier of ['light', 'medium', 'high'] as const) {
      const { object } = createAir(context(tier), spec);
      expect(object.children).toHaveLength(4);
      expect(part(object, 'beams').geometry.instanceCount).toBe(QUALITY[tier].beams);
      expect(part(object, 'rain').geometry.instanceCount).toBe(QUALITY[tier].raindrops / 2);
    }
  });

  it('makes only what the stage asks for', () => {
    expect(createAir(context('high'), {}).object.children).toHaveLength(0);
    const { object } = createAir(context('high'), { rain: { ...spec.rain!, amount: 0 }, haze: { color: 0, density: 0 }, beams: [lamp] });
    expect(object.children.map((child) => child.name)).toEqual(['beams']);
  });

  it('never hides the dancer: only adds light, writes no depth, and the haze lies behind', () => {
    const air = createAir(context('high'), spec);
    for (const child of air.object.children as Part[]) {
      expect(child.material.depthWrite).toBe(false);
      expect(child.material.blending).toBe(THREE.AdditiveBlending);
      expect(child.material.fog).toBe(false);
      expect(child.layers.mask).toBe(1 << AIR_LAYER);
    }
    const layers = part(air.object, 'haze').geometry.getAttribute('aLayer');
    for (let i = 0; i < layers.count; i++) expect(layers.getX(i)).toBeLessThan(-0.8);
    // The clear place goes with the dancer.
    air.update!(moment({ dancer: { x: 0.4, z: -0.2 } }));
    for (const name of ['beams', 'rain']) expect(part(air.object, name).material.uniforms.uClear!.value.toArray().slice(0, 2)).toEqual([0.4, -0.2]);
  });

  it('a sweeping lamp keeps its length, comes back, and rests when the visitor wants calm', () => {
    const length = (end: readonly number[]) => Math.hypot(end[0]! - lamp.from[0], end[1]! - lamp.from[1]);
    expect(beamEnd(lamp, moment())).not.toEqual(lamp.to);
    expect(length(beamEnd(lamp, moment()))).toBeCloseTo(length(lamp.to));
    expect(beamEnd(lamp, moment({ drift: 11.3 }))[0]).toBeCloseTo(beamEnd(lamp, moment())[0]);
    expect(beamEnd(lamp, moment({ calm: true }))).toEqual(lamp.to);
    expect(beamEnd({ ...lamp, sweep: undefined }, moment())).toEqual(lamp.to);
  });

  it('the beat changes a moving lamp a little, never a fixed one, and nothing when calm', () => {
    const air = createAir(context('high'), { beams: [lamp, { ...lamp, sweep: undefined }] });
    const strengths = (frame: SceneryFrame) => {
      air.update!(frame);
      const tint = part(air.object, 'beams').geometry.getAttribute('aTint');
      return [tint.getW(0), tint.getW(1)];
    };
    const [quiet, fixed] = strengths(moment({ pulse: 0 }));
    const [loud, still] = strengths(moment({ pulse: 1 }));
    expect(loud!).toBeGreaterThan(quiet!);
    expect(quiet! / loud!).toBeGreaterThan(0.8);
    expect(still).toBe(fixed);
    expect(strengths(moment({ pulse: 0, calm: true }))).toEqual(strengths(moment({ pulse: 1, calm: true })));
  });

  it('on a narrow screen the rain falls where it can be seen', () => {
    const width = (aspect: number) => {
      const air = createAir(context('light', aspect), spec);
      air.update!(moment());
      const { uMin, uMax } = part(air.object, 'rain').material.uniforms;
      return uMax!.value.x - uMin!.value.x;
    };
    expect(width(0.78)).toBeLessThan(5);
    expect(width(3)).toBe(8);
  });

  it('cleans up after itself', () => {
    const air = createAir(context('high'), spec);
    let gone = 0;
    for (const child of air.object.children as Part[]) {
      child.geometry.addEventListener('dispose', () => gone++);
      child.material.addEventListener('dispose', () => gone++);
    }
    part(air.object, 'beams').material.uniforms.uNoise!.value.addEventListener('dispose', () => gone++);
    air.dispose();
    expect(gone).toBe(9);
  });

  it('the clouds repeat without a seam', () => {
    const size = 128;
    const pixels = cloudPixels(size, seeded(7));
    for (let y = 0; y < size; y++) expect(Math.abs(pixels[y * size]! - pixels[y * size + size - 1]!)).toBeLessThan(24);
    expect(Math.max(...pixels) - Math.min(...pixels)).toBeGreaterThan(80);
  });
});
