import { describe, expect, it } from 'vitest';
import { chartMatches, chartTitleKey, sameSinger } from './chart';

describe('popularity chart: which videos are a chart song [F-M14-14]', () => {
  it('a remark in brackets does not make another song', () => {
    expect(chartTitleKey('응급실(쾌걸춘향OST)')).toBe(chartTitleKey('응급실'));
    expect(chartTitleKey('연애의 조건 (Love Options)')).toBe('연애의조건');
    expect(chartTitleKey('(Intro)')).toBe('intro');
  });

  it('knows a singer by any of the names written, but not by a part of a name', () => {
    expect(sameSinger('WOODZ(조승연)', 'WOODZ')).toBe(true);
    expect(sameSinger('WOODZ(조승연)', '조승연')).toBe(true);
    expect(sameSinger('존박·곽진언', '존박, 곽진언')).toBe(true);
    expect(sameSinger('MC THE MAX', 'M.C The Max')).toBe(true);
    expect(sameSinger('이수', '이수영')).toBe(false);
    expect(sameSinger('크러쉬', 'Crush')).toBe(false);
    expect(sameSinger('크러쉬', 'Crush', (name) => (name === '크러쉬' ? ['crush'] : []))).toBe(true);
  });

  it('takes the singer of the chart, not another singer of the same title', () => {
    const song = { rank: 1, title: '눈사람', artist: '정승환' };
    expect(chartMatches(song, [{ artist: '정승환' }, { artist: '다른가수' }])).toEqual([{ artist: '정승환' }]);
    expect(chartMatches(song, [{ artist: '다른가수' }])).toEqual([]);
  });

  it('a singer whose name cannot be compared is not taken for the singer of the chart', () => {
    expect(chartMatches({ rank: 79, title: 'One Love', artist: 'MC THE MAX' }, [{ artist: '슈퍼주니어' }])).toEqual([]);
    expect(chartMatches({ rank: 92, title: 'Last Christmas', artist: 'Wham' }, [{ artist: '넥스트' }])).toEqual([]);
    expect(chartMatches({ rank: 1, title: '눈사람', artist: '크러쉬' }, [{ artist: 'Crush' }], (name) => (name === '크러쉬' ? ['crush'] : []))).toHaveLength(1);
  });
});
