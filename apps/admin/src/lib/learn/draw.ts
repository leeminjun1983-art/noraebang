'use client';

import { MOVES_PICTURE, heelOf, pictureStats, solvePose, type FeetSeen, type Joint, type PictureStats, type Pose } from '@gk/dance-coach';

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

/** D-173: the size of the copy the camera's movement up and down is told from (rows matter, columns hardly). */
export const TILT_PICTURE = { width: 48, height: 180 } as const;
let tiltCanvas: HTMLCanvasElement | null = null;

export function tiltPicture(source: HTMLCanvasElement): Uint8ClampedArray | null {
  tiltCanvas ??= document.createElement('canvas');
  tiltCanvas.width = TILT_PICTURE.width;
  tiltCanvas.height = TILT_PICTURE.height;
  const context = tiltCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, TILT_PICTURE.width, TILT_PICTURE.height);
  try {
    return context.getImageData(0, 0, TILT_PICTURE.width, TILT_PICTURE.height).data;
  } catch {
    return null;
  }
}

let movesCanvas: HTMLCanvasElement | null = null;
/** D-240: a small copy in shades of grey, to see who moves between two of them (`dancingIn`). */
export function greyPicture(source: HTMLCanvasElement): Uint8Array | null {
  const { width, height } = MOVES_PICTURE;
  movesCanvas ??= document.createElement('canvas');
  movesCanvas.width = width;
  movesCanvas.height = height;
  const context = movesCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, width, height);
  try {
    const { data } = context.getImageData(0, 0, width, height);
    return Uint8Array.from({ length: width * height }, (_, i) => (data[i * 4]! * 3 + data[i * 4 + 1]! * 6 + data[i * 4 + 2]!) / 10);
  } catch {
    return null;
  }
}

/** D-135: the size of the copy of a picture measured for light and sharpness (the sheet's limits are for this size). */
export const CHECK_PICTURE = { width: 640, height: 360 } as const;
let checkCanvas: HTMLCanvasElement | null = null;

/** Brightness, contrast and sharpness of a picture (null where the browser does not give its pixels). */
export function pictureOf(source: HTMLCanvasElement): PictureStats | null {
  checkCanvas ??= document.createElement('canvas');
  checkCanvas.width = CHECK_PICTURE.width;
  checkCanvas.height = CHECK_PICTURE.height;
  const context = checkCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, CHECK_PICTURE.width, CHECK_PICTURE.height);
  try {
    return pictureStats(context.getImageData(0, 0, CHECK_PICTURE.width, CHECK_PICTURE.height).data, CHECK_PICTURE.width);
  } catch {
    return null;
  }
}

/** Lines of the stick figure drawn from the coach's own body (what the coach would dance). */
const BONES: ReadonlyArray<readonly [Joint, Joint]> = [
  ['pelvis', 'chest'], ['chest', 'neck'], ['neck', 'head'],
  ['shoulderL', 'shoulderR'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
  // D-114: the hands and the feet, so the operator sees that they are read too.
  ['wristL', 'handL'], ['wristR', 'handR'],
  ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['hipR', 'kneeR'], ['kneeR', 'ankleR'],
  ['ankleL', 'toeL'], ['ankleR', 'toeR'],
];

/**
 * The coach's stick figure. D-119: with `feet` (a scan in progress) each heel and toe is marked
 * with a large dot, filled when the dancer's foot was seen in this picture, an empty ring when not.
 */
export function drawPose(canvas: HTMLCanvasElement | null, pose: Pose | null, feet?: FeetSeen | null): void {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  const style = getComputedStyle(canvas);
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!pose) return;
  const joints = solvePose(pose).joints;
  const scale = canvas.height * 0.85;
  // Seen from the front and a little from above (D-114: so feet pointing at the viewer still show):
  // the coach's left is on the viewer's right.
  const at = (joint: Joint): [number, number] => [canvas.width / 2 + joints[joint][0] * scale, canvas.height * 0.95 - (joints[joint][1] - joints[joint][2] * 0.3) * scale];
  context.strokeStyle = style.color;
  context.fillStyle = style.color;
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
  if (feet === undefined) return;
  canvas.dataset.feet = `${feet?.left ? 'L' : ''}${feet?.right ? 'R' : ''}`;
  const point = (p: readonly [number, number, number]): [number, number] => [canvas.width / 2 + p[0] * scale, canvas.height * 0.95 - (p[1] - p[2] * 0.3) * scale];
  for (const [ankle, toe, seen] of [['ankleL', 'toeL', feet?.left === true], ['ankleR', 'toeR', feet?.right === true]] as const) {
    const heel = heelOf(joints[ankle], joints[toe]);
    for (const [x, y] of [point(heel), at(toe)]) {
      context.beginPath();
      context.arc(x, y, 7, 0, Math.PI * 2);
      if (seen) context.fill();
      context.lineWidth = 3;
      context.stroke();
    }
  }
}
