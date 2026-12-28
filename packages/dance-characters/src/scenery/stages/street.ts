import type { StageModule } from '../types';

/** Rainy neon street. A placeholder until its owner builds it. */
export const stage: StageModule = {
  id: 'street',
  name: { ko: '비 오는 네온 거리', en: 'Rainy neon street' },
  build({ THREE, materials }) {
    const object = new THREE.Group();
    const box = new THREE.BoxGeometry(1, 1, 1);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const block = new THREE.Mesh(box, materials.get('concrete'));
        block.scale.set(2, 3 + (i % 3), 2.4);
        block.position.set(side * 3, block.scale.y / 2, -2 - i * 2.6);
        object.add(block);
      }
    }
    // Brighter than 1: the parts that shine.
    const sign = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3d8b).multiplyScalar(3) });
    const board = new THREE.Mesh(box, sign);
    board.scale.set(0.1, 1, 0.4);
    board.position.set(-1.9, 1.6, -2);
    object.add(board, new THREE.HemisphereLight(0x8fa4ff, 0x20222c, 1.2));
    return {
      object,
      background: 0x0b1020,
      fog: { color: 0x0b1020, near: 5, far: 26 },
      floor: { surface: 'asphalt', color: 0x23252d, size: [40, 40], center: [0, -12], wet: 0.9, reflect: 0.6 },
      air: {},
      picture: {
        grade: { exposure: 1, contrast: 1, saturation: 1, shadows: [1, 1, 1], highlights: [1, 1, 1], vignette: 0, grain: 0 },
        bloom: { strength: 0.6, radius: 0.5, threshold: 1.5 },
      },
      dispose() {
        box.dispose();
        sign.dispose();
      },
    };
  },
};
