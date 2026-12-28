import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUALITY } from '../quality';
import { SURFACES } from '../types';
import { createMaterials } from './materials';

/** Takes the drawing of the pictures without drawing: there is no graphics chip here. */
function fakeRenderer(render: () => void = () => undefined) {
  const drawn: THREE.WebGLRenderTarget[] = [];
  let current: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 16 },
    getRenderTarget: () => current,
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => {
      current = target;
    },
    render: () => {
      if (current) drawn.push(current);
      render();
    },
  } as unknown as THREE.WebGLRenderer;
  return { renderer, drawn, target: () => current };
}

/** What the library does with the shader of a material before it is used. */
function compile(material: THREE.MeshStandardMaterial) {
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  return shader;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('surfaces of the stages [F-M13-08]', () => {
  it('has flat colours only when no pictures are wanted, and draws nothing for them', () => {
    const { renderer, drawn } = fakeRenderer();
    const kit = createMaterials(THREE, renderer, { ...QUALITY.high, textureSize: 0 });
    for (const surface of SURFACES) expect(kit.get(surface).map).toBeNull();
    expect(kit.get('brick', { color: 0x123456 }).color.getHex()).toBe(0x123456);
    expect(drawn).toHaveLength(0);
    kit.dispose();
  });

  it('draws a picture once for each surface that is used, in the size of the level', () => {
    const { renderer, drawn, target } = fakeRenderer();
    const kit = createMaterials(THREE, renderer, QUALITY.light);
    const wall = kit.get('brick');
    const painted = kit.get('brick', { color: '#335577' });
    expect(kit.get('brick', { color: 0x335577 })).toBe(painted);
    expect(painted).not.toBe(wall);
    expect(painted.map).toBe(wall.map);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.width).toBe(256);
    // Weak phones: a colour picture only, no relief, no mirror light.
    expect([wall.normalMap, wall.roughnessMap, wall.envMap]).toEqual([null, null, null]);
    expect(target()).toBeNull();
    kit.dispose();
  });

  it('adds relief and roughness on better devices', () => {
    const { renderer, drawn } = fakeRenderer();
    const kit = createMaterials(THREE, renderer, QUALITY.medium);
    const wall = kit.get('concrete');
    expect(drawn[0]!.width).toBe(512);
    expect(wall.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(wall.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(wall.roughnessMap).toBe(wall.aoMap);
    kit.dispose();
  });

  it('finds the parts of the shader it adds to, and lays big surfaces on in their true size', () => {
    const { renderer } = fakeRenderer();
    const kit = createMaterials(THREE, renderer, QUALITY.medium);
    const wall = compile(kit.get('concrete'));
    expect(wall.vertexShader).toContain('#define SURFACE_BY_PLACE');
    expect((wall.uniforms.surfaceRepeat!.value as THREE.Vector2).x).toBeCloseTo(1 / 1.8);
    expect(wall.fragmentShader).toBe(THREE.ShaderLib.physical.fragmentShader);
    const pipe = compile(kit.get('concrete', { repeat: [2, 5] }));
    expect(pipe.vertexShader).not.toContain('#define SURFACE_BY_PLACE');
    expect((pipe.uniforms.surfaceRepeat!.value as THREE.Vector2).toArray()).toEqual([2, 5]);
    // Only porous ground has puddles.
    expect(compile(kit.get('asphalt', { wet: 0.9 })).uniforms.puddleMap).toBeDefined();
    expect(compile(kit.get('stagefloor', { wet: 0.9 })).uniforms.puddleMap).toBeUndefined();
    kit.dispose();
  });

  it('takes the flat colour when the pictures cannot be drawn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { renderer, target } = fakeRenderer(() => {
      throw new Error('no chip');
    });
    const kit = createMaterials(THREE, renderer, QUALITY.high);
    expect(kit.get('metal').map).toBeNull();
    expect(kit.get('metal', { wet: 1 }).map).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(target()).toBeNull();
    kit.dispose();
  });

  it('gives back every picture and material', () => {
    const { renderer, drawn } = fakeRenderer();
    const kit = createMaterials(THREE, renderer, QUALITY.light);
    let gone = 0;
    for (const surface of SURFACES) kit.get(surface).addEventListener('dispose', () => (gone += 1));
    for (const target of drawn) target.addEventListener('dispose', () => (gone += 1));
    kit.dispose();
    expect(gone).toBe(SURFACES.length * 2);
  });
});
