import { describe, expect, it } from 'vitest';
import { namePairs, nameScript, normalizeName } from './aliases';

describe("a singer's names in other scripts, read from titles [F-M02-20]", () => {
  it('reads the script of a name and its compared form', () => {
    expect(nameScript('크러쉬')).toBe('hangul');
    expect(nameScript('Crush')).toBe('latin');
    expect(nameScript('米津玄師')).toBe('cjk');
    expect(nameScript('Ёлка')).toBe('cyrillic');
    expect(nameScript('123')).toBeNull();
    expect(normalizeName(' Zion.T ')).toBe('zion t');
    expect(normalizeName('ＩＵ')).toBe('iu');
  });

  it('reads pairs from the artist part of karaoke and lyrics titles', () => {
    expect(namePairs('[멜로디제거] Sunset - 크러쉬(Crush) (KY.12345) / KY Karaoke')).toEqual([['크러쉬', 'Crush']]);
    expect(namePairs('Sofa - Crush(크러쉬) (KY.23456) / KY Karaoke')).toEqual([['Crush', '크러쉬']]);
    expect(namePairs('양화대교 - Zion.T,Crush(자이언티,크러쉬) (KY.34567)')).toEqual([['Zion.T', '자이언티'], ['Crush', '크러쉬']]);
    expect(namePairs('Kenshi Yonezu (米津玄師) - Lemon [Lyrics]')).toEqual([['Kenshi Yonezu', '米津玄師']]);
    // A karaoke catalogue writing the song and the singer again after a dash.
    expect(namePairs('밤편지 - 아이유(Through the Night - IU) (KY.49492)')).toContainEqual(['아이유', 'IU']);
  });

  it('reads no song-title translations, remarks, numbers or same-script pairs', () => {
    // "그냥(Just)" is a song title with its translation, not a singer.
    expect(namePairs('그냥(Just) - 정승환 (KY.12345)')).toEqual([]);
    expect(namePairs('Sunset - 크러쉬(Feat. 아이유) (KY.12345)')).toEqual([]);
    expect(namePairs('Sunset - 크러쉬(드라마 OST) (KY.12345)')).toEqual([]);
    expect(namePairs('Sunset - 크러쉬(KY.12345)')).toEqual([]);
    expect(namePairs('Sunset - Crush (Live)')).toEqual([]);
    expect(namePairs('Sunset - 크러쉬(크러시) (KY.12345)')).toEqual([]);
    expect(namePairs('Sunset - Crush')).toEqual([]);
  });
});
