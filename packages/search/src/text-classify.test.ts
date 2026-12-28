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
  isKaraokeNotice,
  isNotASong,
  popularSongs,
  isShortsPiece,
  parseSongInfo,
  quickSearchProfile,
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

  it('[F-M12-95] what the maker of the karaoke video writes behind a name is not part of it (D-206)', () => {
    const read = (title: string, channel: string) => Object.values(parseSongInfo(title, channel)).join(' | ');
    expect(read('Neon Skyline - LANE (레인) (고퀄리티 MRㅣ멜로디 포함 | 가사 Kor+Rom) 싱잇 노래방, Singit Karaoke', '싱잇 Singit')).toBe('Neon Skyline | LANE (레인)');
    expect(read('Neon Skyline - LANE (레인) (원키Gm) 여기MR / Karaoke / Music / 노래방', '여기MR 노래방 Karaoke music')).toBe('Neon Skyline | LANE (레인)');
    expect(read('오로라 (AURORA) - 네온 불빛 (Neon Light) 노래방/Karaoke/Instrumental with bg vocals', 'Somebody')).toBe('오로라 (AURORA) | 네온 불빛 (Neon Light)');
    expect(read("Skyline - Neon Lane 'A & B' [Karaoke / Instrumental] By Music", 'By Music')).toBe("Neon Lane 'A & B' | Skyline");
    expect(read('[고음질 MR] 네온 불빛(Neon) - 오로라 (KY.12345) / KY Karaoke', '금영 노래방')).toBe('네온 불빛(Neon) | 오로라');
    expect(read('긴 밤(Long Night) (Feat.오로라(Aurora)) - Lane (KY.12345) / KY Karaoke', '금영 노래방')).toBe('긴 밤(Long Night) | Lane');
    expect(read('오로라(AURORA) - "Neon U" ( karaoke/lyrics )', 'Somebody')).toBe('"Neon U" | 오로라(AURORA)'.replaceAll('"', ''));
    // Names that only look like it stay whole.
    expect(read('[TJ노래방] Mr. Mr. - 오로라 / TJ Karaoke', 'TJ')).toBe('Mr. Mr. | 오로라');
    expect(read('[TJ노래방] 노래방에서 - 오로라 / TJ Karaoke', 'TJ')).toBe('노래방에서 | 오로라');
    expect(read('Aurora Lane - By Music', 'Aurora Lane')).toBe('By Music | Aurora Lane');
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

  // Titles seen in the popular charts of KR, JP and US on 2026-12-15.
  it('an auto-generated "Artist - Topic" channel names the singer; the title is the whole song name', () => {
    expect(parseSongInfo('Pastel', 'LEE MU JIN - Topic')).toEqual({ songTitle: 'Pastel', artist: 'LEE MU JIN' });
    expect(parseSongInfo('OK OK OK (Feat. ZICO)', 'Sik-K - Topic')).toEqual({ songTitle: 'OK OK OK', artist: 'Sik-K' });
    expect(parseSongInfo('春が灯り - When Spring Glows', 'Kenshi Yonezu - Topic')).toEqual({ songTitle: '春が灯り - When Spring Glows', artist: 'Kenshi Yonezu' });
  });

  it('the part that names the channel is the singer, on either side', () => {
    expect(parseSongInfo('Sazón - Dany Ome y Kevincito El 13 (Video Oficial)', 'Dany Ome & Kevincito El 13')).toEqual({ songTitle: 'Sazón', artist: 'Dany Ome y Kevincito El 13' });
    expect(parseSongInfo('【LIVE】ラブリーズン / #原因は自分にある。', '原因は自分にある。Official')).toEqual({ songTitle: 'ラブリーズン', artist: '原因は自分にある。' });
    expect(parseSongInfo('LNMLDM - Hades66 (Official Video)', 'Hades 66')).toEqual({ songTitle: 'LNMLDM', artist: 'Hades66' });
    expect(parseSongInfo('JYT - Which One (Official Music Video)', 'JYTVEVO')).toEqual({ songTitle: 'Which One', artist: 'JYT' });
    // No part names the channel: "artist - song" as before.
    expect(parseSongInfo('NoCap - Close The Curtains', 'Some Label')).toEqual({ songTitle: 'Close The Curtains', artist: 'NoCap' });
    // Karaoke channels keep "song - singer", whatever the channel is called.
    expect(parseSongInfo('밤 편지 - 아이유 (KY.49492) / KY Karaoke', '금영 노래방 공식 유튜브 채널')).toEqual({ songTitle: '밤 편지', artist: '아이유' });
  });

  // Titles of Japanese karaoke channels read on 2026-12-16 (D-088).
  it('Japanese karaoke titles: "曲/歌手" without spaces, key and guide remarks, trailing search words and hashtags', () => {
    expect(parseSongInfo('【カラオケ】雨/三善英史', 'カラオケ歌っちゃ王')).toEqual({ songTitle: '雨', artist: '三善英史' });
    expect(parseSongInfo('【ガイドなし】雨/三善英史【カラオケ】', 'カラオケ歌っちゃ王')).toEqual({ songTitle: '雨', artist: '三善英史' });
    expect(parseSongInfo('【カラオケ】MY TIME TO SHINE/DREAMS COME TRUE #shorts', 'カラオケ歌っちゃ王')).toEqual({ songTitle: 'MY TIME TO SHINE', artist: 'DREAMS COME TRUE' });
    expect(parseSongInfo('【カラオケ】大阪LOVER/DREAMS COME TRUE【音程バー付】', 'UtaKara')).toEqual({ songTitle: '大阪LOVER', artist: 'DREAMS COME TRUE' });
    expect(parseSongInfo('【女性キー(+4)】雫 - スキマスイッチ【生音風カラオケ・オフボーカル】', '生音風カラオケ屋')).toEqual({ songTitle: '雫', artist: 'スキマスイッチ' });
    expect(parseSongInfo('カラオケ♬【原曲キー±8】あの子コンプレックス - ＝LOVE 【ガイドメロディなし】 インスト, 歌詞 ふりがな キー変更, キー上げ, 女性キー, 男性キー', 'EdKara')).toEqual({ songTitle: 'あの子コンプレックス', artist: '=LOVE' });
    expect(parseSongInfo('カラオケ♬ Preserved Roses - T.M.Revolution×水樹奈々 【ガイドメロディ付】 インスト, BGM, 歌詞 ふりがな 革命機ヴァルヴレイヴ', 'EdKara')).toEqual({ songTitle: 'Preserved Roses', artist: 'T.M.Revolution×水樹奈々' });
    // More than one slash, or no karaoke title: left whole.
    expect(parseSongInfo('【カラオケ】Fate/stay night/Unlimited', 'カラオケ歌っちゃ王')).toEqual({ songTitle: 'Fate/stay night/Unlimited', artist: '' });
    expect(parseSongInfo('Either/Or', 'Some Label')).toEqual({ songTitle: 'Either/Or', artist: '' });
    expect(parseSongInfo('Neon Skyline #shorts', 'Some Label').songTitle).toBe('Neon Skyline #shorts');
  });

  it('a show or tour after the song is not the song name', () => {
    expect(parseSongInfo('BE:FIRST / Missing -from 読売テレビ「ベストヒット歌謡祭2026」-', 'BE:FIRST Official')).toEqual({ songTitle: 'Missing', artist: 'BE:FIRST' });
    expect(parseSongInfo('back number - ヒロイン / from『“Grateful Yesterdays Tour 2026 asia” at Taipei Arena』', 'back number')).toEqual({ songTitle: 'ヒロイン', artist: 'back number' });
    expect(parseSongInfo('BE:FIRST / Dance on Christmas -Music Video-', 'BE:FIRST Official')).toEqual({ songTitle: 'Dance on Christmas', artist: 'BE:FIRST' });
  });
});

