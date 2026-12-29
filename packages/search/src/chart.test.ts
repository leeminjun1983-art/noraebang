import { describe, expect, it } from 'vitest';
import { chartTitleKey } from './chart';

describe('popularity chart: the mark a chart song is stored by [F-M14-14]', () => {
  it('a remark in brackets does not make another song', () => {
    expect(chartTitleKey('응급실(쾌걸춘향OST)')).toBe(chartTitleKey('응급실'));
    expect(chartTitleKey('연애의 조건 (Love Options)')).toBe('연애의조건');
    expect(chartTitleKey('(Intro)')).toBe('intro');
  });
});
