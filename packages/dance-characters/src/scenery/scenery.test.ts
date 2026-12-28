import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DROP_FRAME, QUALITY, STAGES, STAGE_IDS, cameraDistance, createGovernor, isStageId, seeded, startTier, STAGE_VIEW, type DeviceHints } from './index';
import { createMaterials } from './effects/materials';
import { HOPELESS_FRAME_MS } from '../stage';

const PC: DeviceHints = { gpu: 'ANGLE (NVIDIA GeForce RTX 3060)', cores: 12, memory: 8, touch: false, webgl2: true };
const renderer = { capabilities: { getMaxAnisotropy: () => 1, maxTextureSize: 4096 }, getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer;

/** Pictures `gap` seconds apart until the level changes; how long it took. */
function run(governor: ReturnType<typeof createGovernor>, gap: number, from = 0, limit = 30) {
  for (let now = from; now < from + limit; now += gap) {
    const next = governor.frame(now);
    if (next) return { next, now };
  }
  return null;
}

describe('stages round the dancer [F-M13-08]', () => {
  it('starts high on a good computer, light on weak phones and without a graphics chip', () => {
    expect(startTier(PC)).toBe('high');
    expect(startTier({ ...PC, cores: 4 })).toBe('medium');
    expect(startTier({ ...PC, gpu: 'Google SwiftShader' })).toBe('light');
    expect(startTier({ ...PC, webgl2: false })).toBe('light');
    expect(startTier({ gpu: 'Mali-G52', cores: 8, memory: 8, touch: true, webgl2: true })).toBe('light');
    expect(startTier({ gpu: 'Adreno (TM) 610', cores: 8, memory: 4, touch: true, webgl2: true })).toBe('light');
    expect(startTier({ gpu: 'Adreno (TM) 740', cores: 8, memory: 8, touch: true, webgl2: true })).toBe('medium');
    expect(startTier({ gpu: 'Apple GPU', cores: 6, memory: 0, touch: true, webgl2: true })).toBe('medium');
  });

  it('keeps the level while the pictures come in time, and ignores pauses', () => {
    const governor = createGovernor('high');
    expect(run(governor, 1 / 60)).toBeNull();
    expect(governor.frame(100)).toBeNull();
    expect(governor.tier()).toBe('high');
  });

  it('goes down one level at a time when a little slow, and stays at the lightest', () => {
    const governor = createGovernor('high');
    expect(run(governor, 0.045)?.next).toBe('medium');
    expect(run(governor, 0.045)?.next).toBe('light');
    expect(run(governor, 0.045)).toBeNull();
  });

  it('takes the stage away within seconds on a device far too slow, before the verdict on 3D (D-209)', () => {
    const governor = createGovernor('high');
    const gap = (HOPELESS_FRAME_MS + 60) / 1000;
    expect(gap).toBeGreaterThan(DROP_FRAME);
    const first = run(governor, gap)!;
    expect(first.next).toBe('light');
    const second = run(governor, gap, first.now + gap)!;
    expect(second.next).toBe('none');
    expect(second.now).toBeLessThan(8);
  });

  it('a device that hardly draws at all loses the stage after a few pictures', () => {
    const governor = createGovernor('high');
    const change = run(governor, 0.9)!;
    expect(change.next).toBe('none');
    expect(change.now).toBeLessThan(5);
  });

  it('every level draws no more than the one above it', () => {
    for (const [lower, upper] of [['light', 'medium'], ['medium', 'high']] as const)
      for (const key of ['maxPixels', 'crowd', 'textureSize', 'samples', 'mirrorSize', 'beams', 'raindrops', 'lamps'] as const) expect(QUALITY[lower][key]).toBeLessThanOrEqual(QUALITY[upper][key]);
  });

  it('knows its stages and gives the same numbers every time', async () => {
    expect(isStageId('street')).toBe(true);
    expect(isStageId('toString')).toBe(false);
    expect(seeded(7)()).toBe(seeded(7)());
    expect(cameraDistance(STAGE_VIEW)).toBeGreaterThan(3);
    for (const id of STAGE_IDS) expect((await STAGES[id]()).id).toBe(id);
  });
});

it('[F-M13-08] the same surface gives the same material', () => {
  const kit = createMaterials(THREE, renderer, { ...QUALITY.light, textureSize: 0 });
  expect(kit.get('metal')).toBe(kit.get('metal'));
  expect(kit.get('metal')).not.toBe(kit.get('wood'));
  kit.dispose();
});
