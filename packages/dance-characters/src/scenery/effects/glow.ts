import type { GlowSpec, SceneryPart, ThreeModule } from '../types';
import { AIR_LAYER } from '../types';
import type * as Three from 'three';

/**
 * Soft lights facing the camera, all in one draw call: the cheap stand-in for bloom. A glow is drawn
 * a little in front of its place, so that the sign or wall behind it does not cut it in two; the
 * dancer stands well before it and still hides it.
 */
export function createGlows(THREE: ThreeModule, specs: readonly GlowSpec[]): SceneryPart & { object: Three.Object3D } {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    toneMapped: false,
    blending: THREE.AdditiveBlending,
    uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    vertexShader: `
      varying vec2 vAt; varying vec3 vColor; varying float vAway;
      void main() {
        vAt = uv * 2.0 - 1.0; vColor = instanceColor;
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec4 middle = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vAway = -middle.z;
        // Towards the camera along the line of sight: it stays in the same place in the picture.
        float nearer = 1.0 - min(0.25, 0.4 * min(size.x, size.y)) / max(vAway, 1.0);
        gl_Position = projectionMatrix * vec4((middle.xyz + vec3(position.xy * size, 0.0)) * nearer, 1.0);
      }`,
    fragmentShader: `
      varying vec2 vAt; varying vec3 vColor; varying float vAway;
      #ifdef USE_FOG
      #ifdef FOG_EXP2
      uniform float fogDensity;
      #else
      uniform float fogNear, fogFar;
      #endif
      #endif
      void main() {
        float edge = max(0.0, 1.0 - length(vAt));
        // A bright middle and a long soft tail, which ends exactly at the edge.
        float light = edge * edge * (0.45 + 0.55 * edge * edge);
        #ifdef USE_FOG
        #ifdef FOG_EXP2
        light *= exp(-fogDensity * fogDensity * vAway * vAway);
        #else
        light *= 1.0 - smoothstep(fogNear, fogFar, vAway);
        #endif
        #endif
        gl_FragColor = vec4(min(vColor, vec3(1.0)), 1.0);
        #include <colorspace_fragment>
        // Dimmed after the conversion to screen colors: before it, the faint tail would look like a flat disc.
        gl_FragColor.rgb *= light;
      }`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, specs.length));
  mesh.count = specs.length;
  const place = new THREE.Matrix4();
  const color = new THREE.Color();
  mesh.setColorAt(0, color);
  specs.forEach((spec, index) => {
    place.makeScale(spec.size[0], spec.size[1], 1).setPosition(...spec.at);
    mesh.setMatrixAt(index, place);
    mesh.setColorAt(index, color.set(spec.color).multiplyScalar(spec.strength));
  });
  mesh.frustumCulled = false;
  mesh.layers.set(AIR_LAYER);
  return {
    object: mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
