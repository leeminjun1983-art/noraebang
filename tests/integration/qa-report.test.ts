import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEVICE_CHECKS, EXTERNAL_CHECKS, FEATURES, SCENARIOS, evaluate, type QaReport } from '@gk/quality-check';
import { createTestServer } from '../support/server';

const dir = mkdtempSync(join(tmpdir(), 'gk-qa-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface QaView {
  source: 'file' | 'none';
  report: QaReport;
  running: { version: string; gitSha: string; fingerprint: string };
  matchesRunningBuild: boolean | null;
  problem?: string;
}

async function loadQa(env: Record<string, string>): Promise<{ status: number; body: QaView }> {
  const server = await createTestServer({ env });
  try {
    const admin = await server.admin();
    const response = await admin({ method: 'GET', url: '/api/admin/qa' });
    return { status: response.statusCode, body: response.json() };
  } finally {
    await server.close();
  }
}

describe('M14 QA results in the dashboard [F-M14-08]', () => {
  it('is only available to a logged-in operator', async () => {
    const server = await createTestServer();
    try {
      const response = await server.app.inject({ method: 'GET', url: '/api/admin/qa' });
      expect(response.statusCode).toBe(401);
    } finally {
      await server.close();
    }
  });

  it('without a QA run nothing is shown as complete', async () => {
    const { status, body } = await loadQa({ QA_REPORT_PATH: join(dir, 'does-not-exist.json'), SOURCE_FINGERPRINT: 'aaaa000000000000' });
    expect(status).toBe(200);
    expect(body.source).toBe('none');
    expect(body.problem).toBe('missing');
    expect(body.matchesRunningBuild).toBeNull();
    expect(body.report.generatedAt).toBeNull();
    expect(body.report.items).toHaveLength(FEATURES.length + SCENARIOS.length + EXTERNAL_CHECKS.length + DEVICE_CHECKS.length);
    expect(body.report.counts.pass).toBe(0);
    expect(body.report.counts.not_run).toBe(FEATURES.length + SCENARIOS.length);
    expect(body.report.gate.ok).toBe(false);
  });

  it('serves the stored report and tells whether it was made for the running build', async () => {
    const report = evaluate({
      generatedAt: '2026-12-12T10:00:00.000Z',
      codeVersion: 'abc123',
      appVersion: '0.1.0',
      sourceFingerprint: 'aaaa000000000000',
      results: [
        { runner: 'playwright', project: 'e2e', file: 'tests/e2e/a.spec.ts', title: 'x [F-M04-01]', status: 'passed', durationMs: 1 },
        // A screen feature with only a logic test must not reach the dashboard as "passed".
        { runner: 'vitest', project: 'unit', file: 'a.test.ts', title: 'y [F-M04-03]', status: 'passed', durationMs: 1 },
      ],
      steps: [{ name: 'typecheck', ok: true, durationMs: 10 }],
    });
    const path = join(dir, 'report.json');
    writeFileSync(path, JSON.stringify(report));

    const same = await loadQa({ QA_REPORT_PATH: path, SOURCE_FINGERPRINT: 'aaaa000000000000' });
    expect(same.body.source).toBe('file');
    expect(same.body.matchesRunningBuild).toBe(true);
    expect(same.body.report.items.find((item) => item.id === 'F-M04-01')?.status).toBe('pass');
    expect(same.body.report.items.find((item) => item.id === 'F-M04-03')?.status).toBe('not_run');
    expect(same.body.report.codeVersion).toBe('abc123');
    expect(same.body.running.fingerprint).toBe('aaaa000000000000');

    const other = await loadQa({ QA_REPORT_PATH: path, SOURCE_FINGERPRINT: 'bbbb000000000000' });
    expect(other.body.source).toBe('file');
    expect(other.body.matchesRunningBuild).toBe(false);
  });

  it('a damaged report file is never presented as results', async () => {
    const garbage = join(dir, 'garbage.json');
    writeFileSync(garbage, '{ not json');
    const wrongShape = join(dir, 'wrong.json');
    writeFileSync(wrongShape, JSON.stringify({ items: 'all good!', gate: { ok: true } }));
    for (const path of [garbage, wrongShape]) {
      const { body } = await loadQa({ QA_REPORT_PATH: path });
      expect(body.source).toBe('none');
      expect(body.problem).toBe('unreadable');
      expect(body.report.counts.pass).toBe(0);
      expect(body.report.gate.ok).toBe(false);
    }
  });
});
