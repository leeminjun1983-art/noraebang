import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { evaluate, type QaReport } from '@gk/quality-check';
import type { Env } from '../env';
import type { BuildInfo } from '../version';

export interface QaReportView {
  /** `file`: a stored QA report was loaded. `none`: no report exists for this installation. */
  source: 'file' | 'none';
  report: QaReport;
  running: { version: string; gitSha: string; fingerprint: string };
  /**
   * Whether the report was produced for exactly the code that is running:
   * true / false when both fingerprints are known, null when it cannot be told.
   */
  matchesRunningBuild: boolean | null;
  /** Why no report could be shown (when source is `none`). */
  problem?: 'missing' | 'unreadable';
}

function looksLikeReport(value: unknown): value is QaReport {
  const report = value as Partial<QaReport> | null;
  return (
    !!report &&
    typeof report === 'object' &&
    Array.isArray(report.items) &&
    Array.isArray(report.failures) &&
    Array.isArray(report.steps) &&
    typeof report.gate === 'object' &&
    report.gate !== null &&
    Array.isArray(report.gate.blockers) &&
    typeof report.counts === 'object' &&
    typeof report.totals === 'object'
  );
}

/**
 * M14/M16 — the QA report shown in the dashboard. The report file is produced by `pnpm qa`
 * (reports/qa/latest.json) and shipped with the deployment; this service never invents results:
 * without a report every feature is listed as "not run".
 */
export class QaReportService {
  private readonly path: string;

  constructor(
    env: Pick<Env, 'QA_REPORT_PATH'>,
    private readonly build: BuildInfo,
    serverDir: string,
  ) {
    // serverDir is apps/server/src or apps/server/dist; the repository root is three levels up.
    this.path = resolve(env.QA_REPORT_PATH ?? resolve(serverDir, '../../../reports/qa/latest.json'));
  }

  async load(): Promise<QaReportView> {
    const running = { version: this.build.version, gitSha: this.build.gitSha, fingerprint: this.build.fingerprint };
    const none = (problem: 'missing' | 'unreadable'): QaReportView => ({
      source: 'none',
      report: evaluate({ generatedAt: null, codeVersion: '', appVersion: this.build.version, results: [] }),
      running,
      matchesRunningBuild: null,
      problem,
    });
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch {
      return none('missing');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return none('unreadable');
    }
    if (!looksLikeReport(parsed)) return none('unreadable');
    const matchesRunningBuild = parsed.sourceFingerprint && running.fingerprint ? parsed.sourceFingerprint === running.fingerprint : null;
    return { source: 'file', report: parsed, running, matchesRunningBuild };
  }
}
