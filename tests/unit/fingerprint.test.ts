import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { GENERATED_PATHS, fingerprintFiles, sourceFingerprint } from '../../scripts/lib/fingerprint.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = mkdtempSync(join(tmpdir(), 'gk-fingerprint-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function write(path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

describe('M16 the QA report is tied to the exact repository state [F-M16-04]', () => {
  write('package.json', '{}');
  write('apps/server/src/index.ts', 'export const a = 1;');
  write('docs/DEPLOYMENT.md', '# deploy');
  write('.env.example', 'ADMIN_PASSWORD=');
  const before = sourceFingerprint(dir).fingerprint;

  it('is stable when nothing changes', () => {
    expect(sourceFingerprint(dir).fingerprint).toBe(before);
    expect(before).toMatch(/^[0-9a-f]{16}$/);
  });

  it('ignores outputs: dependencies, build results, local data, local secrets and what the QA run writes', () => {
    write('node_modules/x/index.js', 'x');
    write('apps/web/.next/cache.bin', 'x');
    write('apps/web/out/index.html', 'x');
    write('apps/server/dist/index.js', 'x');
    write('apps/server/data/pglite/base', 'x');
    write('data/pglite/base', 'x');
    write('apps/web/next-env.d.ts', 'x');
    write('apps/web/tsconfig.tsbuildinfo', 'x');
    write('.env', 'ADMIN_PASSWORD=real-value-never-hashed');
    write('.env.local', 'YOUTUBE_API_KEY=real-value-never-hashed');
    write('reports/qa/latest.json', '{}');
    write('docs/TEST_REPORT.md', 'generated');
    write('docs/REQUIREMENTS.md', 'generated');
    write('docs/DEVICE_TESTS.md', 'generated');
    write('test-results/a.png', 'x');
    write('playwright-report/index.html', 'x');
    write('server.log', 'x');
    expect(sourceFingerprint(dir).fingerprint).toBe(before);
  });

  it.each([
    ['source code', 'apps/server/src/index.ts', 'export const a = 2;'],
    ['a new test', 'tests/unit/new.test.ts', 'test'],
    ['a handwritten document (the secret scan reads documents too)', 'docs/DEPLOYMENT.md', '# deploy v2'],
    ['the example configuration', '.env.example', 'ADMIN_PASSWORD=\nNEW_SETTING='],
    ['the dependency manifest', 'package.json', '{"dependencies":{}}'],
    ['CI configuration', '.github/workflows/ci.yml', 'on: push'],
  ])('changes when %s changes', (_label, path, content) => {
    const previous = sourceFingerprint(dir).fingerprint;
    write(path, content);
    expect(sourceFingerprint(dir).fingerprint).not.toBe(previous);
  });

  it('a renamed file changes it even when the content is the same', () => {
    const previous = sourceFingerprint(dir).fingerprint;
    rmSync(join(dir, 'apps/server/src/index.ts'));
    write('apps/server/src/main.ts', 'export const a = 2;');
    expect(sourceFingerprint(dir).fingerprint).not.toBe(previous);
  });

  it('covers exactly the files git would commit in this repository, minus what the QA run writes', () => {
    let committed: string[];
    try {
      committed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
        .split('\n')
        .filter(Boolean);
    } catch {
      return; // no git here (container build): the synthetic cases above still apply
    }
    const generated = (file: string) => GENERATED_PATHS.some((path) => file === path || file.startsWith(`${path}/`));
    const expected = committed.filter((file) => !generated(file)).sort();
    expect(fingerprintFiles(ROOT)).toEqual(expected);
  });
});
