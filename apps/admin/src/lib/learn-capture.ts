'use client';

import { sanitizeLandmarks, type Landmark } from '@gk/dance-coach';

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
