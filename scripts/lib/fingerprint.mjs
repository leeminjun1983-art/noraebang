// Source fingerprint: one hash over every source file that can change a test result.
// The QA report stores it; the deploy gate and the admin dashboard compare it with the
// current source / running build to tell whether the report still describes this code.
// It does not use git so that it gives the same answer inside a container build.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'tsconfig.base.json', 'vitest.config.ts', 'playwright.config.ts', 'eslint.config.mjs'];
const SOURCE_DIRS = ['apps', 'packages', 'tests', 'scripts'];
const SKIP_DIR_NAMES = new Set(['node_modules', '.next', 'out', 'dist', 'coverage', 'test-results', 'playwright-report', '.turbo']);
const SKIP_PATHS = new Set(['apps/server/data']);
const SKIP_FILES = [/\.tsbuildinfo$/, /^next-env\.d\.ts$/, /\.log$/, /^\.DS_Store$/];

function listFiles(root) {
  const files = ROOT_FILES.filter((name) => existsSync(join(root, name)));
  const walk = (relativeDir) => {
    for (const entry of readdirSync(join(root, relativeDir), { withFileTypes: true })) {
      const relativePath = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIP_DIR_NAMES.has(entry.name) || SKIP_PATHS.has(relativePath)) continue;
        walk(relativePath);
      } else if (entry.isFile() && !SKIP_FILES.some((pattern) => pattern.test(entry.name))) {
        files.push(relativePath);
      }
    }
  };
  for (const dir of SOURCE_DIRS) {
    if (existsSync(join(root, dir)) && statSync(join(root, dir)).isDirectory()) walk(dir);
  }
  return files.sort();
}

/** @returns {{ fingerprint: string, files: number }} */
export function sourceFingerprint(rootDir) {
  const root = resolve(rootDir);
  const files = listFiles(root);
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update('\0');
    hash.update(createHash('sha256').update(readFileSync(join(root, file))).digest());
    hash.update('\n');
  }
  return { fingerprint: hash.digest('hex').slice(0, 16), files: files.length };
}
