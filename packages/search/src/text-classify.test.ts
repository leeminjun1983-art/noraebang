import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYWORD_PROFILES,
  DEFAULT_SEARCH_RULES,
  bigramCoverage,
  classifyVideo,
  containsKeyword,
  editDistance,
  isTrusted,
  matchTrustedChannel,
  parseSongInfo,
  profileFor,
  queryMatch,
  scriptsOf,
  tokenize,
} from './index';

const kr = profileFor('KR', DEFAULT_KEYWORD_PROFILES);
const jp = profileFor('JP', DEFAULT_KEYWORD_PROFILES);
const kind = (title: string, channelTitle = 'Some channel', profile = kr) => classifyVideo({ title, channelTitle }, profile);

describe('M02 text matching: typos and spacing [F-M02-03]', () => {
  it('splits words, also where Latin letters meet Korean / Japanese / Chinese text', () => {
    expect(tokenize('  IU(아이유) -  Good Day!! ')).toEqual(['iu', '아이유', 'good', 'day']);
    expect(tokenize('TJ노래방')).toEqual(['tj', '노래방']);
    expect(tokenize('卡拉OK伴奏')).toEqual(['卡拉', 'ok', '伴奏']);
    expect(tokenize('ＦＵＬＬ　ｗｉｄｔｈ')).toEqual(['full', 'width']);
    expect(tokenize('!!!')).toEqual([]);
  });

  it('recognises the writing systems of a query', () => {
    expect(scriptsOf('아리랑')).toEqual(['hangul']);
    expect(scriptsOf('さくら 桜')).toEqual(['kana', 'han']);
    expect(scriptsOf('Калинка')).toEqual(['cyrillic']);
    expect(scriptsOf('hello')).toEqual(['latin']);
    expect(scriptsOf('123')).toEqual([]);
  });

  it('computes a bounded edit distance', () => {
    expect(editDistance('amazing', 'amazing')).toBe(0);
    expect(editDistance('amazng', 'amazing', 2)).toBe(1);
    expect(editDistance('grace', 'grave', 2)).toBe(1);
    expect(editDistance('abc', 'xyzuvw', 2)).toBe(3);
  });

  it('finds a query whatever the spacing', () => {
    expect(queryMatch(tokenize('좋은날'), '아이유 - 좋은 날 (노래방)')).toBe(1);
    expect(queryMatch(tokenize('좋은 날'), '아이유 좋은날')).toBe(1);
    expect(queryMatch(tokenize('twinkletwinkle'), 'Twinkle Twinkle Little Star')).toBe(1);
    expect(queryMatch(tokenize('amazing grace'), 'AMAZING GRACE (Karaoke Version)')).toBe(1);
  });

  it('tolerates small typos but not different words', () => {
    expect(queryMatch(tokenize('amazng grace'), 'Amazing Grace')).toBeGreaterThanOrEqual(0.85);
    expect(queryMatch(tokenize('greensleves'), 'Greensleeves karaoke')).toBeGreaterThanOrEqual(0.7);
    expect(queryMatch(tokenize('아리량'), '아리랑 노래방')).toBeGreaterThan(0.5);
    expect(queryMatch(tokenize('さくらさくろ'), '【カラオケ】さくらさくら')).toBeGreaterThan(0.5);
    expect(queryMatch(tokenize('yesterday'), 'Tomorrow never knows')).toBe(0);
    expect(queryMatch(tokenize('도라지'), '아리랑 노래방')).toBe(0);
  });

  it('short Latin words must be whole words', () => {
    expect(queryMatch(tokenize('iu'), 'Sirius - live')).toBe(0);
    expect(queryMatch(tokenize('iu'), 'IU (아이유) - Good Day')).toBe(1);
    expect(containsKeyword(tokenize('Mr. Blue Sky'), 'mrbluesky', 'mr')).toBe(true);
    expect(containsKeyword(tokenize('Mrs Robinson'), 'mrsrobinson', 'mr')).toBe(false);
    expect(containsKeyword(tokenize('Sing along with me'), 'singalongwithme', 'sing along')).toBe(true);
    expect(containsKeyword(tokenize('along we sing'), 'alongwesing', 'sing along')).toBe(false);
    // Whole words (or their plural) in scripts that use spaces; parts of longer runs elsewhere.
    expect(containsKeyword(tokenize('Discovery'), 'discovery', 'cover')).toBe(false);
    expect(containsKeyword(tokenize('Best covers 2020'), 'bestcovers2020', 'cover')).toBe(true);
    expect(containsKeyword(tokenize('Instrumentals vol. 2'), 'instrumentalsvol2', 'instrumental')).toBe(true);
    expect(containsKeyword(tokenize('코인노래방 인기곡'), '코인노래방인기곡', '노래방')).toBe(true);
    expect(containsKeyword(tokenize('أغاني الكاريوكي'), 'أغانيالكاريوكي', 'كاريوكي')).toBe(true);
    expect(containsKeyword(tokenize('anything'), 'anything', '   ')).toBe(false);
  });

  it('measures character-pair overlap for text without spaces', () => {
    expect(bigramCoverage('아리랑', '진도아리랑')).toBe(1);
    expect(bigramCoverage('아리량', '아리랑')).toBe(0.5);
    expect(bigramCoverage('가', '나다')).toBe(0);
  });
});

