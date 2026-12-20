'use client';

import { solvePose, type Joint, type Pose } from '@gk/dance-coach';

/** D-109: the size of the copy of each picture compared for camera cuts. */
export const CUT_PICTURE = { width: 64, height: 36 } as const;
let cutCanvas: HTMLCanvasElement | null = null;

/** A small copy of a picture (RGBA), or null where the browser does not give one. */
export function smallPicture(source: HTMLCanvasElement): Uint8ClampedArray | null {
  cutCanvas ??= document.createElement('canvas');
  cutCanvas.width = CUT_PICTURE.width;
  cutCanvas.height = CUT_PICTURE.height;
  const context = cutCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, CUT_PICTURE.width, CUT_PICTURE.height);
  try {
    return context.getImageData(0, 0, CUT_PICTURE.width, CUT_PICTURE.height).data;
  } catch {
    return null;
  }
}

/** Lines of the stick figure drawn from the coach's own body (what the coach would dance). */
const BONES: ReadonlyArray<readonly [Joint, Joint]> = [
  ['pelvis', 'chest'], ['chest', 'neck'], ['neck', 'head'],
  ['shoulderL', 'shoulderR'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
  ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['hipR', 'kneeR'], ['kneeR', 'ankleR'],
];

export function drawPose(canvas: HTMLCanvasElement | null, pose: Pose | null): void {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  const style = getComputedStyle(canvas);
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!pose) return;
  const joints = solvePose(pose).joints;
  const scale = canvas.height * 0.85;
  // Seen from the front: the coach's left is on the viewer's right.
  const at = (joint: Joint): [number, number] => [canvas.width / 2 + joints[joint][0] * scale, canvas.height * 0.95 - joints[joint][1] * scale];
  context.strokeStyle = style.color;
  context.lineWidth = 4;
  context.lineCap = 'round';
  for (const [a, b] of BONES) {
    const [x1, y1] = at(a);
    const [x2, y2] = at(b);
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  }
  const [hx, hy] = at('head');
  context.beginPath();
  context.arc(hx, hy, scale * 0.05, 0, Math.PI * 2);
  context.stroke();
}
