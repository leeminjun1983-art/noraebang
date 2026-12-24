import { DEVICE_CHECKS, EXTERNAL_CHECKS, FEATURES, SCENARIOS, knownItemIds } from './registry';
import { extractSuspiciousTags, extractTags } from './tags';
import { QA_STATUSES, type DeviceCheckRecord, type EvaluatedItem, type FailureRecord, type GateResult, type QaReport, type QaScope, type QaStatus, type TestResult } from './types';

type Mapped = EvaluatedItem['tests'];

function statusFromTests(tests: Mapped): 'pass' | 'fail' | 'not_run' {
  if (tests.some((t) => t.status === 'failed')) return 'fail';
  if (tests.some((t) => t.status === 'passed')) return 'pass';
  return 'not_run';
}

/** Features that only count as verified with a passing browser test (the rest: any test). */
const BROWSER_ONLY = new Set(FEATURES.filter((feature) => feature.evidence === 'browser').map((feature) => feature.id));

const BROWSER_EVIDENCE_MISSING = '로직 테스트만 통과 — 화면(브라우저) 검증 테스트가 아직 없음 / logic tests pass, but there is no passing browser test yet';

/**
 * A user-facing item is only verified by a passing browser test: passing unit tests of the logic
 * behind a screen that does not exist yet must never show the feature as complete.
 */
function withBrowserEvidence(tests: Mapped, needsBrowser: boolean): { status: 'pass' | 'fail' | 'not_run'; note?: string } {
  const status = statusFromTests(tests);
  if (status === 'pass' && needsBrowser && !tests.some((t) => t.runner === 'playwright' && t.status === 'passed')) {
    return { status: 'not_run', note: BROWSER_EVIDENCE_MISSING };
  }
  return { status };
}

function reproduceCommand(test: TestResult): string {
  const name = test.title.split(' › ').pop() ?? test.title;
  const quoted = `"${name.replace(/(["\\$`])/g, '\\$1')}"`;
  return test.runner === 'vitest' ? `pnpm exec vitest run ${test.file} -t ${quoted}` : `pnpm exec playwright test ${test.file} -g ${quoted}`;
}

export interface EvaluateInput {
  results: readonly TestResult[];
  deviceRecords?: readonly DeviceCheckRecord[];
  steps?: QaReport['steps'];
  generatedAt: string | null;
  codeVersion: string;
  appVersion: string;
  sourceFingerprint?: string;
  /** Problems with required configuration found by the caller (e.g. production env checks). */
  configProblems?: readonly string[];
  /** When false, failures of non-critical, non-security features only produce warnings. */
  strict?: boolean;
  /**
   * `quick`: the pre-deploy run of CI with a few core browser scenarios (D-098). Every test that
   * ran must pass as always; features whose tests were not part of the run are only warned about,
   * since the full run (weekly and on demand, D-150) covers them.
   */
  scope?: QaScope;
}

/**
 * Turn raw test results into the QA report: one status per registered item, failure records
 * and the deploy gate decision.
 */
export function evaluate(input: EvaluateInput): QaReport {
  const known = knownItemIds();
  const byItem = new Map<string, Mapped>();
  const untagged: QaReport['untagged'] = [];
  const unknownTags = new Set<string>();
  const failures: FailureRecord[] = [];

  for (const result of input.results) {
    const tags = extractTags(result.title);
    const brief = { runner: result.runner, file: result.file, title: result.title, status: result.status };
    const valid = tags.filter((tag) => known.has(tag));
    for (const tag of tags) if (!known.has(tag)) unknownTags.add(tag);
    for (const tag of extractSuspiciousTags(result.title)) unknownTags.add(tag);
    if (valid.length === 0) untagged.push(brief);
    for (const tag of valid) {
      const list = byItem.get(tag) ?? [];
      list.push(brief);
      byItem.set(tag, list);
    }
    if (result.status === 'failed') {
      failures.push({
        items: valid,
        runner: result.runner,
        file: result.file,
        title: result.title,
        message: result.error ?? 'Test failed',
        reproduce: reproduceCommand(result),
        attachments: result.attachments ?? [],
        at: input.generatedAt ?? '',
        codeVersion: input.codeVersion,
      });
    }
  }

  const items: EvaluatedItem[] = [];
  for (const feature of FEATURES) {
    const tests = byItem.get(feature.id) ?? [];
    items.push({ id: feature.id, kind: 'feature', module: feature.module, title: feature.title, ...withBrowserEvidence(tests, feature.evidence === 'browser'), critical: feature.critical, security: feature.security, tests });
  }
  for (const scenario of SCENARIOS) {
    const tests = byItem.get(scenario.id) ?? [];
    items.push({ id: scenario.id, kind: 'scenario', module: null, title: scenario.title, ...withBrowserEvidence(tests, true), critical: true, security: false, tests });
  }
  for (const check of EXTERNAL_CHECKS) {
    const tests = byItem.get(check.id) ?? [];
    const fromTests = statusFromTests(tests);
    items.push({
      id: check.id,
      kind: 'external',
      module: check.module,
      title: check.title,
      status: fromTests === 'not_run' ? 'needs_external' : fromTests,
      critical: false,
      security: false,
      tests,
      note: `${check.requires.ko} / ${check.requires.en}`,
    });
  }
  const records = new Map((input.deviceRecords ?? []).map((record) => [record.id, record]));
  for (const check of DEVICE_CHECKS) {
    const record = records.get(check.id);
    items.push({
      id: check.id,
      kind: 'device',
      module: check.module,
      title: check.title,
      status: record ? record.result : 'needs_device',
      critical: false,
      security: false,
      tests: [],
      ...(record ? { note: `${record.date} · ${record.device} · ${record.tester}${record.notes ? ` · ${record.notes}` : ''}` } : {}),
    });
  }

  const counts = Object.fromEntries(QA_STATUSES.map((status) => [status, 0])) as Record<QaStatus, number>;
  for (const item of items) counts[item.status] += 1;

  const totals = {
    tests: input.results.length,
    passed: input.results.filter((r) => r.status === 'passed').length,
    failed: input.results.filter((r) => r.status === 'failed').length,
    skipped: input.results.filter((r) => r.status === 'skipped').length,
  };

  const steps = input.steps ?? [];
  const scope = input.scope ?? 'full';
  const gate = evaluateGate({ items, failures, steps, configProblems: input.configProblems ?? [], unknownTags: [...unknownTags], strict: input.strict ?? true, scope });

  return {
    generatedAt: input.generatedAt,
    codeVersion: input.codeVersion,
    appVersion: input.appVersion,
    sourceFingerprint: input.sourceFingerprint ?? '',
    scope,
    steps,
    totals,
    counts,
    items,
    failures,
    untagged,
    unknownTags: [...unknownTags].sort(),
    gate,
  };
}

