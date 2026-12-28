import { describe, expect, it } from 'vitest';
import type { Db } from '../../apps/server/src/db';
import { ApiUsageService } from '../../apps/server/src/services/api-usage';

describe('counting the calls of the video provider', () => {
  it('a call whose row is still being written is in the list', async () => {
    const rows: Array<{ endpoint: string; calls: number }> = [];
    const db = {
      query: async (sql: string, values: unknown[]) => {
        if (!sql.startsWith('INSERT')) return [...rows];
        // A slow database: the row is there a moment later.
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (sql.startsWith('INSERT INTO api_usage (')) rows.push({ endpoint: String(values[2]), calls: 1 });
        return [];
      },
    } as unknown as Db;
    const usage = new ApiUsageService(db);
    void usage.record('youtube', 'search.list', 100, true);
    expect(await usage.list(1)).toEqual([{ endpoint: 'search.list', calls: 1 }]);
  });
});