describe('M02 video classification [F-M02-05]', () => {
  it('recognises karaoke / backing-track videos in many languages', () => {
    expect(kind('[TJ노래방] 좋은 날 - 아이유 / TJ Karaoke')).toBe('karaoke');
    expect(kind('아리랑 (반주)')).toBe('karaoke');
    expect(kind('【カラオケ】さくらさくら / 日本古謡')).toBe('karaoke');
    expect(kind('星空のメロディ (オフボーカル)')).toBe('karaoke');
    expect(kind('月光小巷 伴奏')).toBe('karaoke');
    expect(kind('茉莉花 KTV')).toBe('karaoke');
    expect(kind('Amazing Grace (Karaoke Version)')).toBe('karaoke');
    expect(kind('Amazing Grace - Instrumental')).toBe('karaoke');
    expect(kind('Auld Lang Syne | Sing Along')).toBe('karaoke');
    expect(kind('Калинка (Караоке)')).toBe('karaoke');
    expect(kind('Frère Jacques - Karaoké')).toBe('karaoke');
    expect(kind('Ciranda Cirandinha (Karaokê)')).toBe('karaoke');
  });

  it('a karaoke video that shows lyrics is still karaoke; lyrics and official videos are told apart', () => {
    expect(kind('Amazing Grace - Karaoke with Lyrics')).toBe('karaoke');
    expect(kind('Amazing Grace (Lyrics)')).toBe('lyrics');
    expect(kind('아리랑 [가사]')).toBe('lyrics');
    expect(kind('ソラノオト「星空のメロディ」歌詞付き', 'ch', jp)).toBe('lyrics');
    expect(kind('Cielito Lindo (Letra)')).toBe('lyrics');
    expect(kind('Aurora Lane - Neon Skyline (Official Video)')).toBe('official_mv');
    expect(kind("하늘소리 '별빛 정류장' Official MV")).toBe('official_mv');
    expect(kind('晴天乐队《月光小巷》官方MV')).toBe('official_mv');
    expect(kind('Neon Skyline', 'Aurora Lane Official')).toBe('official_mv');
    expect(kind('Neon Skyline', 'AuroraLaneVEVO')).toBe('official_mv');
    expect(kind('Neon Skyline', 'Aurora Lane - Topic')).toBe('official_mv');
    expect(kind('Neon Skyline live at the park')).toBe('other');
  });

  it('ambiguous words alone do not make a video karaoke', () => {
    expect(kind('Mr. Blue Sky')).toBe('other');
    expect(kind('Instagram')).toBe('other');
    expect(kind('Minus the Bear - live')).toBe('other');
    // …but a country profile can add its own local word.
    const vn = profileFor('VN', DEFAULT_KEYWORD_PROFILES);
    expect(kind('Lý Cây Bông beat', 'ch', vn)).toBe('karaoke');
    expect(kind('Lý Cây Bông beat', 'ch', kr)).toBe('other');
  });

  it('matches trusted karaoke sources by channel id or by channel name', () => {
    const rules = { trustedChannels: [{ match: 'id' as const, value: 'UC123', countries: [] }, { match: 'name' as const, value: 'Sample Karaoke', countries: ['US'] }] };
    expect(isTrusted({ channelId: 'UC123', channelTitle: 'whatever' }, rules)).toBe(true);
    expect(isTrusted({ channelId: 'UC999', channelTitle: 'SAMPLE  KARAOKE Studio' }, rules)).toBe(true);
    expect(isTrusted({ channelId: 'UC999', channelTitle: 'Other' }, rules)).toBe(false);
    expect(matchTrustedChannel({ channelId: 'x', channelTitle: 'JOYSOUND CHANNEL' }, DEFAULT_SEARCH_RULES.trustedChannels)?.countries).toEqual(['JP']);
    // Channels found to refuse playback on other websites are not "trusted" any more: they are in the blocked list.
    expect(matchTrustedChannel({ channelId: 'x', channelTitle: 'TJ노래방 TJ KARAOKE' }, DEFAULT_SEARCH_RULES.trustedChannels)).toBeNull();
    expect(matchTrustedChannel({ channelId: 'x', channelTitle: 'TJ노래방 TJ KARAOKE' }, DEFAULT_SEARCH_RULES.blockedChannels)).not.toBeNull();
    expect(matchTrustedChannel({ channelId: 'x', channelTitle: 'x' }, [{ match: 'name', value: '   ', countries: [] }])).toBeNull();
  });

  it('guesses song title and artist from common title layouts', () => {
    expect(parseSongInfo('[TJ노래방] 좋은 날 - 아이유 / TJ Karaoke')).toEqual({ songTitle: '좋은 날', artist: '아이유' });
    expect(parseSongInfo('Aurora Lane - Neon Skyline (Karaoke Version)')).toEqual({ songTitle: 'Neon Skyline', artist: 'Aurora Lane' });
    expect(parseSongInfo('Aurora Lane - Neon Skyline (Official Video) [4K]')).toEqual({ songTitle: 'Neon Skyline', artist: 'Aurora Lane' });
    expect(parseSongInfo('【カラオケ】さくらさくら / 日本古謡')).toEqual({ songTitle: 'さくらさくら', artist: '日本古謡' });
    expect(parseSongInfo('ソラノオト「星空のメロディ」歌詞付き')).toEqual({ songTitle: '星空のメロディ', artist: 'ソラノオト' });
    expect(parseSongInfo('아리랑 (노래방 반주)')).toEqual({ songTitle: '아리랑', artist: '' });
    expect(parseSongInfo('Live Forever - Video Games')).toEqual({ songTitle: 'Video Games', artist: 'Live Forever' });
    expect(parseSongInfo('(Karaoke)')).toEqual({ songTitle: '', artist: '' });
    expect(parseSongInfo('x'.repeat(500)).songTitle.length).toBe(200);
  });
});

