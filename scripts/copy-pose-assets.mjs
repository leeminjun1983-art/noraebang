#!/usr/bin/env node
/**
 * Copies the program files of the in-browser pose estimator (MediaPipe Tasks Vision, Apache-2.0)
 * from the installed package into apps/web/public/pose, so that the web app serves them from its
 * own address (work order §16: the camera analysis runs on the device; nothing is loaded from a
 * third party except the model file, whose address the operator can also move to this site).
 * Run by `scripts/build.mjs` before the web build and by `pnpm dev`.
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'apps/web/node_modules/@mediapipe/tasks-vision');
const target = resolve(root, 'apps/web/public/pose');
// D-124: ONNX Runtime Web (MIT), for the optional second reading of a dance video (RTMW / DWPose) on the operator's laptop.
const ortSource = resolve(root, 'apps/web/node_modules/onnxruntime-web/dist');
const ortTarget = resolve(root, 'apps/web/public/ort');
/** Only the graphics-card (WebGPU) build and its program file: the processor builds are not used. */
const ORT_FILES = ['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];

export function copyPoseAssets() {
  if (!existsSync(resolve(source, 'vision_bundle.mjs'))) {
    throw new Error('The package @mediapipe/tasks-vision is not installed (run `pnpm install`).');
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  cpSync(resolve(source, 'vision_bundle.mjs'), resolve(target, 'vision_bundle.mjs'));
  cpSync(resolve(source, 'wasm'), resolve(target, 'wasm'), { recursive: true });
  for (const name of ['LICENSE', 'NOTICE']) {
    if (existsSync(resolve(source, name))) cpSync(resolve(source, name), resolve(target, `${name}.txt`));
  }
  if (!existsSync(resolve(ortSource, ORT_FILES[0]))) {
    throw new Error('The package onnxruntime-web is not installed (run `pnpm install`).');
  }
  rmSync(ortTarget, { recursive: true, force: true });
  mkdirSync(ortTarget, { recursive: true });
  for (const name of ORT_FILES) cpSync(resolve(ortSource, name), resolve(ortTarget, name));
  const ortLicense = resolve(ortSource, '..', 'LICENSE');
  if (existsSync(ortLicense)) cpSync(ortLicense, resolve(ortTarget, 'LICENSE.txt'));
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`pose estimator files → ${copyPoseAssets()}`);
}
