import { describe, expect, it } from 'vitest';
import { choseongOf, isChoseongQuery, rankSuggestions, suggestKey, suggestMatch } from './suggest';

describe('[F-M02-13] search suggestions while typing', () => {
  it('ignores spacing, case and punctuation', () => {
    expect(suggestKey('눈이  오잖아 (Feat. 헤이즈)')).toBe('눈이오잖아feat헤이즈');
    expect(suggestMatch('눈이오', '눈이 오잖아')).toBe(4);
    expect(suggestMatch('HYPE', 'Hype Boy')).toBe(4);
  });

  it('matches the start of any word and text inside a word', () => {
    expect(suggestMatch('boy', 'Hype Boy')).toBe(3);
    expect(suggestMatch('오잖아', '이무진 눈이 오잖아')).toBe(3);
    expect(suggestMatch('잖아', '눈이 오잖아')).toBe(2);
    expect(suggestMatch('비가', '눈이 오잖아')).toBe(0);
  });

  it('matches Hangul initial consonants', () => {
    expect(choseongOf('눈이 오잖아')).toBe('ㄴㅇㅇㅈㅇ');
    expect(isChoseongQuery('ㄴㅇㅇ')).toBe(true);
    expect(isChoseongQuery('눈ㅇ')).toBe(false);
    expect(suggestMatch('ㄴㅇㅇㅈ', '눈이 오잖아')).toBe(4);
    expect(suggestMatch('ㅇㅈㅇ', '눈이 오잖아')).toBe(1);
    expect(suggestMatch('ㅂㅂ', '눈이 오잖아')).toBe(0);
  });

  it('matches a syllable that is still being typed', () => {
    // "눈" typed so far while aiming for "누나": the final consonant moves on to the next syllable.
    expect(suggestMatch('눈', '누나')).toBe(4);
    // "오잖" → "오잖아", and "신호ㄷ" composed as "신홛"… the common case: last syllable gains a final consonant.
    expect(suggestMatch('눈이 오자', '눈이 오잖아')).toBe(4);
    expect(suggestMatch('신호드', '신호등')).toBe(4);
    expect(suggestMatch('신호두', '신호등')).toBe(0);
  });

  it('orders by match quality, then weight, then length, without repeats', () => {
    const candidates = [
      { text: '이무진 눈이 오잖아', weight: 9 },
      { text: '눈이 오잖아', weight: 2 },
      { text: '눈이오잖아', weight: 5 },
      { text: '눈의 꽃', weight: 1 },
      { text: '첫눈', weight: 50 },
      { text: '신호등', weight: 99 },
    ];
    expect(rankSuggestions('눈', candidates)).toEqual(['눈이오잖아', '눈의 꽃', '이무진 눈이 오잖아', '첫눈']);
    expect(rankSuggestions('눈', candidates, 2)).toEqual(['눈이오잖아', '눈의 꽃']);
  });

  it('offers nothing for empty text and never repeats what was typed', () => {
    expect(rankSuggestions('  ', [{ text: '신호등' }])).toEqual([]);
    expect(rankSuggestions('신호등', [{ text: '신호등' }, { text: '신호등 이무진' }])).toEqual(['신호등 이무진']);
  });
});
