#!/usr/bin/env tsx
/**
 * Independent QA run (work order §19): executes the real checks and writes the evidence.
 *
 *   pnpm qa            type check → lint → unit + integration tests → production build →
 *                      browser tests (e2e + screen checks) → reports
 *   pnpm qa:docs       only regenerate docs/REQUIREMENTS.md and docs/DEVICE_TESTS.md
 *
 * Output:
 *   reports/qa/latest.json   machine-readable report (shown in the admin dashboard)
 *   docs/TEST_REPORT.md      the same report for people
 *   reports/qa/failures/     screenshots / logs of failed tests
 *
 * Exit code 1 when a step or a test failed. Whether the code may be deployed is a separate,
 * stricter question answered by `pnpm qa:gate`.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  QA_STATUSES,
  QA_STATUS_LABELS,
  collectPlaywright,
  collectVitest,
  evaluate,
  parseDeviceRecords,
  renderDeviceTests,
  renderRequirements,
  renderTestReport,
  type DeviceCheckRecord,
  type QaReport,
  type TestResult,
} from '@gk/quality-check';
import { describeFailure, packageBin } from './lib/bin.mjs';
import { GENERATED_PATHS, sourceFingerprint } from './lib/fingerprint.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = resolve(ROOT, 'reports/raw');
const QA_DIR = resolve(ROOT, 'reports/qa');
const FAILURES_DIR = resolve(QA_DIR, 'failures');
const VITEST_JSON = resolve(RAW_DIR, 'vitest.json');
const PLAYWRIGHT_JSON = resolve(RAW_DIR, 'playwright.json');
const DEVICE_RESULTS = resolve(ROOT, 'tests/device-checklists/results.json');
const docsOnly = process.argv.includes('--docs-only');

const steps: QaReport['steps'] = [];

/**
 * One step = one or more Node.js scripts run one after the other (the step fails at the first that fails).
 * Tools are started with this Node.js program itself, not through `pnpm`, which is a batch file on
 * Windows and cannot be spawned without a shell.
 */
