// The build, development and QA scripts must start on Windows too. There `pnpm`, `npx`, `next`,
// `tsc` … are `.cmd` batch files that Node.js cannot spawn without a shell, so a script that
// spawns them by name fails before anything runs ("exit null"). This was found on a real Windows
// PC; these tests keep it from coming back. (Running on Windows itself is a device check.)
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeFailure, packageBin } from '../../scripts/lib/bin.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT_FILES = [
  ...readdirSync(resolve(ROOT, 'scripts')).filter((name) => /\.(mjs|ts)$/.test(name)).map((name) => `scripts/${name}`),
  'apps/server/build.mjs',
];

describe('[F-M19-06] scripts start without a shell on every system', () => {
  it.each(SCRIPT_FILES)('%s does not spawn a launcher that is a batch file on Windows', (file) => {
    const source = readFileSync(resolve(ROOT, file), 'utf8');
    const spawned = [...source.matchAll(/\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*(['"`])([^'"`]+)\1/g)].map((match) => match[2]);
    // git and ffmpeg (films of the stage preview) are real programs (.exe); everything else must go through process.execPath.
    expect(spawned.filter((command) => command !== 'git' && command !== 'ffmpeg')).toEqual([]);
  });

  it('finds the script of every tool the build, dev and QA scripts run', () => {
    const tools: Array<[string, string, string?]> = [
      ['.', 'typescript', 'tsc'],
      ['.', 'eslint'],
      ['.', 'vitest'],
      ['.', '@playwright/test', 'playwright'],
      ['.', 'tsx'],
      ['apps/web', 'next'],
      ['apps/admin', 'next'],
    ];
    for (const [dir, pkg, bin] of tools) {
      const script = packageBin(resolve(ROOT, dir), pkg, bin);
      expect(existsSync(script), `${pkg} → ${script}`).toBe(true);
    }
  });

  it('runs a tool through the current Node.js program', () => {
    const result = spawnSync(process.execPath, [packageBin(ROOT, 'typescript', 'tsc'), '--version'], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Version \d/);
  });

  it('says which package is missing instead of failing silently', () => {
    expect(() => packageBin(ROOT, 'no-such-package-gk')).toThrow(/not installed.*pnpm install/);
    expect(() => packageBin(ROOT, 'typescript', 'nope')).toThrow(/no command "nope"/);
  });

  it('explains why a program did not start', () => {
    const missing = spawnSync('gk-program-that-does-not-exist', []);
    expect(describeFailure(missing)).toMatch(/could not start — ENOENT/);
    expect(describeFailure({ status: 3, signal: null })).toBe('exit code 3');
    expect(describeFailure({ status: null, signal: 'SIGKILL' })).toBe('stopped by signal SIGKILL');
  });
});
