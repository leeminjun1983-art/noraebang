import type { TestResult } from './types';

const clip = (text: string, max = 1500) => (text.length > max ? `${text.slice(0, max)}…` : text);
// Strips terminal color codes from runner output.
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '');

function relative(file: string, root: string): string {
  const normalizedRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalized = file.replace(/\\/g, '/');
  return normalized.startsWith(`${normalizedRoot}/`) ? normalized.slice(normalizedRoot.length + 1) : normalized;
}

interface VitestAssertion {
  ancestorTitles?: string[];
  title?: string;
  fullName?: string;
  status?: string;
  duration?: number | null;
  failureMessages?: string[];
}

/** Vitest `--reporter=json` output → normalised results. */
export function collectVitest(report: unknown, root: string): TestResult[] {
  const files = (report as { testResults?: Array<{ name?: string; assertionResults?: VitestAssertion[]; status?: string; message?: string }> } | null)?.testResults ?? [];
  const out: TestResult[] = [];
  for (const file of files) {
    const path = relative(file.name ?? '', root);
    const project = path.startsWith('tests/integration/') ? 'integration' : 'unit';
    const assertions = file.assertionResults ?? [];
    // A file that failed to load has no assertions; keep it visible as one failed result.
    if (assertions.length === 0 && file.status === 'failed') {
      out.push({ runner: 'vitest', project, file: path, title: '(file failed to load)', status: 'failed', durationMs: 0, error: clip(stripAnsi(file.message ?? 'The test file could not be loaded')) });
      continue;
    }
    for (const assertion of assertions) {
      const title = [...(assertion.ancestorTitles ?? []), assertion.title ?? ''].filter(Boolean).join(' › ');
      const status = assertion.status === 'passed' ? 'passed' : assertion.status === 'failed' ? 'failed' : 'skipped';
      out.push({
        runner: 'vitest',
        project,
        file: path,
        title,
        status,
        durationMs: Math.round(assertion.duration ?? 0),
        ...(status === 'failed' ? { error: clip(stripAnsi((assertion.failureMessages ?? []).join('\n') || 'Test failed')) } : {}),
      });
    }
  }
  return out;
}

interface PwResult {
  status?: string;
  duration?: number;
  error?: { message?: string };
  errors?: Array<{ message?: string }>;
  attachments?: Array<{ name?: string; path?: string }>;
}
interface PwTest {
  projectName?: string;
  status?: string;
  results?: PwResult[];
}
interface PwSpec {
  title?: string;
  file?: string;
  tests?: PwTest[];
}
interface PwSuite {
  title?: string;
  file?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}

/** Playwright `json` reporter output → normalised results. */
export function collectPlaywright(report: unknown, root: string, testDir = 'tests'): TestResult[] {
  const out: TestResult[] = [];
  const visit = (suite: PwSuite, ancestors: string[], isFile: boolean) => {
    const titles = isFile || !suite.title ? ancestors : [...ancestors, suite.title];
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const last = test.results?.[test.results.length - 1];
        const status = test.status === 'skipped' || !last ? 'skipped' : test.status === 'expected' || test.status === 'flaky' ? 'passed' : 'failed';
        const file = spec.file ?? suite.file ?? '';
        const message = last?.error?.message ?? last?.errors?.[0]?.message ?? `Test ${last?.status ?? 'failed'}`;
        out.push({
          runner: 'playwright',
          project: test.projectName ?? '',
          file: file.startsWith('/') ? relative(file, root) : `${testDir}/${file}`,
          title: [...titles, spec.title ?? ''].filter(Boolean).join(' › '),
          status,
          durationMs: Math.round(last?.duration ?? 0),
          ...(status === 'failed'
            ? {
                error: clip(stripAnsi(message)),
                attachments: (last?.attachments ?? []).map((a) => a.path).filter((p): p is string => typeof p === 'string').map((p) => relative(p, root)),
              }
            : {}),
        });
      }
    }
    for (const child of suite.suites ?? []) visit(child, titles, false);
  };
  for (const suite of (report as { suites?: PwSuite[] } | null)?.suites ?? []) visit(suite, [], true);
  return out;
}
