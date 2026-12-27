'use client';

import { sanitizeLandmarks, type Blendshape, type CropBox, type Landmark, type Point3 } from '@gk/dance-coach';

/**
 * D-100 — reading the dancers of a dance video on this screen. The video plays in the unmodified
 * official player; with the operator's permission the browser shares this tab, and the part of
 * the picture where the player is goes to the pose estimator (MediaPipe, on this device). Only
 * joint positions leave this module; no picture is kept or sent anywhere.
 */
export const POSE_ENGINE_URL = '/pose/vision_bundle.mjs';
export const POSE_WASM_DIR = '/pose/wasm';
/** The most exact model (D-101): read on the operator's laptop, where a slower, larger model is fine. */
export const LEARN_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task';
/** Up to this many dancers in one picture (a group's formation). */
export const MAX_DANCERS = 8;

export interface MultiPoseEngine {
  /** Where it runs: the graphics card is much faster than the processor. */
  delegate?: 'GPU' | 'CPU';
  detect(source: HTMLCanvasElement, timestampMs: number): Landmark[][];
  close(): void;
}

interface VisionModule {
  FilesetResolver: { forVisionTasks(basePath: string): Promise<unknown> };
  PoseLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: { baseOptions: { modelAssetPath: string; delegate: 'CPU' | 'GPU' }; runningMode: 'VIDEO'; numPoses: number; minPoseDetectionConfidence?: number },
    ): Promise<{ detectForVideo(source: HTMLCanvasElement, timestampMs: number): { landmarks?: unknown[] }; close(): void }>;
  };
}

/** Tests put a stand-in on `window.__gkLearnEngine` (no model download in the test browser). */
declare global {
  interface Window {
    __gkLearnEngine?: () => Promise<MultiPoseEngine>;
  }
}

export async function loadMultiPoseEngine(modelUrl: string = LEARN_MODEL_URL): Promise<MultiPoseEngine> {
  if (typeof window !== 'undefined' && window.__gkLearnEngine) return window.__gkLearnEngine();
  const vision = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ POSE_ENGINE_URL)) as VisionModule;
  const fileset = await vision.FilesetResolver.forVisionTasks(POSE_WASM_DIR);
  const create = (delegate: 'CPU' | 'GPU') =>
    vision.PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: modelUrl, delegate }, runningMode: 'VIDEO', numPoses: MAX_DANCERS, minPoseDetectionConfidence: 0.4 });
  // The graphics card is much faster on a laptop; the processor works everywhere.
  let delegate: 'GPU' | 'CPU' = 'GPU';
  const landmarker = await create('GPU').catch(() => {
    delegate = 'CPU';
    return create('CPU');
  });
  return {
    delegate,
    detect: (source, timestampMs) => (landmarker.detectForVideo(source, timestampMs).landmarks ?? []).map((raw) => sanitizeLandmarks(raw)).filter((p): p is Landmark[] => p !== null),
    close: () => landmarker.close(),
  };
}

/** D-123: the hand and face models (MediaPipe, same publisher and bundle as the pose model). */
export const HAND_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';
export const FACE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';
/** The side, in pixels, a hand or face crop is enlarged to before it is read (the models' own input sizes). */
export const HAND_CROP_PX = 224;
export const FACE_CROP_PX = 256;

/**
 * D-123 — reads the fingers and the facial expression of the followed dancer from crops of the
 * shared picture (see handBox, faceBox in @gk/dance-coach). One hand model per side, so each
 * follows its own hand from one crop to the next. Only numbers leave this module.
 */
export interface DetailEngine {
  hand(side: 'L' | 'R', source: HTMLCanvasElement, timestampMs: number): Point3[] | null;
  face(source: HTMLCanvasElement, timestampMs: number): Blendshape[] | null;
  close(): void;
}

interface DetailVision {
  FilesetResolver: { forVisionTasks(basePath: string): Promise<unknown> };
  HandLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: { baseOptions: { modelAssetPath: string; delegate: 'CPU' | 'GPU' }; runningMode: 'VIDEO'; numHands: number; minHandDetectionConfidence?: number; minHandPresenceConfidence?: number },
    ): Promise<{ detectForVideo(source: HTMLCanvasElement, timestampMs: number): { landmarks?: Point3[][]; worldLandmarks?: Point3[][] }; close(): void }>;
  };
  FaceLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: { baseOptions: { modelAssetPath: string; delegate: 'CPU' | 'GPU' }; runningMode: 'VIDEO'; numFaces: number; outputFaceBlendshapes: boolean },
    ): Promise<{ detectForVideo(source: HTMLCanvasElement, timestampMs: number): { faceBlendshapes?: Array<{ categories: Blendshape[] }> }; close(): void }>;
  };
}

declare global {
  interface Window {
    __gkDetailEngine?: () => Promise<DetailEngine>;
  }
}