function runStep(name: string, commands: Array<{ script: string; args?: string[] }>): boolean {
  const started = Date.now();
  console.log(`\n━━━ ${name} ━━━`);
  let detail = '';
  for (const { script, args = [] } of commands) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? '1' } });
    if (result.status !== 0) {
      detail = describeFailure(result);
      break;
    }
  }
  const ok = detail === '';
  steps.push({ name, ok, durationMs: Date.now() - started, ...(ok ? {} : { detail }) });
  return ok;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function git(args: string[]): string {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

function codeVersion(): string {
  const sha = git(['rev-parse', '--short=12', 'HEAD']) || 'unknown';
  // What the QA run writes itself does not count as "uncommitted changes".
  const dirty = git(['status', '--porcelain', '--', '.', ...GENERATED_PATHS.map((path) => `:!${path}`)]) !== '';
  return dirty ? `${sha}+uncommitted` : sha;
}

function loadDeviceRecords(): { records: DeviceCheckRecord[]; problems: string[] } {
  if (!existsSync(DEVICE_RESULTS)) return { records: [], problems: [] };
  const raw = readJson(DEVICE_RESULTS);
  if (raw === null) return { records: [], problems: ['tests/device-checklists/results.json is not valid JSON'] };
  return parseDeviceRecords(raw);
}

function writeDocs(records: DeviceCheckRecord[]): void {
  mkdirSync(resolve(ROOT, 'docs'), { recursive: true });
  writeFileSync(resolve(ROOT, 'docs/REQUIREMENTS.md'), renderRequirements());
  writeFileSync(resolve(ROOT, 'docs/DEVICE_TESTS.md'), renderDeviceTests(records));
}

/** Keep screenshots / logs of failed tests: Playwright wipes its output folder on the next run. */
function keepFailureAttachments(results: TestResult[]): void {
  rmSync(FAILURES_DIR, { recursive: true, force: true });
  let index = 0;
  for (const result of results) {
    if (result.status !== 'failed' || !result.attachments?.length) continue;
    index += 1;
    result.attachments = result.attachments.map((path) => {
      const source = resolve(ROOT, path);
      if (!existsSync(source)) return path;
      mkdirSync(FAILURES_DIR, { recursive: true });
      const target = resolve(FAILURES_DIR, `${String(index).padStart(2, '0')}-${basename(dirname(source)).slice(0, 60)}-${basename(source)}`);
      cpSync(source, target);
      return target.slice(ROOT.length + 1);
    });
  }
}

function main(): number {
  const device = loadDeviceRecords();
  if (docsOnly) {
    writeDocs(device.records);
    for (const problem of device.problems) console.error(`✖ ${problem}`);
    console.log('docs/REQUIREMENTS.md and docs/DEVICE_TESTS.md were regenerated.');
    return device.problems.length > 0 ? 1 : 0;
  }

  // Never read results of an earlier run by accident.
  rmSync(VITEST_JSON, { force: true });
  rmSync(PLAYWRIGHT_JSON, { force: true });
  mkdirSync(RAW_DIR, { recursive: true });
  mkdirSync(QA_DIR, { recursive: true });

  const tsc = packageBin(ROOT, 'typescript', 'tsc');
  // The same three projects as `pnpm typecheck`.
  runStep('타입 검사 (typecheck)', [
    { script: tsc, args: ['--noEmit', '-p', 'tsconfig.json'] },
    { script: tsc, args: ['--noEmit', '-p', 'apps/web/tsconfig.json'] },
    { script: tsc, args: ['--noEmit', '-p', 'apps/admin/tsconfig.json'] },
  ]);
  runStep('코드 규칙 검사 (lint)', [{ script: packageBin(ROOT, 'eslint'), args: ['.'] }]);
  runStep('단위·통합 테스트 (vitest)', [
    { script: packageBin(ROOT, 'vitest'), args: ['run', '--reporter=default', '--reporter=json', `--outputFile.json=${VITEST_JSON}`] },
  ]);
  const built = runStep('운영용 빌드 (build)', [{ script: resolve(ROOT, 'scripts/build.mjs') }]);
  if (built) {
    runStep('브라우저 테스트 — 사용자 시나리오·화면 검사 (playwright)', [{ script: packageBin(ROOT, '@playwright/test', 'playwright'), args: ['test'] }]);
  } else {
    // Testing a stale build would produce results for the wrong code.
    steps.push({ name: '브라우저 테스트 — 사용자 시나리오·화면 검사 (playwright)', ok: false, durationMs: 0, detail: 'not run: the build failed' });
  }

  steps.push({
    name: '실기기 검사 기록 확인 (device sign-offs)',
    ok: device.problems.length === 0,
    durationMs: 0,
    ...(device.problems.length > 0 ? { detail: device.problems.join('; ') } : {}),
  });

  const vitestRaw = readJson(VITEST_JSON);
  const playwrightRaw = built ? readJson(PLAYWRIGHT_JSON) : null;
  if (vitestRaw === null) steps.push({ name: '단위·통합 테스트 결과 파일', ok: false, durationMs: 0, detail: 'reports/raw/vitest.json was not produced' });
  if (built && playwrightRaw === null) steps.push({ name: '브라우저 테스트 결과 파일', ok: false, durationMs: 0, detail: 'reports/raw/playwright.json was not produced' });

  const results = [...collectVitest(vitestRaw, ROOT), ...collectPlaywright(playwrightRaw, ROOT)];
  keepFailureAttachments(results);

  const pkg = readJson(resolve(ROOT, 'package.json')) as { version?: string } | null;
  const report = evaluate({
    generatedAt: new Date().toISOString(),
    codeVersion: codeVersion(),
    appVersion: pkg?.version ?? '0.0.0',
    sourceFingerprint: sourceFingerprint(ROOT).fingerprint,
    results,
    deviceRecords: device.records,
    steps,
  });

  writeFileSync(resolve(QA_DIR, 'latest.json'), `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(resolve(ROOT, 'docs/TEST_REPORT.md'), renderTestReport(report));
  writeDocs(device.records);

  console.log('\n━━━ 검수 결과 (QA summary) ━━━');
  for (const step of steps) console.log(`${step.ok ? '✔' : '✖'} ${step.name}${step.detail ? ` — ${step.detail}` : ''}`);
  console.log(`\n자동 테스트 ${report.totals.tests}건: 통과 ${report.totals.passed} · 실패 ${report.totals.failed} · 건너뜀 ${report.totals.skipped}`);
  console.log(QA_STATUSES.map((status) => `${QA_STATUS_LABELS[status].ko} ${report.counts[status]}`).join(' · '));
  console.log(`배포 판정: ${report.gate.ok ? '배포 가능' : `배포 차단 (사유 ${report.gate.blockers.length}건)`} — 자세한 내용: docs/TEST_REPORT.md`);

  const failed = steps.some((step) => !step.ok) || report.totals.failed > 0;
  console.log(failed ? '\n✖ 실패한 단계 또는 테스트가 있습니다.' : '\n✔ 실행한 모든 단계와 테스트가 통과했습니다.');
  return failed ? 1 : 0;
}

process.exit(main());
