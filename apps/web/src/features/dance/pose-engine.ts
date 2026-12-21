import { sanitizeLandmarks, type Landmark } from '@gk/dance-coach';

/**
 * §16 — the pose estimator that runs in the browser (MediaPipe Pose Landmarker, WebAssembly).
 * D-135: it runs on the phone's graphics chip when that works (several times faster on most
 * phones) and on the CPU otherwise.
 * Its program files are served by this app itself under /pose/ and loaded only after the dancer
 * agreed to use the camera; the model file comes from the address the operator set (default: the
 * publisher's public address). Camera frames go from the video element straight into the
 * estimator on this device — nothing here sends a frame or a joint position anywhere.
 */
export const POSE_ENGINE_URL = '/pose/vision_bundle.mjs';
export const POSE_WASM_DIR = '/pose/wasm';
export const DEFAULT_POSE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';

/** A picture to read: the camera's video, or a picture taken from it earlier. */
export type PosePicture = HTMLVideoElement | HTMLCanvasElement;
export type PoseDelegate = 'GPU' | 'CPU';

export interface PoseEngine {
  /** Where it runs. */
  delegate: PoseDelegate;
  /** Joint positions of the person in the picture, or null when nobody is seen. Timestamps must rise. */
  detect(picture: PosePicture, timestampMs: number): Landmark[] | null;
  close(): void;
}

interface VisionModule {
  FilesetResolver: { forVisionTasks(basePath: string): Promise<unknown> };
  PoseLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: { baseOptions: { modelAssetPath: string; delegate: 'CPU' | 'GPU' }; runningMode: 'VIDEO'; numPoses: number },
    ): Promise<{ detectForVideo(picture: PosePicture, timestampMs: number): { landmarks?: unknown[] }; close(): void }>;
  };
}

export async function loadPoseEngine(modelUrl: string): Promise<PoseEngine> {
  // A file of this site, not part of the app bundle: it is fetched only when the camera is used.
  const vision = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ POSE_ENGINE_URL)) as VisionModule;
  const fileset = await vision.FilesetResolver.forVisionTasks(POSE_WASM_DIR);
  const create = (delegate: PoseDelegate) =>
    vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl || DEFAULT_POSE_MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
  let delegate: PoseDelegate = 'GPU';
  let landmarker: Awaited<ReturnType<typeof create>>;
  try {
    landmarker = await create('GPU');
  } catch {
    // No usable graphics chip (or the browser keeps it to itself): the CPU does it, more slowly.
    delegate = 'CPU';
    landmarker = await create('CPU');
  }
  return {
    delegate,
    detect: (picture, timestampMs) => sanitizeLandmarks(landmarker.detectForVideo(picture, timestampMs).landmarks?.[0]),
    close: () => landmarker.close(),
  };
}
