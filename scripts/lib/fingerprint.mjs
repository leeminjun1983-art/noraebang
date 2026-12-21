// Source fingerprint: one hash over every file of the repository that can change a test result.
// The QA report stores it; the deploy gate and the admin dashboard compare it with the
// current source / running build to tell whether the report still describes this code.
//
// "Every file" is literal: the secret scan (tests/unit/repository-secrets.test.ts) reads
// documents and example configuration too, so they are part of the fingerprint. Only outputs
// are left out: dependencies, build results, local data, local secrets and the files the QA run
// itself writes.
//
// It does not use git so that it gives the same answer inside a container build.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Written by `pnpm qa` itself — they describe a run, they are not input to it. */
export const GENERATED_PATHS = ['reports', 'docs/TEST_REPORT.md', 'docs/REQUIREMENTS.md', 'docs/DEVICE_TESTS.md'];

const SKIP_DIR_NAMES = new Set(['.git', 'node_modules', '.next', 'out', 'dist', 'coverage', 'test-results', 'playwright-report', '.turbo', '.idea', '.vscode']);
// apps/web/public/pose is copied from an installed package at build time (scripts/copy-pose-assets.mjs).
const SKIP_PATHS = new Set([...GENERATED_PATHS, 'data', 'apps/server/data', 'apps/web/public/pose', 'apps/web/public/ort']);
const SKIP_FILES = [/\.tsbuildinfo$/, /^next-env\.d\.ts$/, /\.log$/, /^\.DS_Store$/];
// Local secret files (.env, .env.local, …) never count; the committed example does.
const isLocalEnvFile = (name) => /^\.env(\..+)?$/.test(name) && name !== '.env.example';

/** Repository-relative paths of the fingerprinted files, sorted. */
export function fingerprintFiles(rootDir) {
  const root = resolve(rootDir);
  const files = [];
  const walk = (relativeDir) => {
    for (const entry of readdirSync(join(root, relativeDir), { withFileTypes: true })) {
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (SKIP_PATHS.has(relativePath)) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIR_NAMES.has(entry.name)) walk(relativePath);
      } else if (entry.isFile() && !isLocalEnvFile(entry.name) && !SKIP_FILES.some((pattern) => pattern.test(entry.name))) {
        files.push(relativePath);
      }
    }
  };
  walk('');
  return files.sort();
}

/** @returns {{ fingerprint: string, files: number }} */
export function sourceFingerprint(rootDir) {
  const root = resolve(rootDir);
  const files = fingerprintFiles(root);
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update('\0');
    hash.update(createHash('sha256').update(readFileSync(join(root, file))).digest());
    hash.update('\n');
  }
  return { fingerprint: hash.digest('hex').slice(0, 16), files: files.length };
}
