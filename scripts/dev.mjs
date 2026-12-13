#!/usr/bin/env node
/**
 * Development mode: API server (4000), web app (3000) and admin app (3100) with live reload.
 *   pnpm dev
 * Open http://localhost:3000 (app) and http://localhost:3100/admin/ (dashboard).
 * The admin password comes from ADMIN_PASSWORD in your shell or .env — there is no default.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyPoseAssets } from './copy-pose-assets.mjs';
import { packageBin } from './lib/bin.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Minimal .env reader (KEY=VALUE lines); real environment variables win. */
function readDotEnv() {
  const file = resolve(root, '.env');
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trim().startsWith('#')) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

const base = { ...readDotEnv(), ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
const apiPort = base.PORT || '4000';
const apiBase = `http://localhost:${apiPort}`;

const processes = [
  {
    name: 'server',
    color: 36,
    cwd: resolve(root, 'apps/server'),
    args: [packageBin(root, 'tsx'), 'watch', 'src/index.ts'],
    env: {
      NODE_ENV: 'development',
      PORT: apiPort,
      PUBLIC_BASE_URL: base.PUBLIC_BASE_URL || 'http://localhost:3000',
      CORS_ORIGINS: base.CORS_ORIGINS || 'http://localhost:3000,http://localhost:3100',
      PGLITE_DIR: base.PGLITE_DIR ? resolve(root, base.PGLITE_DIR) : resolve(root, 'data/pglite'),
    },
  },
  { name: 'web', color: 35, cwd: resolve(root, 'apps/web'), args: [packageBin(resolve(root, 'apps/web'), 'next'), 'dev', '-p', '3000'], env: { NEXT_PUBLIC_API_BASE: apiBase } },
  { name: 'admin', color: 33, cwd: resolve(root, 'apps/admin'), args: [packageBin(resolve(root, 'apps/admin'), 'next'), 'dev', '-p', '3100'], env: { NEXT_PUBLIC_API_BASE: apiBase } },
];

// The camera-analysis program files are served by the web app itself (see scripts/copy-pose-assets.mjs).
copyPoseAssets();

const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500).unref();
}

for (const spec of processes) {
  // Started with this Node.js program itself: `pnpm` is a batch file on Windows and cannot be spawned directly.
  const child = spawn(process.execPath, spec.args, { cwd: spec.cwd, env: { ...base, ...spec.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const prefix = `\u001b[${spec.color}m[${spec.name}]\u001b[0m `;
  const forward = (stream, target) => {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk.toString()).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) target.write(`${prefix}${line}\n`);
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
  child.on('error', (error) => {
    console.error(`${prefix}could not start: ${error.message}`);
    stop(1);
  });
  child.on('exit', (code) => {
    if (!stopping) console.error(`${prefix}stopped (exit ${code}) — shutting the others down`);
    stop(code ?? 1);
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
console.log(`Starting… app: http://localhost:3000  ·  admin: http://localhost:3100/admin/  ·  API: ${apiBase}`);
if (!base.ADMIN_PASSWORD && !base.ADMIN_PASSWORD_HASH) console.log('Note: ADMIN_PASSWORD is not set, so the admin dashboard stays locked.');
