import { describe, expect, it } from 'vitest';
import { canShareTab } from '../../apps/admin/src/lib/learn-capture';

describe('where a scan can be started (D-184) [F-M12-74]', () => {
  const share = { getDisplayMedia: () => Promise.reject(new Error('refused')) };
  it('a computer can share its tab; a phone or tablet cannot, also when it has the call', () => {
    expect(canShareTab({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36', mediaDevices: share })).toBe(true);
    expect(canShareTab({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0.0.0 Mobile Safari/537.36', mediaDevices: share })).toBe(false);
    expect(canShareTab({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0.0.0 Safari/537.36', mediaDevices: share })).toBe(false);
    // An iPad calls itself a Mac, but has no such call.
    expect(canShareTab({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', mediaDevices: {} })).toBe(false);
  });
});
