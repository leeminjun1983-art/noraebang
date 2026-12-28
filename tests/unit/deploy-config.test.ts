import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GENERATED_PATHS, fingerprintFiles } from '../../scripts/lib/fingerprint.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// Line endings as in the repository (a Windows checkout may have CRLF).
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

/**
 * The container and CI files are configuration, but mistakes in them are deployment failures:
 * these checks keep them in step with the rest of the repository. Building and starting the
 * image itself happens in the CI "container" job (and was done by hand, see docs/DEPLOYMENT.md).
 */
describe('M19 container and CI configuration [F-M19-06]', () => {
  const dockerfile = read('Dockerfile');
  const dockerignore = read('.dockerignore').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  const compose = read('docker-compose.yml');
  const workflow = read('.github/workflows/ci.yml');
  const rootPackage = JSON.parse(read('package.json')) as { packageManager: string; engines: { node: string } };

  it('uses the same Node.js and pnpm versions as the repository', () => {
    const nodeMajor = read('.nvmrc').trim().replace(/^v/, '').split('.')[0];
    const images = [...dockerfile.matchAll(/^FROM\s+(\S+)/gm)].map((m) => m[1]!);
    const nodeImages = images.filter((image) => image.startsWith('node:'));
    expect(nodeImages.length).toBeGreaterThanOrEqual(2);
    for (const image of nodeImages) expect(image).toMatch(new RegExp(`^node:${nodeMajor}[.-]`));
    const pnpmVersion = rootPackage.packageManager.replace(/^pnpm@/, '');
    expect(dockerfile).toContain(`pnpm@${pnpmVersion}`);
    expect(workflow).toContain('node-version-file: .nvmrc');
  });

  it('installs from the lockfile, builds, and ships only what the server needs', () => {
    expect(dockerfile).toContain('pnpm install --frozen-lockfile');
    expect(dockerfile).toMatch(/RUN pnpm build/);
    expect(dockerfile).toMatch(/deploy --prod/);
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('FROM '));
    for (const needed of ['apps/server/dist', 'apps/web/out', 'apps/admin/out', 'reports/qa/latest.json', 'apps/server/node_modules']) expect(runtime).toContain(needed);
    // No source tree, tests or dev dependencies in the final image.
    expect(runtime).not.toMatch(/COPY\s+\.\s/);
    expect(runtime).toContain('NODE_ENV=production');
  });

  it('runs as an unprivileged user, reports its health and keeps data in a volume', () => {
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('FROM '));
    expect(runtime).toMatch(/^USER node$/m);
    expect(runtime).toMatch(/^HEALTHCHECK /m);
    expect(runtime).toContain('/api/health');
    expect(runtime).toMatch(/^VOLUME \/app\/data$/m);
    expect(runtime).toContain('PGLITE_DIR=/app/data/pglite');
    expect(runtime.indexOf('USER node')).toBeLessThan(runtime.indexOf('CMD ['));
  });

  it('builds no secret into the image and never sends local secret files to the build', () => {
    for (const name of ['ADMIN_PASSWORD', 'ADMIN_PASSWORD_HASH', 'YOUTUBE_API_KEY', 'DATABASE_URL', 'POSTGRES_PASSWORD']) expect(dockerfile, name).not.toContain(name);
    expect(dockerignore).toEqual(expect.arrayContaining(['.env', '.env.*', '!.env.example', '.git', '**/node_modules']));
  });

  it('keeps every fingerprinted source file in the build context', () => {
    // The image computes the source fingerprint itself; a file missing from the context would make
    // the dashboard say that the QA report belongs to different code.
    const ignoredPrefixes = dockerignore.filter((line) => !line.startsWith('!') && !line.includes('*')).map((line) => line.replace(/\/$/, ''));
    const lost = fingerprintFiles(ROOT).filter((file) => ignoredPrefixes.some((prefix) => file === prefix || file.startsWith(`${prefix}/`)));
    expect(lost).toEqual([]);
    // The stored QA report is shipped although it is not part of the fingerprint.
    expect(GENERATED_PATHS).toContain('reports');
    expect(ignoredPrefixes).not.toContain('reports');
    expect(ignoredPrefixes).not.toContain('reports/qa');
  });

  it('compose: the database password must be given, nothing has a default password', () => {
    expect(compose).toMatch(/POSTGRES_PASSWORD: \$\{POSTGRES_PASSWORD:\?[^}]+\}/);
    expect(compose).toMatch(/DATABASE_URL: postgres:\/\/karaoke:\$\{POSTGRES_PASSWORD:\?[^}]+\}@db:5432\/karaoke/);
    expect(compose).not.toMatch(/ADMIN_PASSWORD\s*[:=]/);
    expect(compose).toContain('condition: service_healthy');
    expect(compose).toMatch(/db-data:\/var\/lib\/postgresql\/data/);
    // The database is not published to the host.
    const db = compose.slice(compose.indexOf('\n  db:'));
    expect(db).not.toMatch(/^\s+ports:/m);
  });

  it('CI runs the quick QA and the deploy gate on every push, read-only and without secrets (D-098)', () => {
    expect(workflow).toMatch(/^permissions:\n\s+contents: read$/m);
    expect(workflow).toMatch(/^\s+push:$/m);
    expect(workflow).toContain('pnpm install --frozen-lockfile');
    expect(workflow).toContain('pnpm audit --prod');
    expect(workflow).toMatch(/run: pnpm qa --quick$/m);
    expect(workflow).toMatch(/run: pnpm qa:gate$/m);
    expect(workflow.indexOf('run: pnpm qa --quick')).toBeLessThan(workflow.indexOf('run: pnpm qa:gate'));
    expect(workflow).not.toContain('secrets.');
    expect(workflow).toContain('docker build');
    expect(workflow).toContain('/api/health');
    // Tests are never skipped to get a green run.
    expect(workflow).not.toMatch(/continue-on-error:\s*true/);
  });

  it('the full QA runs weekly and on demand, changes nothing but its issue, has no secrets, and never runs on a push (D-098, D-150, D-208)', () => {
    const full = read('.github/workflows/full-qa.yml');
    expect(full).toMatch(/^\s+schedule:$/m);
    // One run a week, on one weekday: a private repository has a monthly limit of free check minutes.
    expect([...full.matchAll(/^\s+- cron: "([^"]+)"$/gm)].map((match) => match[1])).toEqual(['0 18 * * 0']);
    expect(full).toMatch(/^\s+workflow_dispatch:$/m);
    expect(full).not.toMatch(/^\s+(push|pull_request):/m);
    expect(full).toMatch(/^permissions:\n {2}contents: read\n {2}issues: write\n\n/m);
    // A weekly run that fails, or stops halfway, is told to the operator.
    expect(full).toMatch(/if: always\(\) && github\.event_name == 'schedule'\n[\s\S]*run: scripts\/qa-notice\.sh$/m);
    expect(full).toContain('pnpm audit --prod');
    expect(full).toMatch(/run: pnpm qa$/m);
    expect(full).toMatch(/run: pnpm qa:gate$/m);
    expect(full).not.toContain('secrets.');
    expect(full).not.toMatch(/continue-on-error:\s*true/);
  });

  it('Render deploys a commit only after the GitHub checks passed, and pushes to its branch run them', () => {
    const render = read('render.yaml');
    expect(render).toMatch(/^\s+autoDeployTrigger: checksPass$/m);
    const branch = /^\s+branch: (\S+)$/m.exec(render)?.[1] ?? '';
    expect(branch).not.toBe('');
    // The branch Render deploys must be one that ci.yml checks on every push.
    const list = /^\s+branches: \[([^\]]+)\]$/m.exec(workflow)?.[1] ?? '';
    const patterns = list.split(',').map((part) => part.trim().replace(/^"|"$/g, ''));
    const glob = (pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
    expect(patterns.some((pattern) => glob(pattern).test(branch)), `${branch} in ${patterns.join(', ')}`).toBe(true);
  });
});
