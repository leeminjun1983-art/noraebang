import type { ModuleId } from '@gk/shared-types';
import { DEVICE_CHECKS, EXTERNAL_CHECKS, FEATURES, MODULES, SCENARIOS } from './registry';
import { QA_STATUSES, QA_STATUS_LABELS, type Bilingual, type DeviceCheckRecord, type EvaluatedItem, type QaReport, type QaStatus } from './types';

export interface ModuleSummary {
  module: ModuleId;
  title: Bilingual;
  spec: string;
  stage: number;
  /** Number of registered features of the module. */
  total: number;
  counts: Record<QaStatus, number>;
  /** External / real-device items that belong to the module. */
  external: number;
  device: number;
}

const emptyCounts = (): Record<QaStatus, number> => Object.fromEntries(QA_STATUSES.map((s) => [s, 0])) as Record<QaStatus, number>;

/** Per-module feature counts — the "completion" view of the dashboard and the reports. */
export function summarizeModules(report: Pick<QaReport, 'items'>): ModuleSummary[] {
  return MODULES.map((module) => {
    const counts = emptyCounts();
    let total = 0;
    let external = 0;
    let device = 0;
    for (const item of report.items) {
      if (item.module !== module.id) continue;
      if (item.kind === 'feature') {
        total += 1;
        counts[item.status] += 1;
      } else if (item.kind === 'external') external += 1;
      else if (item.kind === 'device') device += 1;
    }
    return { module: module.id, title: module.title, spec: module.spec, stage: module.stage, total, counts, external, device };
  });
}

/** Korean explanations of the gate's blocker codes (the dashboard has its own bilingual copy). */
export const GATE_REASON_LABELS: Record<string, Bilingual> = {
  'step-failed': { ko: '빌드·검사 단계 실패', en: 'A build / check step failed' },
  'security-test-failed': { ko: '보안 관련 테스트 실패', en: 'A security-related test failed' },
  'core-test-failed': { ko: '핵심 기능 테스트 실패', en: 'A core feature test failed' },
  'test-failed': { ko: '테스트 실패', en: 'A test failed' },
  'security-not-verified': { ko: '보안 관련 기능이 아직 검증되지 않음', en: 'A security-related feature is not verified yet' },
  'core-not-verified': { ko: '핵심 기능이 아직 검증되지 않음', en: 'A core feature is not verified yet' },
  'device-check-failed': { ko: '실기기 검사 실패', en: 'A real-device check failed' },
  'missing-configuration': { ko: '필수 설정 누락', en: 'Required configuration is missing' },
  'report-stale': { ko: '검수 보고서가 현재 코드와 일치하지 않음', en: 'The QA report does not match the current code' },
  'report-missing': { ko: '검수 보고서 없음', en: 'There is no QA report' },
};

const STATUS_ICON: Record<QaStatus, string> = { pass: '✅', fail: '❌', not_run: '⬜', needs_external: '🔑', needs_device: '📱' };
const statusKo = (status: QaStatus) => `${STATUS_ICON[status]} ${QA_STATUS_LABELS[status].ko}`;

