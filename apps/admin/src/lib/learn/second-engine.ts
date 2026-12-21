'use client';

import { SECOND_INPUT, SECOND_KEYPOINTS, SECOND_SPLIT, decodeSecond, secondInput, type PixelBox, type SecondPoint } from '@gk/dance-coach';

/**
 * D-124 — the second reading (RTMW / DWPose whole-body model, Apache-2.0) on the operator's
 * laptop, with ONNX Runtime Web (MIT) on the graphics card. The model file (about 134 MB) is not
 * served by this site: the operator downloads it once from its publisher and picks it here; it is
 * kept in this browser's own storage for the next time. Only joint positions leave this module.
 */
export const ORT_URL = '/ort/ort.webgpu.min.mjs';
export const ORT_DIR = '/ort/';
/** Where the operator downloads the model (the file named here). */
export const SECOND_MODEL_PAGE = 'https://huggingface.co/yzd-v/DWPose/blob/main/dw-ll_ucoco_384.onnx';
export const SECOND_MODEL_FILE = 'dw-ll_ucoco_384.onnx';
/** A model file outside these sizes is not the whole-body model. */
const MODEL_BYTES = { min: 20_000_000, max: 400_000_000 } as const;
const CACHE_NAME = 'gk-second-reader';
const CACHE_KEY = '/__gk/second-reader/model.onnx';
/** The operator's choice, on this laptop only. */
const SWITCH_KEY = 'gk.admin.secondReader';

export const secondReaderOn = (): boolean => typeof window !== 'undefined' && window.localStorage.getItem(SWITCH_KEY) === 'on';
export const setSecondReaderOn = (on: boolean): void => {
  window.localStorage.setItem(SWITCH_KEY, on ? 'on' : 'off');
};

/** The size of the model kept in this browser (bytes), or null when none is. */
export async function storedModelSize(): Promise<number | null> {
  if (typeof caches === 'undefined') return null;
  const found = await (await caches.open(CACHE_NAME)).match(CACHE_KEY);
  if (!found) return null;
  return Number(found.headers.get('content-length')) || (await found.clone().arrayBuffer()).byteLength;
}

/** Keeps a model file the operator picked; throws when it is not a model of the right size. */
export async function storeModel(file: File): Promise<number> {
  if (!file.name.toLowerCase().endsWith('.onnx')) throw new Error('not_onnx');
  if (file.size < MODEL_BYTES.min || file.size > MODEL_BYTES.max) throw new Error('size');
  const cache = await caches.open(CACHE_NAME);
  await cache.put(CACHE_KEY, new Response(file, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(file.size) } }));
  return file.size;
}

export async function forgetModel(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await (await caches.open(CACHE_NAME)).delete(CACHE_KEY);
}

export interface SecondEngine {
  /** Reads the dancer in `box` of the picture; null when the model gave nothing. */
  read(source: HTMLCanvasElement, box: PixelBox): Promise<SecondPoint[] | null>;
  close(): void;
}

interface OrtTensor {
  data: ArrayLike<number>;
  dims: readonly number[];
}
interface OrtModule {
  env: { wasm: { wasmPaths?: string; numThreads?: number } };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => OrtTensor;
  InferenceSession: {
    create(model: ArrayBuffer, options: { executionProviders: string[] }): Promise<{
      inputNames: readonly string[];
      outputNames: readonly string[];
      run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
      release(): Promise<void>;
    }>;
  };
}

/** Tests put a stand-in on `window.__gkSecondEngine` (no model in the test browser). */
declare global {
  interface Window {
    __gkSecondEngine?: () => Promise<SecondEngine>;
  }
}

/** Loads the kept model on the graphics card; throws when there is none or no graphics card can run it. */
export async function loadSecondEngine(): Promise<SecondEngine> {
  if (typeof window !== 'undefined' && window.__gkSecondEngine) return window.__gkSecondEngine();
  const found = typeof caches === 'undefined' ? undefined : await (await caches.open(CACHE_NAME)).match(CACHE_KEY);
  if (!found) throw new Error('no_model');
  if (!('gpu' in navigator)) throw new Error('no_webgpu');
  const ort = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ ORT_URL)) as OrtModule;
  ort.env.wasm.wasmPaths = ORT_DIR;
  // The processor build would take seconds a picture: the graphics card only.
  const session = await ort.InferenceSession.create(await found.arrayBuffer(), { executionProviders: ['webgpu'] }).catch((error: unknown) => {
    throw new Error(/GPU adapter|webgpu/i.test(String(error)) ? 'no_webgpu' : 'failed');
  });
  const canvas = document.createElement('canvas');
  canvas.width = SECOND_INPUT.width;
  canvas.height = SECOND_INPUT.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no_canvas');
  return {
    read: async (source, box) => {
      context.fillStyle = '#000';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const input = new ort.Tensor('float32', secondInput(pixels), [1, 3, SECOND_INPUT.height, SECOND_INPUT.width]);
      const result = await session.run({ [session.inputNames[0]!]: input });
      const outputs = session.outputNames.map((name) => result[name]).filter((t): t is OrtTensor => t !== undefined);
      if (outputs.length < 2) return null;
      // The row across the picture has fewer bins (288 × 2) than the one down (384 × 2).
      const [x, y] = outputs[0]!.data.length <= outputs[1]!.data.length ? [outputs[0]!, outputs[1]!] : [outputs[1]!, outputs[0]!];
      // Another model than the whole-body one (other keypoints or input size): nothing is read from it.
      if (x.data.length !== SECOND_KEYPOINTS * SECOND_INPUT.width * SECOND_SPLIT || y.data.length !== SECOND_KEYPOINTS * SECOND_INPUT.height * SECOND_SPLIT) return null;
      return decodeSecond(x.data, y.data, box, source.width, source.height);
    },
    close: () => {
      void session.release();
    },
  };
}
