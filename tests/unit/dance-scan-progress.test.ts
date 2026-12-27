import { describe, expect, it } from 'vitest';
import { scanProgress } from '../../apps/admin/src/lib/learn/progress';
import type { ScanRun } from '../../apps/admin/src/lib/learn/scan-log';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const run = (change: Partial<ScanRun>): ScanRun => ({ id: 1, songVideoId: 's', danceVideoId: 'd', title: '', songTitle: '', startedAt: '', updatedAt: '2026-12-27T11:59:40Z', result: 'running', score: null, reason: '', pass: 2, seconds: 65, scores: [], ...change });

describe('the scan as the live board tells it (D-197)', () => {
  it('[F-M12-86] says how far it is, and that something is wrong once it has been silent for long', () => {
    expect(scanProgress([run({})], NOW)).toEqual({ pass: 2, seconds: 65, agoSec: 20, silent: false });
    expect(scanProgress([run({ updatedAt: '2026-12-27T11:57:00Z' })], NOW)).toMatchObject({ agoSec: 180, silent: true });
    expect(scanProgress([run({ result: 'stored' }), run({})], NOW)).toBeNull();
    expect(scanProgress([], NOW)).toBeNull();
  });
});