describe('M02 start screen lists [F-M02-09]', () => {
  it('tells videos about a song apart from the song', () => {
    for (const title of ['머무르 - 꿈꾸던 어른이 되었나요? 원곡자 등장?! 노래 한 소절에 난리 난 주변 반응ㄷㄷ', 'HANA / Special Dance Break', 'Song (Official Teaser)', '[MV 비하인드] 노래', 'Dance Practice | Song', '新曲 予告編']) {
      expect(isNotASong(title), title).toBe(true);
    }
    for (const title of ['ビビデバ / THE FIRST TAKE', 'LA NOCHE PERFECTA (LIVE SESSION)', '【歌ってみた】アンハッピーリフレイン', 'Behind Blue Eyes', '예고 없이', 'Love TWO']) {
      expect(isNotASong(title), title).toBe(false);
    }
  });

  it('picks the quick searches by screen language, keeping the country list in that language', () => {
    expect(quickSearchProfile('US', 'ko', DEFAULT_KEYWORD_PROFILES).country).toBe('KR');
    expect(quickSearchProfile('KR', 'en', DEFAULT_KEYWORD_PROFILES).country).toBe('DEFAULT');
    expect(quickSearchProfile('MX', 'es', DEFAULT_KEYWORD_PROFILES).country).toBe('MX');
    expect(quickSearchProfile('AR', 'es', DEFAULT_KEYWORD_PROFILES).country).toBe('MX');
    expect(quickSearchProfile('US', 'es', DEFAULT_KEYWORD_PROFILES).country).toBe('ES');
    expect(quickSearchProfile('IN', 'en', DEFAULT_KEYWORD_PROFILES).country).toBe('IN');
    expect(quickSearchProfile('IL', 'he', DEFAULT_KEYWORD_PROFILES).country).toBe('DEFAULT');
    expect(quickSearchProfile('KR', null, DEFAULT_KEYWORD_PROFILES).country).toBe('KR');
    // A profile the operator added for a country whose language is not known here is kept.
    const custom = [...DEFAULT_KEYWORD_PROFILES, { country: 'PL', karaoke: ['karaoke'], brands: [], lyrics: [], quickSearches: ['disco polo'] }];
    expect(quickSearchProfile('PL', 'en', custom).country).toBe('PL');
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

describe('what a karaoke channel posts beside its songs', () => {
  // Titles as YouTube had them on 2026-12-27.
  it('[F-M02-22] contests, prize draws and announcements are told from songs', () => {
    for (const title of [
      '🤍금영노래방 챌린지 : DK를 이겨라🤍',
      '금영노래방 챌린지 : DK를 이겨라ㅣ참여방법 안내🤍',
      '채로 - DK(디셈버)ㅣ금영노래방 챌린지 맛보기🤍',
      'DK랑 노래방 갈 사람🤟',
      '[TJ노래방 이벤트] 좋은건 친구와 함께! 🧡SNS 공유 이벤트🧡',
      '[유튜브 TJ노래방 당첨자 발표] 🧡5억뷰 돌파🧡이벤트 당첨자 발표',
      '[공지사항] "노래방레전드" 서비스 종료 안내😭',
    ])
      expect(isKaraokeNotice(title), title).toBe(true);
  });

  it('[F-M02-22] a song stays one, whatever words its name shares with them', () => {
    for (const title of [
      '채로 - DK(디셈버) (KY.52094) / KY KARAOKE',
      '노래방 챌린지 - 가수 (KY.12345) / KY KARAOKE',
      '[TJ노래방] 갈사람 - 진성 / TJ Karaoke',
      '[JW노래방] 갈사람/ 진성 / JW Karaoke',
      '[TJ노래방] 이벤트 - 가수 / TJ Karaoke',
      '[TJ노래방] 챌린지 - 가수 / TJ Karaoke',
      '[TJ노래방] 공지사항 - 가수 / TJ Karaoke',
      '채로 - DK 노래방 MR #금영노래방챌린지',
      '장범준 - 노래방에서 [가사/Lyrics]',
    ])
      expect(isKaraokeNotice(title), title).toBe(false);
  });

  it('[F-M02-22] a piece for the shorts feed is told by its tag and its length together', () => {
    expect(isShortsPiece({ title: '【カラオケ】アドレナ/YOASOBI #shorts', durationSec: 59 })).toBe(true);
    expect(isShortsPiece({ title: '[금영노래방] #ATEEZ #챌린지 #숏폼 #쇼츠', durationSec: 46 })).toBe(true);
    expect(isShortsPiece({ title: '곰 세 마리 - 동요 노래방', durationSec: 50 })).toBe(false);
    expect(isShortsPiece({ title: '밤편지 노래방 #shorts', durationSec: 250 })).toBe(false);
    expect(isShortsPiece({ title: '밤편지 노래방 #shorts', durationSec: null })).toBe(false);
  });
});

describe("the songs of a country's music chart (D-204) [F-M02-24]", () => {
  const song = (title: string, durationSec: number | null = 200) => ({ title, durationSec });
  // Titles of the charts of 2026-12-28.
  const SONGS = [
    '米津玄師 - 春が灯り　Kenshi Yonezu - Harugatomori', '超特急 × DISH// 「MECHA KUCHA」Music Video', 'gareth.t - 心動一半 (official video)', 'BADMIXY - Waiting For (Official MV)',
    'SON TUNG M-TP | SUPERCAR | OFFICIAL MUSIC VIDEO', 'Na Hora de Amar / Lábios Divididos', 'Olivia Dean - Alive', '별빛 정류장 - 달무리 밴드',
  ];
  const OTHERS = [
    song('A MAIOR RESENHA DAS AMÉRICAS AO VIVO | VERÃO AGROPLAY & RESENHA DOS AMIGOS!', 613), song('Destino / Dependente / Sonho - Natanzinho Lima - NA LIGA DO BREGA', 366),
    song('sica - 2026串燒歌曲Medley 【穿波鞋的惡魔 / 仙女座事故】', 300), song('500K NHẠC LỘN XỘN SIÊU PEAK: Thương Nhau Đến Thế x Mưa Đợi Chờ ♫ Mike Remix'), song('CHẤN ĐỘNG! Ông Lão U70 Hát Đám Cưới – Bước Vào Đường Yêu'),
    song('Suchmos - "MINT" with Fujii Kaze The Blow Your Mind TOUR 2026'), song('【期間限定公開】M!LK – ザッツ！超常 (from CDTVライブ！ライブ！)'), song('เด๋อ - โจอี้ ภูวศิษฐ์ [Orchestra Live Session]'),
    song('Where Have You Been (Slowed)', 69), song('古巨基 Leo Ku《勁金K歌》[Studio Version]', 722), song('Some Song', 40), song('Sample Band - Yesterday (Official Teaser)'),
  ];

  it('leaves out concerts, medleys, remixes and shows, and keeps the order of the chart', () => {
    const list = [...OTHERS.slice(0, 6), ...SONGS.map((title) => song(title)), ...OTHERS.slice(6), song('Length unknown', null)];
    expect(popularSongs(list).map((video) => video.title)).toEqual([...SONGS, 'Length unknown']);
  });

  it('fills a list with hardly any songs up to five, with stages and mixes but never with teasers', () => {
    const list = [...OTHERS, song(SONGS[0]!)];
    expect(popularSongs(list).map((video) => video.title)).toEqual([SONGS[0], ...OTHERS.slice(0, 4).map((video) => video.title)]);
    expect(popularSongs([song('Sample Band - Yesterday (Official Teaser)')])).toEqual([]);
  });
});