export async function loadDetailEngine(): Promise<DetailEngine> {
  if (typeof window !== 'undefined' && window.__gkDetailEngine) return window.__gkDetailEngine();
  const vision = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ POSE_ENGINE_URL)) as DetailVision;
  const fileset = await vision.FilesetResolver.forVisionTasks(POSE_WASM_DIR);
  const either = async <T>(make: (delegate: 'CPU' | 'GPU') => Promise<T>): Promise<T> => make('GPU').catch(() => make('CPU'));
  const hand = () =>
    either((delegate) => vision.HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate }, runningMode: 'VIDEO', numHands: 1, minHandDetectionConfidence: 0.4, minHandPresenceConfidence: 0.4 }));
  const [left, right, face] = await Promise.all([
    hand(),
    hand(),
    either((delegate) => vision.FaceLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true })),
  ]);
  // Each model needs its own increasing time stamps.
  const last = { L: 0, R: 0, face: 0 };
  const stamp = (key: keyof typeof last, ms: number) => (last[key] = Math.max(ms, last[key] + 1));
  return {
    hand: (side, source, ms) => {
      // The world points (metres, about the hand's middle) keep the true bends whatever the hand's tilt to the camera.
      const result = (side === 'L' ? left : right).detectForVideo(source, stamp(side, ms));
      return result.worldLandmarks?.[0] ?? result.landmarks?.[0] ?? null;
    },
    face: (source, ms) => face.detectForVideo(source, stamp('face', ms)).faceBlendshapes?.[0]?.categories ?? null,
    close: () => {
      left.close();
      right.close();
      face.close();
    },
  };
}

/**
 * Copies a square part of `source` into `target`, enlarged to the target's size. A dancer's own
 * left hand faces the viewer's right; the crop is not mirrored (the model reads either hand).
 */
export function copyBox(source: HTMLCanvasElement, box: CropBox, target: HTMLCanvasElement, side: number): boolean {
  if (target.width !== side || target.height !== side) {
    target.width = side;
    target.height = side;
  }
  const context = target.getContext('2d');
  if (!context) return false;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, box.x, box.y, box.size, box.size, 0, 0, side, side);
  return true;
}

/**
 * Whether this browser can share its tab, which every scan needs. D-184: Chrome on Android has the
 * call but always turns it down, so a phone or tablet is known by its name.
 */
export function canShareTab(browser: Pick<Navigator, 'userAgent'> & { mediaDevices?: Partial<MediaDevices> } = navigator): boolean {
  return typeof browser.mediaDevices?.getDisplayMedia === 'function' && !/Android|iPhone|iPad|iPod|Mobile/i.test(browser.userAgent);
}
/** What to say when the tab is not shared: to press again helps on a computer only. */
export const notShared = (): [string, string] =>
  canShareTab()
    ? ['화면 공유가 허락되지 않았습니다. 다시 눌러 공유 창에서 "이 탭"을 골라 주세요.', 'Sharing was not allowed. Press again and pick "this tab".']
    : ['휴대폰에서는 화면 공유가 되지 않아 스캔할 수 없습니다. 노트북이나 PC의 Chrome에서 눌러 주세요.', 'A phone cannot share its screen, so it cannot scan. Press this in Chrome on a computer.'];

/**
 * Asks the browser to share this tab. Chrome offers "this tab" first; the operator must pick it
 * (another tab or window would not show the player). D-119: 30 pictures a second (was 15), so
 * the picture read for each tenth of a second of the video is at most 1/30 s old.
 */
export async function shareThisTab(): Promise<MediaStream> {
  // D-120: the tab's sound too (Chrome ticks "also share tab audio" for a tab), for the timing from the sound.
  const options = { video: { frameRate: 30 }, audio: { suppressLocalAudioPlayback: false }, preferCurrentTab: true, selfBrowserSurface: 'include' } as DisplayMediaStreamOptions;
  return navigator.mediaDevices.getDisplayMedia(options);
}

/**
 * Copies the part of the shared tab where `element` is into `canvas` (the frame of a shared tab
 * is the page as shown, possibly at another size). Returns false when it cannot be read yet.
 */
export function cropTo(video: HTMLVideoElement, element: HTMLElement, canvas: HTMLCanvasElement): boolean {
  if (!video.videoWidth || !video.videoHeight) return false;
  const box = element.getBoundingClientRect();
  if (box.width < 50 || box.height < 50) return false;
  // Only a player wholly on screen is read (a part of it would cut dancers off).
  if (box.top < 0 || box.left < 0 || box.bottom > window.innerHeight + 1 || box.right > window.innerWidth + 1) return false;
  const kx = video.videoWidth / window.innerWidth;
  const ky = video.videoHeight / window.innerHeight;
  const sx = Math.max(0, box.left * kx);
  const sy = Math.max(0, box.top * ky);
  const sw = Math.min(video.videoWidth - sx, box.width * kx);
  const sh = Math.min(video.videoHeight - sy, box.height * ky);
  if (sw < 50 || sh < 50) return false;
  if (canvas.width !== Math.round(sw) || canvas.height !== Math.round(sh)) {
    canvas.width = Math.round(sw);
    canvas.height = Math.round(sh);
  }
  const context = canvas.getContext('2d', { willReadFrequently: false });
  if (!context) return false;
  context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return true;
}
