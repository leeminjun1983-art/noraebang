import { describe, expect, it } from 'vitest';
import { nextBatch } from '../../apps/admin/src/lib/review-batch';

/**
 * The review run on the operator's device asks for the next batch of a country's queue. Videos it
 * passed over ("no verdict") stay in that queue and must not be played again in the same run.
 */
describe('next batch of the review queue [F-M14-13]', () => {
  const list = (ids: string[]) => ids.map((videoId) => ({ videoId }));
  const server = (ids: string[]) => {
    const asked: Array<[number, number]> = [];
    const fetchPage = (offset: number, limit: number) => {
      asked.push([offset, limit]);
      return Promise.resolve({ country: 'KR', total: ids.length, videos: list(ids.slice(offset, offset + limit)) });
    };
    return { asked, fetchPage };
  };

  it('leaves out passed-over videos by id, also when a new upload joined the top of the list', async () => {
    // a and b were passed over; "new" was uploaded meanwhile and is listed first.
    const { fetchPage } = server(['new', 'a', 'b', 'c', 'd']);
    const batch = await nextBatch(fetchPage, new Set(['a', 'b']), 3, 200);
    expect(batch.videos.map((video) => video.videoId)).toEqual(['new', 'c', 'd']);
    expect(batch.total).toBe(5);
  });

  it('reads further pages until the batch is full or the list ends', async () => {
    const ids = Array.from({ length: 7 }, (_, index) => `v${index}`);
    const { asked, fetchPage } = server(ids);
    const batch = await nextBatch(fetchPage, new Set(['v0', 'v1', 'v2']), 3, 2);
    expect(batch.videos.map((video) => video.videoId)).toEqual(['v3', 'v4', 'v5']);
    expect(asked).toEqual([[0, 2], [2, 2], [4, 2]]);
    const short = server(['x', 'y']);
    expect((await nextBatch(short.fetchPage, new Set(['x']), 3, 2)).videos).toEqual([{ videoId: 'y' }]);
  });

  it('asks for one batch from the top when nothing was passed over', async () => {
    const { asked, fetchPage } = server(['a', 'b', 'c']);
    expect((await nextBatch(fetchPage, new Set(), 2, 200)).videos).toEqual(list(['a', 'b']));
    expect(asked).toEqual([[0, 2]]);
  });
});
