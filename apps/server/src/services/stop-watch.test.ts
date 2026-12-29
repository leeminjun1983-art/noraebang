import { describe, expect, it } from 'vitest';
import { watchStops } from './stop-watch';

describe('what keeps the server from answering, measured on the server itself (D-234) [M12]', () => {
  it('a stop is found with the function that made it, and one watching goes on at a time', async () => {
    function heavyReading(): number {
      const until = performance.now() + 500;
      let sum = 0;
      while (performance.now() < until) sum += Math.sqrt(sum + 1);
      return sum;
    }
    const watching = watchStops(1.2);
    setTimeout(heavyReading, 300);
    expect(await watchStops(1)).toBeNull();
    const report = (await watching)!;
    expect(report.stops).toHaveLength(1);
    const [stop] = report.stops;
    expect(stop!.ms).toBeGreaterThanOrEqual(400);
    expect(stop!.within[0]!.name).toContain('heavyReading');
    expect(stop!.within[0]!.ms).toBeGreaterThan(300);
    expect((await watchStops(0.2))!.stops).toEqual([]);
  });
});
