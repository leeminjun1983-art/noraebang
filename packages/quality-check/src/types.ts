import type { ModuleId } from '@gk/shared-types';

/** The five result states required by the work order (§19.6). */
export const QA_STATUSES = ['pass', 'fail', 'not_run', 'needs_external', 'needs_device'] as const;
export type QaStatus = (typeof QA_STATUSES)[number];

export const QA_STATUS_LABELS: Record<QaStatus, { ko: string; en: string }> = {
  pass: { ko: '통과', en: 'Passed' },
  fail: { ko: '실패', en: 'Failed' },
  not_run: { ko: '미실행', en: 'Not run' },
  needs_external: { ko: '외부 서비스 설정 필요', en: 'External service setup needed' },
  needs_device: { ko: '실기기 검사 필요', en: 'Real-device check needed' },
};

export interface Bilingual {
  ko: string;
  en: string;
}

export interface ModuleInfo {
  id: ModuleId;
  title: Bilingual;
  /** Section of the work order that defines the module. */
  spec: string;
  /** Development stage (§22) in which the module is built. */
  stage: number;
}

export interface FeatureInfo {
  /** `F-M02-05` — referenced from test titles as `[F-M02-05]`. */
  id: string;
  module: ModuleId;
  title: Bilingual;
  spec: string;
  /** A failure (or missing test) of a critical feature blocks deployment (§19.8). */
  critical: boolean;
  /** Security-relevant: any failure blocks deployment. */
  security: boolean;
  /**
   * What counts as proof. `browser`: something the user sees or does — needs at least one passing
   * browser test (Playwright), logic tests alone are not enough. `any`: server, data or policy
   * behaviour — any passing automated test.
   */
  evidence: 'browser' | 'any';
}

/** One of the user scenarios of §19.3 — referenced as `[S07]`. */
export interface ScenarioInfo {
  id: string;
  title: Bilingual;
}

/** A check that needs an external account / contract (e.g. a real YouTube API key). */
export interface ExternalCheckInfo {
  /** `X-M02-01` — a live test may reference it as `[X-M02-01]`. */
  id: string;
  module: ModuleId;
  title: Bilingual;
  /** What the operator has to provide. */
  requires: Bilingual;
}

/** A check that can only be done by a person on real hardware (§19.9). */
export interface DeviceCheckInfo {
  /** `D-M07-01` */
  id: string;
  module: ModuleId;
  device: 'smart-tv' | 'phone' | 'tablet' | 'car' | 'pc' | 'any';
  title: Bilingual;
  steps: Bilingual;
  expected: Bilingual;
}

/** Normalised result of one automated test, whatever runner produced it. */
export interface TestResult {
  runner: 'vitest' | 'playwright';
  project: string;
  file: string;
  title: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  /** First failure message, shortened. */
  error?: string;
  /** Paths of screenshots or other attachments recorded on failure. */
  attachments?: string[];
}

/** A person's sign-off for a device check (tests/device-checklists/results.json). */
export interface DeviceCheckRecord {
  id: string;
  result: 'pass' | 'fail';
  date: string;
  device: string;
  tester: string;
  notes?: string;
}

export interface EvaluatedItem {
  id: string;
  kind: 'feature' | 'scenario' | 'external' | 'device';
  module: ModuleId | null;
  title: Bilingual;
  status: QaStatus;
  critical: boolean;
  security: boolean;
  /** Automated tests mapped to this item. */
  tests: Array<Pick<TestResult, 'runner' | 'file' | 'title' | 'status'>>;
  /** Why the item has this status when it is not simply derived from tests. */
  note?: string;
}

export interface FailureRecord {
  /** Item ids the failing test is mapped to (may be empty for untagged tests). */
  items: string[];
  runner: TestResult['runner'];
  file: string;
  title: string;
  message: string;
  /** Command that re-runs just this test. */
  reproduce: string;
  attachments: string[];
  /** When the QA run happened and which code it ran against. */
  at: string;
  codeVersion: string;
}

export interface GateResult {
  /** True when deployment may proceed. */
  ok: boolean;
  /** `itemId` is set when the blocker is about one registered item (so it can be shown in the reader's language). */
  blockers: Array<{ reason: string; detail: string; itemId?: string }>;
  warnings: string[];
}

/** How much of the browser tests a QA run covered (D-098). */
export type QaScope = 'full' | 'quick';

export interface QaReport {
  /** ISO time of the QA run; null for the placeholder shown before any run. */
  generatedAt: string | null;
  codeVersion: string;
  appVersion: string;
  /**
   * Hash of the source files the run was made against. The deploy gate and the dashboard compare
   * it with the current source / running build to tell whether the report is still valid.
   */
  sourceFingerprint: string;
  /** What the run covered: `full` (every browser test) or `quick` (CI before a deploy, D-098). Older reports: absent = full. */
  scope?: QaScope;
  /** Results of the non-test steps (typecheck, lint, build …). */
  steps: Array<{ name: string; ok: boolean; durationMs: number; detail?: string }>;
  totals: { tests: number; passed: number; failed: number; skipped: number };
  counts: Record<QaStatus, number>;
  items: EvaluatedItem[];
  failures: FailureRecord[];
  /** Tests that are not mapped to any registered item (kept visible so nothing hides). */
  untagged: Array<Pick<TestResult, 'runner' | 'file' | 'title' | 'status'>>;
  /** Tags used by tests that do not exist in the registry (typos). */
  unknownTags: string[];
  gate: GateResult;
}
