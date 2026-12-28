import type { Picture, PictureContext, PictureSpec } from '../types';

/** From the scene to the canvas. Straight for now: bloom and colour are made here (owner: bloom and grading). */
export function createPicture({ renderer, scene, camera }: PictureContext, _spec: PictureSpec): Picture {
  return {
    render: () => renderer.render(scene, camera),
    resize: () => undefined,
    dispose: () => undefined,
  };
}
