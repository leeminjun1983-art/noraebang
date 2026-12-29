import { describe, expect, it } from 'vitest';
import { AliasService } from './aliases';

describe('names of one singer read from the reviewed lists [F-M02-27]', () => {
  const db = { query: async () => [] } as never;
  const nextStep = () => new Promise((next) => setImmediate(next));

  it('a long list is read a few titles at a time, so that the server answers in between; then only what is new', async () => {
    let now = 0;
    const list = Array.from({ length: 1000 }, (_, i) => ({ videoId: `v${i}`, title: `노래${i} - 가수${i} [노래방]`, channelTitle: '' }));
    list.push({ videoId: 'a1', title: '[노래방] 좋은 밤 - 크러쉬(Crush)', channelTitle: '' }, { videoId: 'a2', title: '[노래방] 소파 - 크러쉬(Crush)', channelTitle: '' });
    const service = new AliasService({ db, now: () => now, reviewTitles: () => list });
    // The first question does not wait for all of them.
    expect(service.variants('크러쉬')).toEqual([]);
    let steps = 0;
    while (service.variants('크러쉬').length === 0 && steps < 100) {
      await nextStep();
      steps += 1;
    }
    expect(service.variants('크러쉬')).toEqual(['crush']);
    expect(steps).toBeGreaterThan(10);

    list.push({ videoId: 'b1', title: '[노래방] 기억 - 넬(NELL)', channelTitle: '' }, { videoId: 'b2', title: '[노래방] 청춘연가 - 넬(NELL)', channelTitle: '' });
    now += 11 * 60_000;
    // 1,002 titles are known: the two new ones are read at once.
    expect(service.variants('넬')).toEqual(['nell']);
    expect(service.variants('크러쉬')).toEqual(['crush']);
  });
});