export interface GateInput {
  items: readonly EvaluatedItem[];
  failures: readonly FailureRecord[];
  steps: QaReport['steps'];
  configProblems: readonly string[];
  unknownTags: readonly string[];
  strict: boolean;
  /**
   * `quick`: core and security items verified only by a browser test that was not run are
   * warnings, not blockers (D-098). Default `full`.
   */
  scope?: QaScope;
}

/**
 * §19.8 deploy gate. Blocks on: failed build steps, failing tests of core / security features or
 * scenarios (all failing tests in strict mode), core or security features without any passing
 * test, and missing required configuration.
 */
export function evaluateGate(input: GateInput): GateResult {
  const blockers: GateResult['blockers'] = [];
  const warnings: string[] = [];

  for (const step of input.steps) {
    if (!step.ok) blockers.push({ reason: 'step-failed', detail: `${step.name}${step.detail ? `: ${step.detail}` : ''}` });
  }

  const itemById = new Map(input.items.map((item) => [item.id, item]));
  for (const failure of input.failures) {
    const related = failure.items.map((id) => itemById.get(id)).filter((item): item is EvaluatedItem => !!item);
    const security = related.some((item) => item.security);
    const core = related.some((item) => item.critical);
    const label = `${failure.file} › ${failure.title}`;
    if (security) blockers.push({ reason: 'security-test-failed', detail: label });
    else if (core) blockers.push({ reason: 'core-test-failed', detail: label });
    else if (input.strict) blockers.push({ reason: 'test-failed', detail: label });
    else warnings.push(`핵심이 아닌 테스트 실패 / Non-core test failed: ${label}`);
  }

  let skipped = 0;
  for (const item of input.items) {
    if (item.kind !== 'feature' && item.kind !== 'scenario') continue;
    if (item.status !== 'not_run') continue;
    // Quick check: only what needs a browser test can wait for the full run. A logic-only item
    // (any test counts) has its tests in the unit and integration run, which is always complete.
    const browserOnly = item.kind === 'scenario' || BROWSER_ONLY.has(item.id);
    if (input.scope === 'quick' && browserOnly && (item.security || item.critical)) {
      skipped += 1;
      continue;
    }
    if (item.security) blockers.push({ reason: 'security-not-verified', detail: `${item.id} ${item.title.en}`, itemId: item.id });
    else if (item.critical) blockers.push({ reason: 'core-not-verified', detail: `${item.id} ${item.title.en}`, itemId: item.id });
  }

  for (const item of input.items) {
    if (item.kind === 'device' && item.status === 'fail') blockers.push({ reason: 'device-check-failed', detail: `${item.id} ${item.title.en}`, itemId: item.id });
  }

  for (const problem of input.configProblems) blockers.push({ reason: 'missing-configuration', detail: problem });

  const notRun = input.items.filter((item) => (item.kind === 'feature' || item.kind === 'scenario') && item.status === 'not_run' && !item.critical && !item.security).length;
  if (notRun > 0) warnings.push(`핵심이 아닌 기능 ${notRun}개에 아직 통과한 테스트가 없음 / ${notRun} non-core feature(s) have no passing test yet`);
  const external = input.items.filter((item) => item.status === 'needs_external').length;
  if (external > 0) warnings.push(`외부 서비스·계약이 필요한 항목 ${external}개 / ${external} item(s) need an external service or contract`);
  const device = input.items.filter((item) => item.status === 'needs_device').length;
  if (device > 0) warnings.push(`실제 기기 확인이 남은 항목 ${device}개 / ${device} item(s) still need a real-device check`);
  if (skipped > 0) warnings.push(`빠른 검사라 테스트를 돌리지 않은 핵심·보안 항목 ${skipped}개 (매주 전체 검사에서 확인) / ${skipped} core or security item(s) not run in the quick check (covered by the weekly full run)`);
  if (input.unknownTags.length > 0) warnings.push(`등록되지 않은 번호가 테스트 제목에 있음 / Unknown ids in test titles: ${input.unknownTags.join(', ')}`);

  return { ok: blockers.length === 0, blockers, warnings };
}