/** Escape text for use inside a Markdown table cell. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function table(header: string[], rows: string[][]): string {
  if (rows.length === 0) return '_해당 없음_\n';
  return [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n') + '\n';
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

function flags(item: { critical: boolean; security: boolean }): string {
  return [item.critical ? '핵심' : '', item.security ? '보안' : ''].filter(Boolean).join('·');
}

const GENERATED_NOTICE = '> 이 문서는 자동으로 만들어집니다 (`pnpm qa`). 직접 고치지 마세요 — 다음 검수 때 덮어씁니다.';

/** docs/TEST_REPORT.md */
export function renderTestReport(report: QaReport): string {
  const lines: string[] = [];
  const push = (...text: string[]) => lines.push(...text);
  const modules = summarizeModules(report);
  const byKind = (kind: EvaluatedItem['kind']) => report.items.filter((item) => item.kind === kind);

  push('# 테스트 보고서', '', GENERATED_NOTICE, '');
  push(`- 검수 시각: ${report.generatedAt ?? '아직 검수를 실행하지 않았습니다'}`);
  push(`- 코드 버전: \`${report.codeVersion || '알 수 없음'}\` (소스 지문 \`${report.sourceFingerprint || '없음'}\`)`);
  push(`- 앱 버전: ${report.appVersion}`);
  push(`- **배포 판정: ${report.gate.ok ? '✅ 배포 가능' : `⛔ 배포 차단 (사유 ${report.gate.blockers.length}건)`}**`, '');
  push('판정 표시: ✅ 통과 · ❌ 실패 · ⬜ 미실행(아직 구현되지 않았거나 테스트가 없음) · 🔑 외부 서비스 설정 필요 · 📱 실기기 검사 필요', '');

  push('## 1. 실행 단계', '');
  push(table(['단계', '결과', '소요 시간', '비고'], report.steps.map((step) => [step.name, step.ok ? '✅ 성공' : '❌ 실패', seconds(step.durationMs), step.detail ?? ''])));

  push('## 2. 자동 테스트 합계', '');
  push(`전체 ${report.totals.tests}건 — 통과 ${report.totals.passed} · 실패 ${report.totals.failed} · 건너뜀 ${report.totals.skipped}`, '');

  push('## 3. 항목별 판정 합계', '');
  push(table(['판정', '건수'], QA_STATUSES.map((status) => [statusKo(status), String(report.counts[status])])));

  push('## 4. 모듈별 현황', '');
  push(
    table(
      ['모듈', '이름', '개발 단계', '기능 수', '통과', '실패', '미실행', '외부 설정 필요', '실기기 필요'],
      modules.map((m) => [m.module, m.title.ko, `${m.stage}단계`, String(m.total), String(m.counts.pass), String(m.counts.fail), String(m.counts.not_run), String(m.external), String(m.device)]),
    ),
  );

  push('## 5. 배포 차단 사유', '');
  if (report.gate.blockers.length === 0) push('없음', '');
  else {
    const titleOf = new Map(report.items.map((item) => [item.id, item.title.ko]));
    push(table(['사유', '내용'], report.gate.blockers.map((b) => [GATE_REASON_LABELS[b.reason]?.ko ?? b.reason, b.itemId ? `${b.itemId} ${titleOf.get(b.itemId) ?? ''}` : b.detail])));
  }
  if (report.gate.warnings.length > 0) {
    push('참고 사항:', '');
    for (const warning of report.gate.warnings) push(`- ${warning}`);
    push('');
  }

  push('## 6. 실패 기록', '');
  if (report.failures.length === 0) push('실패한 테스트가 없습니다.', '');
  report.failures.forEach((failure, index) => {
    push(`### 6.${index + 1} ${failure.title}`, '');
    push(`- 관련 항목: ${failure.items.length > 0 ? failure.items.join(', ') : '(기능 번호 없음)'}`);
    push(`- 파일: \`${failure.file}\` (${failure.runner})`);
    push(`- 시각: ${failure.at} · 코드 버전: \`${failure.codeVersion}\``);
    push(`- 재현 방법: \`${failure.reproduce}\``);
    if (failure.attachments.length > 0) push(`- 첨부(화면 캡처·로그): ${failure.attachments.map((a) => `\`${a}\``).join(', ')}`);
    push('', '```', failure.message, '```', '');
  });

  push('## 7. 기능별 판정', '');
  for (const module of MODULES) {
    const items = report.items.filter((item) => item.kind === 'feature' && item.module === module.id);
    push(`### ${module.id} ${module.title.ko}`, '');
    push(table(['번호', '기능', '구분', '판정', '연결된 테스트', '비고'], items.map((item) => [item.id, item.title.ko, flags(item), statusKo(item.status), `${item.tests.length}건`, (item.note ?? '').split(' / ')[0] ?? ''])));
  }

  push('## 8. 사용자 시나리오 (작업지시서 19.3)', '');
  push(table(['번호', '시나리오', '판정', '연결된 테스트', '비고'], byKind('scenario').map((item) => [item.id, item.title.ko, statusKo(item.status), `${item.tests.length}건`, (item.note ?? '').split(' / ')[0] ?? ''])));

  push('## 9. 외부 서비스 설정이 필요한 항목', '');
  push('아래 항목은 외부 계정·계약이 있어야 확인할 수 있습니다. 준비되기 전에는 완료로 표시하지 않습니다.', '');
  push(table(['번호', '항목', '판정', '필요한 것'], byKind('external').map((item) => [item.id, item.title.ko, statusKo(item.status), (item.note ?? '').split(' / ')[0] ?? ''])));

  push('## 10. 실기기 검사가 필요한 항목', '');
  push('사람이 실제 기기로 확인해야 하는 항목입니다. 절차는 `docs/DEVICE_TESTS.md` 에 있습니다.', '');
  push(table(['번호', '항목', '판정', '기록'], byKind('device').map((item) => [item.id, item.title.ko, statusKo(item.status), item.note ?? ''])));

  push('## 11. 기능 번호와 연결되지 않은 테스트', '');
  push(`기능 번호 없이 실행된 테스트: ${report.untagged.length}건`, '');
  if (report.untagged.length > 0) push(table(['파일', '테스트', '결과'], report.untagged.map((t) => [t.file, t.title, t.status])));
  if (report.unknownTags.length > 0) push(`등록부에 없는 번호(오타 가능성): ${report.unknownTags.join(', ')}`, '');

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

/** docs/REQUIREMENTS.md — the registry as a readable requirements list. */
export function renderRequirements(): string {
  const lines: string[] = [];
  const push = (...text: string[]) => lines.push(...text);
  push('# 요구사항 목록 (기능 등록부)', '');
  push('> 이 문서는 기능 등록부(`packages/quality-check/src/registry.ts`)에서 자동으로 만들어집니다 (`pnpm qa`). 내용을 바꾸려면 등록부를 고치세요.', '');
  push('기준 문서: 「글로벌 스마트 노래방 플랫폼 — 통합 개발 작업지시서 v2.0」. 각 기능 번호는 자동 테스트 제목에 `[F-M04-02]` 처럼 적어 연결합니다. 통과한 테스트가 없는 기능은 완료로 표시되지 않습니다.', '');
  push(`- 모듈 ${MODULES.length}개, 기능 ${FEATURES.length}개, 사용자 시나리오 ${SCENARIOS.length}개`);
  push(`- 외부 서비스 설정이 필요한 항목 ${EXTERNAL_CHECKS.length}개, 실기기 검사 항목 ${DEVICE_CHECKS.length}개`);
  push('- 구분: **핵심** = 실패하거나 검증되지 않으면 배포 차단 · **보안** = 보안 관련(실패 시 배포 차단)');
  push('- 검증 방식: **화면** = 사용자가 보거나 조작하는 기능이라 브라우저 테스트가 통과해야 완료로 인정 · **로직** = 서버·데이터·정책 동작이라 자동 테스트가 통과하면 인정', '');

  push('## 모듈', '');
  push(table(['모듈', '이름', '작업지시서', '개발 단계', '기능 수'], MODULES.map((m) => [m.id, m.title.ko, m.spec, `${m.stage}단계`, String(FEATURES.filter((f) => f.module === m.id).length)])));

  for (const module of MODULES) {
    push(`## ${module.id} ${module.title.ko}`, '');
    push(table(['번호', '기능', '작업지시서', '구분', '검증 방식'], FEATURES.filter((f) => f.module === module.id).map((f) => [f.id, f.title.ko, f.spec, flags(f), f.evidence === 'browser' ? '화면' : '로직'])));
  }

  push('## 사용자 시나리오 (작업지시서 19.3)', '');
  push(table(['번호', '시나리오'], SCENARIOS.map((s) => [s.id, s.title.ko])));

  push('## 외부 서비스 설정이 필요한 항목', '');
  push(table(['번호', '모듈', '항목', '필요한 것'], EXTERNAL_CHECKS.map((x) => [x.id, x.module, x.title.ko, x.requires.ko])));

  push('## 실기기 검사 항목', '');
  push(table(['번호', '모듈', '기기', '항목'], DEVICE_CHECKS.map((d) => [d.id, d.module, DEVICE_LABELS[d.device], d.title.ko])));

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

const DEVICE_LABELS: Record<(typeof DEVICE_CHECKS)[number]['device'], string> = {
  'smart-tv': '스마트TV',
  phone: '휴대폰',
  tablet: '태블릿',
  car: '차량',
  pc: 'PC',
  any: '모든 기기',
};

/** docs/DEVICE_TESTS.md — the real-device checklist with the recorded sign-offs. */
export function renderDeviceTests(records: readonly DeviceCheckRecord[]): string {
  const byId = new Map(records.map((record) => [record.id, record]));
  const lines: string[] = [];
  const push = (...text: string[]) => lines.push(...text);
  push('# 실기기 검사 목록', '');
  push('> 이 문서는 자동으로 만들어집니다 (`pnpm qa`). 검사 결과는 `tests/device-checklists/results.json` 에 기록하면 이 문서와 관리자 화면에 반영됩니다.', '');
  push('자동 테스트는 가상 브라우저에서 실행되므로, 아래 항목은 사람이 실제 기기로 확인해야 합니다. 확인 전에는 "실기기 검사 필요"로 표시되며 통과로 취급하지 않습니다.', '');
  const done = DEVICE_CHECKS.filter((check) => byId.has(check.id)).length;
  push(`- 전체 ${DEVICE_CHECKS.length}개 중 기록된 항목 ${done}개`, '');
  push('## 결과 기록 방법', '');
  push('`tests/device-checklists/results.json` 의 `records` 에 아래 형식으로 추가합니다.', '');
  push('```json', '{ "id": "D-M07-01", "result": "pass", "date": "2026-12-20", "device": "삼성 스마트TV 2024 (내장 브라우저)", "tester": "홍길동", "notes": "" }', '```', '');
  push('`result` 는 `pass`(통과) 또는 `fail`(실패)만 쓸 수 있습니다. 실패로 기록된 항목이 있으면 배포가 차단됩니다.', '');
  push('## 검사 항목', '');
  for (const check of DEVICE_CHECKS) {
    const record = byId.get(check.id);
    push(`### ${check.id} ${check.title.ko}`, '');
    push(`- 모듈: ${check.module} · 기기: ${DEVICE_LABELS[check.device]}`);
    push(`- 절차: ${check.steps.ko}`);
    push(`- 기대 결과: ${check.expected.ko}`);
    push(`- 상태: ${record ? `${record.result === 'pass' ? '✅ 통과' : '❌ 실패'} — ${record.date}, ${record.device}, ${record.tester}${record.notes ? ` (${record.notes})` : ''}` : '📱 실기기 검사 필요 (기록 없음)'}`, '');
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

/** Validate the device sign-off file; unknown ids and malformed records are reported, not ignored. */
export function parseDeviceRecords(raw: unknown): { records: DeviceCheckRecord[]; problems: string[] } {
  const problems: string[] = [];
  const records: DeviceCheckRecord[] = [];
  const list = (raw as { records?: unknown } | null)?.records;
  if (!Array.isArray(list)) return { records, problems: raw == null ? [] : ['results.json must contain a "records" array'] };
  const known = new Set(DEVICE_CHECKS.map((check) => check.id));
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  list.forEach((entry, index) => {
    const record = (entry ?? {}) as Record<string, unknown>;
    const id = text(record.id);
    const result = text(record.result);
    const where = `records[${index}]${id ? ` (${id})` : ''}`;
    if (!known.has(id)) return void problems.push(`${where}: unknown device check id`);
    if (result !== 'pass' && result !== 'fail') return void problems.push(`${where}: result must be "pass" or "fail"`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text(record.date))) return void problems.push(`${where}: date must be YYYY-MM-DD`);
    if (!text(record.device) || !text(record.tester)) return void problems.push(`${where}: device and tester are required`);
    if (records.some((existing) => existing.id === id)) return void problems.push(`${where}: duplicate record`);
    const notes = text(record.notes);
    records.push({ id, result, date: text(record.date), device: text(record.device), tester: text(record.tester), ...(notes ? { notes } : {}) });
  });
  return { records, problems };
}
