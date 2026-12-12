/**
 * M16 — automated QA: feature registry, result aggregation, deploy gate and report rendering.
 * Pure logic with no I/O; the runner scripts in /scripts do the file and process work.
 */
export * from './types';
export { DEVICE_CHECKS, EXTERNAL_CHECKS, FEATURES, MODULES, SCENARIOS, getModule, knownItemIds } from './registry';
export { extractSuspiciousTags, extractTags } from './tags';
export { collectPlaywright, collectVitest } from './collect';
export { evaluate, evaluateGate, type EvaluateInput, type GateInput } from './evaluate';
export { GATE_REASON_LABELS, parseDeviceRecords, renderDeviceTests, renderRequirements, renderTestReport, summarizeModules, type ModuleSummary } from './report';
