import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEVICE_CHECKS,
  EXTERNAL_CHECKS,
  FEATURES,
  MODULES,
  QA_STATUSES,
  QA_STATUS_LABELS,
  SCENARIOS,
  collectPlaywright,
  collectVitest,
  evaluate,
  extractSuspiciousTags,
  extractTags,
  knownItemIds,
  parseDeviceRecords,
  renderDeviceTests,
  renderRequirements,
  renderTestReport,
  summarizeModules,
  type TestResult,
} from './index';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const NOW = '2026-12-12T09:00:00.000Z';

function result(title: string, status: TestResult['status'] = 'passed', extra: Partial<TestResult> = {}): TestResult {
  return { runner: 'vitest', project: 'unit', file: 'packages/x/src/x.test.ts', title, status, durationMs: 5, ...extra };
}

const browser = { runner: 'playwright', project: 'e2e', file: 'tests/e2e/x.spec.ts' } as const;

/** One passing browser test for every feature and scenario — the state in which a release is allowed. */
function allGreen(): TestResult[] {
  return [...FEATURES, ...SCENARIOS].map((item) => result(`covers [${item.id}]`, 'passed', browser));
}

const base = { generatedAt: NOW, codeVersion: 'abc1234', appVersion: '0.1.0' };

describe('M16 feature registry [F-M16-01]', () => {
  it('has unique, well-formed ids that belong to a known module', () => {
    const ids = [...FEATURES.map((f) => f.id), ...SCENARIOS.map((s) => s.id), ...EXTERNAL_CHECKS.map((x) => x.id), ...DEVICE_CHECKS.map((d) => d.id)];
    expect(new Set(ids).size).toBe(ids.length);
    const modules = new Set(MODULES.map((m) => m.id));
    for (const feature of FEATURES) {
      expect(feature.id).toMatch(/^F-M\d\d-\d{2,3}$/);
      expect(modules.has(feature.module)).toBe(true);
      expect(feature.id.slice(2, 5)).toBe(feature.module);
    }
    for (const check of EXTERNAL_CHECKS) expect(check.id.slice(2, 5)).toBe(check.module);
    for (const check of DEVICE_CHECKS) expect(check.id.slice(2, 5)).toBe(check.module);
  });

  it('covers all nineteen modules and the twenty scenarios of the work order', () => {
    expect(MODULES.map((m) => m.id)).toEqual(Array.from({ length: 19 }, (_, i) => `M${String(i + 1).padStart(2, '0')}`));
    for (const module of MODULES) expect(FEATURES.some((f) => f.module === module.id), module.id).toBe(true);
    expect(SCENARIOS.map((s) => s.id)).toEqual(Array.from({ length: 20 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`));
  });

  it('describes every item in Korean and English', () => {
    for (const item of [...MODULES, ...FEATURES, ...SCENARIOS, ...EXTERNAL_CHECKS, ...DEVICE_CHECKS]) {
      expect(item.title.ko.trim().length, item.id).toBeGreaterThan(1);
      expect(item.title.en.trim().length, item.id).toBeGreaterThan(1);
    }
  });

  it('reads item ids from test titles', () => {
    expect(extractTags('M04 queue › reorders [F-M04-02][S06]')).toEqual(['F-M04-02', 'S06']);
    expect(extractTags('live search [X-M02-01] and [D-M07-01] [F-M04-02] [F-M04-02]')).toEqual(['X-M02-01', 'D-M07-01', 'F-M04-02']);
    expect(extractTags('no ids here [M04] [abc]')).toEqual([]);
    expect(extractSuspiciousTags('typo [F-M4-2] and [S7] but fine [F-M04-02] [M04]')).toEqual(['F-M4-2', 'S7']);
  });

  it('only real ids are used by the test files of this repository', () => {
    const known = knownItemIds();
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist' || name === 'out' || name.startsWith('.')) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(test|spec)\.tsx?$/.test(name)) files.push(path);
      }
    };
    for (const top of ['packages', 'apps', 'tests']) walk(join(ROOT, top));
    expect(files.length).toBeGreaterThan(5);
    const problems: string[] = [];
    for (const file of files) {
      if (file.endsWith('quality-check.test.ts')) continue; // this file uses made-up ids as test data
      const text = readFileSync(file, 'utf8');
      for (const tag of [...extractTags(text), ...extractSuspiciousTags(text)]) {
        if (!known.has(tag)) problems.push(`${relative(ROOT, file)}: [${tag}]`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('normalises Vitest results', () => {
    const report = {
      testResults: [
        {
          name: '/repo/packages/queue/src/queue.test.ts',
          status: 'failed',
          assertionResults: [
            { ancestorTitles: ['M04 queue'], title: 'adds [F-M04-01]', status: 'passed', duration: 3.4 },
            { ancestorTitles: ['M04 queue'], title: 'reorders [F-M04-02]', status: 'failed', duration: 9, failureMessages: ['\u001b[31mAssertionError\u001b[39m: expected 1 to be 2'] },
            { ancestorTitles: [], title: 'later', status: 'pending' },
          ],
        },
        { name: '/repo/tests/integration/rooms.test.ts', status: 'failed', message: 'SyntaxError: boom', assertionResults: [] },
      ],
    };
    const results = collectVitest(report, '/repo');
    expect(results.map((r) => [r.project, r.file, r.title, r.status])).toEqual([
      ['unit', 'packages/queue/src/queue.test.ts', 'M04 queue › adds [F-M04-01]', 'passed'],
      ['unit', 'packages/queue/src/queue.test.ts', 'M04 queue › reorders [F-M04-02]', 'failed'],
      ['unit', 'packages/queue/src/queue.test.ts', 'later', 'skipped'],
      ['integration', 'tests/integration/rooms.test.ts', '(file failed to load)', 'failed'],
    ]);
    expect(results[1]!.error).toBe('AssertionError: expected 1 to be 2');
    expect(results[3]!.error).toContain('SyntaxError: boom');
    expect(collectVitest(null, '/repo')).toEqual([]);
  });

  it('normalises Playwright results including nested suites, retries and attachments', () => {
    const report = {
      suites: [
        {
          title: 'e2e/queue.spec.ts',
          file: 'e2e/queue.spec.ts',
          specs: [{ title: 'top level [S05]', file: 'e2e/queue.spec.ts', tests: [{ projectName: 'e2e', status: 'expected', results: [{ status: 'passed', duration: 800 }] }] }],
          suites: [
            {
              title: 'queue',
              specs: [
                {
                  title: 'reorders [F-M04-02]',
                  file: 'e2e/queue.spec.ts',
                  tests: [
                    {
                      projectName: 'e2e',
                      status: 'unexpected',
                      results: [
                        { status: 'failed', duration: 1200, error: { message: 'expect(locator).toHaveText failed' }, attachments: [{ name: 'screenshot', path: '/repo/test-results/queue/test-failed-1.png' }, { name: 'log' }] },
                      ],
                    },
                    { projectName: 'visual', status: 'flaky', results: [{ status: 'failed', duration: 1 }, { status: 'passed', duration: 2 }] },
                    { projectName: 'e2e', status: 'skipped', results: [] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const results = collectPlaywright(report, '/repo');
    expect(results.map((r) => [r.project, r.file, r.title, r.status])).toEqual([
      ['e2e', 'tests/e2e/queue.spec.ts', 'top level [S05]', 'passed'],
      ['e2e', 'tests/e2e/queue.spec.ts', 'queue › reorders [F-M04-02]', 'failed'],
      ['visual', 'tests/e2e/queue.spec.ts', 'queue › reorders [F-M04-02]', 'passed'],
      ['e2e', 'tests/e2e/queue.spec.ts', 'queue › reorders [F-M04-02]', 'skipped'],
    ]);
    expect(results[1]!.error).toBe('expect(locator).toHaveText failed');
    expect(results[1]!.attachments).toEqual(['test-results/queue/test-failed-1.png']);
  });
});

describe('M16 result states [F-M16-02]', () => {
  it('uses exactly the five states required by the work order', () => {
    expect(QA_STATUSES.map((s) => QA_STATUS_LABELS[s].ko)).toEqual(['통과', '실패', '미실행', '외부 서비스 설정 필요', '실기기 검사 필요']);
  });

  it('derives each state from evidence only', () => {
    const report = evaluate({
      ...base,
      results: [
        result('adds [F-M04-01]', 'passed', browser),
        result('reorders [F-M04-02]', 'failed', { error: 'boom' }),
        result('also adds [F-M04-01]'),
        result('skipped only [F-M04-03]', 'skipped', browser),
        result('one pass and one failure [F-M04-04]', 'passed', browser),
        result('second, failing [F-M04-04]', 'failed'),
      ],
    });
    const status = (id: string) => report.items.find((item) => item.id === id)!.status;
    expect(status('F-M04-01')).toBe('pass');
    expect(status('F-M04-02')).toBe('fail');
    expect(status('F-M04-03')).toBe('not_run');
    expect(status('F-M04-04')).toBe('fail');
    expect(status('F-M04-05')).toBe('not_run'); // no test at all: never shown as complete
    expect(status('S01')).toBe('not_run');
    expect(status('X-M02-01')).toBe('needs_external');
    expect(status('D-M07-01')).toBe('needs_device');
    expect(report.items.find((item) => item.id === 'F-M04-01')!.tests).toHaveLength(2);
    expect(report.totals).toEqual({ tests: 6, passed: 3, failed: 2, skipped: 1 });
    expect(Object.values(report.counts).reduce((a, b) => a + b, 0)).toBe(report.items.length);
    expect(report.items).toHaveLength(FEATURES.length + SCENARIOS.length + EXTERNAL_CHECKS.length + DEVICE_CHECKS.length);
  });

  it('an external item passes only when a live test tagged with it passes', () => {
    const live = evaluate({ ...base, results: [result('real API [X-M02-01]', 'passed')] });
    expect(live.items.find((item) => item.id === 'X-M02-01')!.status).toBe('pass');
    const skipped = evaluate({ ...base, results: [result('real API [X-M02-01]', 'skipped')] });
    expect(skipped.items.find((item) => item.id === 'X-M02-01')!.status).toBe('needs_external');
  });

  it('keeps tests without a known id visible instead of dropping them', () => {
    const report = evaluate({ ...base, results: [result('plain helper test'), result('typo [F-M99-01]'), result('typo two [F-M4-1]')] });
    expect(report.untagged.map((t) => t.title)).toEqual(['plain helper test', 'typo [F-M99-01]', 'typo two [F-M4-1]']);
    expect(report.unknownTags).toEqual(['F-M4-1', 'F-M99-01']);
    expect(report.gate.warnings.join(' ')).toContain('F-M99-01');
  });

  it('summarises per module', () => {
    const report = evaluate({ ...base, results: [result('a [F-M04-01]', 'passed', browser), result('b [F-M04-02]', 'failed')] });
    const m04 = summarizeModules(report).find((m) => m.module === 'M04')!;
    expect(m04.total).toBe(FEATURES.filter((f) => f.module === 'M04').length);
    expect(m04.counts.pass).toBe(1);
    expect(m04.counts.fail).toBe(1);
    expect(m04.counts.not_run).toBe(m04.total - 2);
    const m07 = summarizeModules(report).find((m) => m.module === 'M07')!;
    expect(m07.device).toBe(DEVICE_CHECKS.filter((d) => d.module === 'M07').length);
  });
});

describe('M16 browser evidence [F-M16-02]', () => {
  const uiFeature = FEATURES.find((f) => f.evidence === 'browser')!;
  const logicFeature = FEATURES.find((f) => f.evidence === 'any')!;

  it('a user-facing feature is not verified by logic tests alone', () => {
    const report = evaluate({ ...base, results: [result(`logic only [${uiFeature.id}]`), result(`logic only [${logicFeature.id}]`), result('scenario by unit test [S03]')] });
    const item = (id: string) => report.items.find((i) => i.id === id)!;
    expect(item(uiFeature.id).status).toBe('not_run');
    expect(item(uiFeature.id).note).toContain('화면(브라우저) 검증');
    expect(item(logicFeature.id).status).toBe('pass');
    expect(item('S03').status).toBe('not_run');
    expect(renderTestReport(report)).toContain('로직 테스트만 통과');
  });

  it('…and is verified once a browser test passes; a failing logic test still fails it', () => {
    const verified = evaluate({ ...base, results: [result(`logic [${uiFeature.id}]`), result(`screen [${uiFeature.id}]`, 'passed', browser)] });
    expect(verified.items.find((i) => i.id === uiFeature.id)!.status).toBe('pass');
    expect(verified.items.find((i) => i.id === uiFeature.id)!.note).toBeUndefined();
    const broken = evaluate({ ...base, results: [result(`logic [${uiFeature.id}]`, 'failed'), result(`screen [${uiFeature.id}]`, 'passed', browser)] });
    expect(broken.items.find((i) => i.id === uiFeature.id)!.status).toBe('fail');
  });

  it('every feature declares which kind of proof it needs', () => {
    for (const feature of FEATURES) expect(['browser', 'any']).toContain(feature.evidence);
    // Most features are things the user sees or does.
    expect(FEATURES.filter((f) => f.evidence === 'browser').length).toBeGreaterThan(FEATURES.length / 2);
  });
});

describe('M16 failure records [F-M16-03]', () => {
  it('records message, reproduction command, attachments, time and code version', () => {
    const report = evaluate({
      ...base,
      results: [
        result('M04 queue › reorders "fast" [F-M04-02][S06]', 'failed', { error: 'expected 1 to be 2', file: 'packages/queue/src/queue.test.ts' }),
        result('queue › drag [F-M04-02]', 'failed', { runner: 'playwright', project: 'e2e', file: 'tests/e2e/queue.spec.ts', error: 'timeout', attachments: ['test-results/a/test-failed-1.png'] }),
      ],
    });
    expect(report.failures).toHaveLength(2);
    expect(report.failures[0]).toEqual({
      items: ['F-M04-02', 'S06'],
      runner: 'vitest',
      file: 'packages/queue/src/queue.test.ts',
      title: 'M04 queue › reorders "fast" [F-M04-02][S06]',
      message: 'expected 1 to be 2',
      reproduce: 'pnpm exec vitest run packages/queue/src/queue.test.ts -t "reorders \\"fast\\" [F-M04-02][S06]"',
      attachments: [],
      at: NOW,
      codeVersion: 'abc1234',
    });
    expect(report.failures[1]!.reproduce).toBe('pnpm exec playwright test tests/e2e/queue.spec.ts -g "drag [F-M04-02]"');
    expect(report.failures[1]!.attachments).toEqual(['test-results/a/test-failed-1.png']);
    const markdown = renderTestReport(report);
    expect(markdown).toContain('expected 1 to be 2');
    expect(markdown).toContain('test-results/a/test-failed-1.png');
    expect(markdown).toContain('abc1234');
  });
});

describe('M16 deploy gate [F-M16-04]', () => {
  it('allows deployment only when every core and security item is verified and nothing fails', () => {
    const report = evaluate({ ...base, results: allGreen(), steps: [{ name: 'typecheck', ok: true, durationMs: 1 }] });
    expect(report.gate.blockers).toEqual([]);
    expect(report.gate.ok).toBe(true);
    // External / device items never block on their own, but stay visible as warnings.
    expect(report.gate.warnings.join('\n')).toMatch(/external service/);
    expect(report.gate.warnings.join('\n')).toMatch(/real-device/);
  });

  it('blocks while a core feature has no passing test (unimplemented is never "done")', () => {
    const results = allGreen().filter((r) => !r.title.includes('[F-M03-01]'));
    const gate = evaluate({ ...base, results }).gate;
    expect(gate.ok).toBe(false);
    expect(gate.blockers).toEqual([{ reason: 'core-not-verified', detail: expect.stringContaining('F-M03-01'), itemId: 'F-M03-01' }]);
  });

  it('blocks while a security feature has no passing test', () => {
    const results = allGreen().filter((r) => !r.title.includes('[F-M07-06]'));
    expect(evaluate({ ...base, results }).gate.blockers).toEqual([{ reason: 'security-not-verified', detail: expect.stringContaining('F-M07-06'), itemId: 'F-M07-06' }]);
  });

  it('blocks on a failing core test, security test, scenario or any other test', () => {
    const withFailure = (tag: string) => evaluate({ ...base, results: [...allGreen(), result(`broken [${tag}]`, 'failed')] }).gate;
    expect(withFailure('F-M04-01').blockers.map((b) => b.reason)).toEqual(['core-test-failed']);
    expect(withFailure('F-M18-04').blockers.map((b) => b.reason)).toEqual(['security-test-failed']);
    expect(withFailure('S08').blockers.map((b) => b.reason)).toEqual(['core-test-failed']);
    expect(withFailure('F-M04-03').blockers.map((b) => b.reason)).toEqual(['test-failed']);
    const untagged = evaluate({ ...base, results: [...allGreen(), result('untagged and broken', 'failed')] }).gate;
    expect(untagged.blockers.map((b) => b.reason)).toEqual(['test-failed']);
  });

  it('blocks on a failed build step and on missing required configuration', () => {
    const failedStep = evaluate({ ...base, results: allGreen(), steps: [{ name: 'build', ok: false, durationMs: 10, detail: 'exit code 1' }] }).gate;
    expect(failedStep.blockers).toEqual([{ reason: 'step-failed', detail: 'build: exit code 1' }]);
    const config = evaluate({ ...base, results: allGreen(), configProblems: ['ADMIN_PASSWORD is not set'] }).gate;
    expect(config.blockers).toEqual([{ reason: 'missing-configuration', detail: 'ADMIN_PASSWORD is not set' }]);
  });

  it('the quick check (D-098): a core item only a browser test verifies may wait, a logic-checked one may not, and anything that ran must pass', () => {
    // F-M03-01 needs a browser test (left out of the quick check): a warning.
    const results = allGreen().filter((r) => !r.title.includes('[F-M03-01]'));
    const quick = evaluate({ ...base, results, scope: 'quick' });
    expect(quick.scope).toBe('quick');
    expect(quick.gate.ok).toBe(true);
    expect(quick.gate.warnings.join('\n')).toContain('1 core or security item(s) not run in the quick check');
    expect(evaluate({ ...base, results }).gate.ok).toBe(false);
    // F-M18-05 (security) is verified by unit and integration tests, which the quick check always runs: still blocks.
    const lost = evaluate({ ...base, results: allGreen().filter((r) => !r.title.includes('[F-M18-05]')), scope: 'quick' }).gate;
    expect(lost.blockers).toEqual([{ reason: 'security-not-verified', detail: expect.stringContaining('F-M18-05'), itemId: 'F-M18-05' }]);
    // No results at all: logic-checked core and security items block.
    expect(evaluate({ ...base, results: [], scope: 'quick' }).gate.ok).toBe(false);
    const failing = evaluate({ ...base, results: [...results, result('broken [F-M04-01]', 'failed')], scope: 'quick' }).gate;
    expect(failing.blockers.map((b) => b.reason)).toEqual(['core-test-failed']);
    const failedStep = evaluate({ ...base, results, scope: 'quick', steps: [{ name: 'build', ok: false, durationMs: 1 }] }).gate;
    expect(failedStep.blockers.map((b) => b.reason)).toEqual(['step-failed']);
  });

  it('a non-core missing test is a warning, not a blocker', () => {
    const results = allGreen().filter((r) => !r.title.includes('[F-M04-03]'));
    const gate = evaluate({ ...base, results }).gate;
    expect(gate.ok).toBe(true);
    expect(gate.warnings.join('\n')).toContain('1 non-core feature(s)');
  });
});

describe('M16 real-device tracking [F-M16-05]', () => {
  const record = { id: 'D-M07-01', result: 'pass', date: '2026-12-20', device: 'Samsung TV 2024', tester: 'QA', notes: 'ok' } as const;

  it('device items stay "needs device" until a person records a result', () => {
    const before = evaluate({ ...base, results: allGreen() });
    expect(before.items.filter((i) => i.kind === 'device').every((i) => i.status === 'needs_device')).toBe(true);
    const after = evaluate({ ...base, results: allGreen(), deviceRecords: [record] });
    const item = after.items.find((i) => i.id === 'D-M07-01')!;
    expect(item.status).toBe('pass');
    expect(item.note).toContain('Samsung TV 2024');
    expect(after.counts.needs_device).toBe(DEVICE_CHECKS.length - 1);
  });

  it('a failed device check blocks deployment', () => {
    const gate = evaluate({ ...base, results: allGreen(), deviceRecords: [{ ...record, result: 'fail' }] }).gate;
    expect(gate.blockers).toEqual([{ reason: 'device-check-failed', detail: expect.stringContaining('D-M07-01'), itemId: 'D-M07-01' }]);
  });

  it('validates the sign-off file', () => {
    expect(parseDeviceRecords(null)).toEqual({ records: [], problems: [] });
    expect(parseDeviceRecords({ records: [record] })).toEqual({ records: [record], problems: [] });
    const bad = parseDeviceRecords({
      records: [
        { ...record, id: 'D-M99-01' },
        { ...record, result: 'maybe' },
        { ...record, date: 'yesterday' },
        { ...record, tester: '' },
        record,
        record,
      ],
    });
    expect(bad.records).toEqual([record]);
    expect(bad.problems).toHaveLength(5);
    expect(parseDeviceRecords({ nope: true }).problems).toHaveLength(1);
  });

  it('renders the checklist with steps, expected results and recorded sign-offs', () => {
    const markdown = renderDeviceTests([record]);
    for (const check of DEVICE_CHECKS) {
      expect(markdown).toContain(check.id);
      expect(markdown).toContain(check.steps.ko);
      expect(markdown).toContain(check.expected.ko);
    }
    expect(markdown).toContain('✅ 통과 — 2026-12-20, Samsung TV 2024, QA');
    expect(markdown.match(/실기기 검사 필요 \(기록 없음\)/g)).toHaveLength(DEVICE_CHECKS.length - 1);
  });
});

describe('M16 reports [F-M16-01][F-M16-02]', () => {
  it('the test report lists every item with its state', () => {
    const report = evaluate({ ...base, sourceFingerprint: 'f00dfeed', results: [result('a [F-M04-01]', 'passed', browser), result('b | pipe [F-M04-02]', 'failed', { error: 'x' })], steps: [{ name: 'typecheck', ok: true, durationMs: 1234 }] });
    const markdown = renderTestReport(report);
    for (const item of report.items) expect(markdown, item.id).toContain(item.id);
    for (const status of QA_STATUSES) expect(markdown).toContain(QA_STATUS_LABELS[status].ko);
    expect(markdown).toContain('⛔ 배포 차단');
    expect(markdown).toContain('f00dfeed');
    expect(markdown).toContain('1.2초');
    expect(markdown).toContain('b \\| pipe'); // table cells are escaped
    expect(renderTestReport(evaluate({ ...base, results: allGreen() }))).toContain('✅ 배포 가능');
  });

  it('a report without any run says so', () => {
    const markdown = renderTestReport(evaluate({ generatedAt: null, codeVersion: '', appVersion: '0.1.0', results: [] }));
    expect(markdown).toContain('아직 검수를 실행하지 않았습니다');
  });

  it('the requirements document lists every registered item', () => {
    const markdown = renderRequirements();
    for (const item of [...FEATURES, ...SCENARIOS, ...EXTERNAL_CHECKS, ...DEVICE_CHECKS]) {
      expect(markdown, item.id).toContain(item.id);
      expect(markdown, item.id).toContain(item.title.ko.replace(/\|/g, '\\|'));
    }
  });
});
