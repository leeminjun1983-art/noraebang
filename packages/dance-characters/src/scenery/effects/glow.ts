import type { GlowSpec, SceneryPart, ThreeModule } from '../types';
import { AIR_LAYER } from '../types';
import type * as Three from 'three';

/** Soft lights facing the camera, all in one draw call: the cheap stand-in for bloom (owner: bloom and grading). */
export function createGlows(THREE: ThreeModule, specs: readonly GlowSpec[]): SceneryPart & { object: Three.Object3D } {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vAt; varying vec3 vColor;
      void main() {
        vAt = uv * 2.0 - 1.0; vColor = instanceColor;
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec4 middle = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * (middle + vec4(position.xy * size, 0.0, 0.0));
      }`,
    fragmentShader: `
      varying vec2 vAt; varying vec3 vColor;
      void main() {
        float near = max(0.0, 1.0 - dot(vAt, vAt));
        gl_FragColor = vec4(vColor * near * near, 1.0);
        #include <colorspace_fragment>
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
