#!/usr/bin/env tsx
/**
 * Deploy gate (work order §19.8). Reads the report of the last `pnpm qa` run and refuses
 * deployment (exit code 1) when:
 *   - there is no report, or it was made for different source code;
 *   - a build / check step or a test failed;
 *   - a core or security feature has no passing test;
 *   - a real-device check was recorded as failed;
 *   - with --check-env: the current environment is not a valid production configuration.
 *
 *   pnpm qa:gate                 # report only
 *   pnpm qa:gate --check-env     # also validate the production environment variables
 *                                # (shell environment first, then ".env" — like `pnpm start`)
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATE_REASON_LABELS, type GateResult, type QaReport } from '@gk/quality-check';
import { loadEnv } from '../apps/server/src/env';
import { sourceFingerprint } from './lib/fingerprint.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = resolve(ROOT, 'reports/qa/latest.json');

const blockers: GateResult['blockers'] = [];
let report: QaReport | null = null;

if (!existsSync(REPORT)) {
  blockers.push({ reason: 'report-missing', detail: 'reports/qa/latest.json does not exist — run "pnpm qa" first' });
} else {
  try {
    report = JSON.parse(readFileSync(REPORT, 'utf8')) as QaReport;
  } catch {
    blockers.push({ reason: 'report-missing', detail: 'reports/qa/latest.json could not be read — run "pnpm qa" again' });
  }
}

if (report) {
  const current = sourceFingerprint(ROOT).fingerprint;
  if (report.sourceFingerprint !== current) {
    blockers.push({ reason: 'report-stale', detail: `report ${report.sourceFingerprint || '(none)'} ≠ current source ${current} — run "pnpm qa" again` });
  }
  blockers.push(...report.gate.blockers);
}

if (process.argv.includes('--check-env')) {
  // Same source as `pnpm start`: the shell environment, then ".env" for anything it does not set.
  const dotEnv = resolve(ROOT, '.env');
  if (existsSync(dotEnv)) process.loadEnvFile(dotEnv);
  const { fatal } = loadEnv({ ...process.env, NODE_ENV: 'production' });
  for (const problem of fatal) blockers.push({ reason: 'missing-configuration', detail: problem });
}

if (report) {
  console.log(`검수 시각 ${report.generatedAt} · 코드 버전 ${report.codeVersion} · 테스트 ${report.totals.passed}/${report.totals.tests} 통과`);
  for (const warning of report.gate.warnings) console.log(`참고: ${warning}`);
}

if (blockers.length === 0) {
  console.log('\n✔ 배포 가능 (deployment allowed)');
  process.exit(0);
}

console.error(`\n⛔ 배포 차단 (deployment blocked) — ${blockers.length}건`);
// Registered items are shown with their Korean title (the stored detail is English).
const titleOf = new Map((report?.items ?? []).map((item) => [item.id, item.title.ko]));
const describe = (blocker: GateResult['blockers'][number]) =>
  blocker.itemId && titleOf.has(blocker.itemId) ? `${blocker.itemId} ${titleOf.get(blocker.itemId)}` : blocker.detail;
const grouped = new Map<string, string[]>();
for (const blocker of blockers) grouped.set(blocker.reason, [...(grouped.get(blocker.reason) ?? []), describe(blocker)]);
for (const [reason, details] of grouped) {
  const label = GATE_REASON_LABELS[reason];
  console.error(`\n■ ${label ? `${label.ko} / ${label.en}` : reason} (${details.length})`);
  for (const detail of details) console.error(`  - ${detail}`);
}
process.exit(1);
