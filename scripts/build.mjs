#!/usr/bin/env node
/**
 * Production build: web app + admin app (static exports) and the server bundle.
 *   node scripts/build.mjs            # everything
 *   node scripts/build.mjs web server # only the named parts
 * The result runs with `pnpm start` (one Node.js process serves API, WebSocket and both apps).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { copyPoseAssets } from './copy-pose-assets.mjs';
import { sourceFingerprint } from './lib/fingerprint.mjs';
import { describeFailure, packageBin } from './lib/bin.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wanted = process.argv.slice(2);
const all = ['web', 'admin', 'server'];
const targets = wanted.length ? wanted : all;
const unknown = targets.filter((t) => !all.includes(t));
if (unknown.length) {
  console.error(`Unknown build target(s): ${unknown.join(', ')} (expected: ${all.join(', ')})`);
  process.exit(1);
}

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: '1',
  GIT_SHA: process.env.GIT_SHA || git(['rev-parse', '--short=12', 'HEAD']) || 'unknown',
  BUILD_TIME: process.env.BUILD_TIME || new Date().toISOString(),
  // D-201: the same mark in the server and in the admin page: a window opened before a change is known by it.
  SOURCE_FINGERPRINT: process.env.SOURCE_FINGERPRINT || sourceFingerprint(root).fingerprint,
};

/** Runs a Node.js script with this same Node.js program (works without a shell on every system). */
function run(label, cwd, script, args) {
  const started = Date.now();
  console.log(`\n▶ ${label}`);
  const result = spawnSync(process.execPath, [script, ...args], { cwd, env, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\n✖ ${label} failed (${describeFailure(result)})`);
    process.exit(result.status || 1);
  }
  console.log(`✔ ${label} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

/**
 * Write .br and .gz copies next to every text asset so the server can send them as they are
 * (no compression work per request, much smaller downloads on mobile networks).
 */
function precompress(dir) {
  let files = 0;
  let before = 0;
  let after = 0;
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(html|js|css|json|svg|txt|webmanifest|xml)$/.test(entry.name)) {
        const data = readFileSync(path);
        if (data.length < 1024) continue;
        const brotli = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });
        writeFileSync(`${path}.br`, brotli);
        writeFileSync(`${path}.gz`, gzipSync(data, { level: 9 }));
        files += 1;
        before += data.length;
        after += brotli.length;
      }
    }
  };
  walk(dir);
  console.log(`  compressed ${files} files: ${(before / 1024).toFixed(0)} KB → ${(after / 1024).toFixed(0)} KB (brotli)`);
}

for (const app of ['web', 'admin']) {
  if (!targets.includes(app)) continue;
  const dir = resolve(root, 'apps', app);
  // A stale export must never be served next to a failed build.
  rmSync(resolve(dir, 'out'), { recursive: true, force: true });
  // §16 — the pose estimator is served by the app itself (see scripts/copy-pose-assets.mjs).
  if (app === 'web') copyPoseAssets();
  run(`build ${app}`, dir, packageBin(dir, 'next'), ['build']);
  if (!existsSync(resolve(dir, 'out', 'index.html'))) {
    console.error(`✖ ${app}: export did not produce out/index.html`);
    process.exit(1);
  }
  precompress(resolve(dir, 'out'));
}

if (targets.includes('server')) {
  run('build server', resolve(root, 'apps/server'), resolve(root, 'apps/server/build.mjs'), []);
}

console.log('\nBuild finished. Start with: pnpm start');