describe('M02 keyword profiles [F-M02-04]', () => {
  it('has a profile for the countries named in the work order and falls back safely', () => {
    expect(kr.karaoke).toEqual(expect.arrayContaining(['노래방', '반주', 'karaoke']));
    expect(kr.brands).toEqual(['TJ', 'KY']);
    expect(jp.karaoke[0]).toBe('カラオケ');
    expect(jp.brands).toEqual(['JOYSOUND', 'DAM']);
    expect(profileFor('US', DEFAULT_KEYWORD_PROFILES).karaoke).toEqual(['karaoke', 'instrumental', 'sing along']);
    expect(profileFor('AR', DEFAULT_KEYWORD_PROFILES).country).toBe('MX');
    expect(profileFor('zz', DEFAULT_KEYWORD_PROFILES).country).toBe('DEFAULT');
    expect(profileFor(null, []).country).toBe('DEFAULT');
  });

  it('every built-in profile has karaoke keywords and unique country codes', () => {
    const codes = DEFAULT_KEYWORD_PROFILES.map((profile) => profile.country);
    expect(new Set(codes).size).toBe(codes.length);
    for (const profile of DEFAULT_KEYWORD_PROFILES) expect(profile.karaoke.length, profile.country).toBeGreaterThan(0);
  });
});
