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

  it('two scripts that cannot be compared: only a longer title with a single singer counts', () => {
    const long = { rank: 1, title: '꿈꾸던 어른이 되었나요?', artist: '머무르' };
    expect(chartMatches(long, [{ artist: 'Meomureu' }])).toHaveLength(1);
    expect(chartMatches(long, [{ artist: 'Meomureu' }, { artist: 'Someone' }])).toEqual([]);
    expect(chartMatches({ ...long, title: '응급실' }, [{ artist: 'izi' }])).toEqual([]);
  });
});
