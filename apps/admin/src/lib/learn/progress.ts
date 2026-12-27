import type { ScanRun } from './scan-log';

/** A scan tells how far it is every half minute: silent for three times as long, something is wrong. */
const SILENT_SEC = 90;

/** D-197 — how far the scan is that runs now, and whether it still moves; null when none runs. `scans`: newest first. */
export function scanProgress(scans: readonly ScanRun[], now = Date.now()): { pass: number; seconds: number; agoSec: number; silent: boolean } | null {
  const run = scans[0];
  if (run?.result !== 'running') return null;
  const agoSec = Math.max(0, Math.round((now - Date.parse(run.updatedAt)) / 1000));
  return { pass: run.pass, seconds: run.seconds, agoSec, silent: agoSec > SILENT_SEC };
}
