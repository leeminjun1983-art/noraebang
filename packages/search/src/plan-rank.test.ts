import { AppError } from '@gk/shared-types';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_KEYWORD_PROFILES,
  SEARCH_ERRORS,
  contentTokens,
  defaultSearchRules,
  exclusionReason,
  keywordCountryForQuery,
  planQueries,
  profileFor,
  queryHasKaraokeMarker,
  isChangedTrack,
  mayBeSameSong,
  isSomebodySinging,
  rankVideos,
  CATALOG_MATCHES_MAX,
  runSearch,
  sanitizeQuery,
  scoreVideos,
  songFit,
  tierScore,
  type QueryPlanStep,
  type RawVideo,
  type StepFetcher,
} from './index';

const profiles = DEFAULT_KEYWORD_PROFILES;
const rules = defaultSearchRules();
const plan = (query: string, country: string | null, maxProviderCalls = 4) => planQueries({ query, country, profiles, rules: { maxProviderCalls } });
const queries = (steps: QueryPlanStep[]) => steps.map((step) => `${step.purpose}: ${step.query}`);

let counter = 0;
const raw = (title: string, extra: Partial<RawVideo> = {}): RawVideo => {
  counter += 1;
  return {
    videoId: `vid${String(counter).padStart(8, '0')}`,
    title,
    channelId: `UC${counter}`,
    channelTitle: 'Some channel',
    durationSec: 200,
    embeddable: true,
    blockedIn: null,
    allowedIn: null,
    viewCount: 100,
    live: false,
    ...extra,
  };
};
const context = (query: string, country: string | null = 'US', overrides = rules) => ({ query, country, profile: profileFor(country, profiles), rules: overrides });
const titlesOf = (videos: Array<{ title: string }>) => videos.map((video) => video.title);

describe('M02 query cleaning [F-M02-12]', () => {
  it('normalises spacing and width, limits the length and neutralises provider operators', () => {
    expect(sanitizeQuery('  아이유   좋은날 \n')).toBe('아이유 좋은날');
    expect(sanitizeQuery('ＡＢＣ　ｓｏｎｇ')).toBe('ABC song');
    expect(sanitizeQuery('rock | pop -live --remix')).toBe('rock pop live remix');
    expect(sanitizeQuery('a\u0000b\u001fc')).toBe('a b c');
    expect(sanitizeQuery('   ')).toBe('');
    expect(sanitizeQuery('-')).toBe('');
    expect(Array.from(sanitizeQuery('가'.repeat(300))).length).toBe(100);
  });
});

describe('M02 query plan per country [F-M02-04]', () => {
  it('adds the karaoke keyword of the user country, then searches the plain query', () => {
    expect(queries(plan('yesterday', 'KR'))).toEqual(['karaoke: yesterday 노래방', 'general: yesterday', 'karaoke: yesterday 반주', 'karaoke: yesterday karaoke']);
    expect(queries(plan('yesterday', 'JP', 2))).toEqual(['karaoke: yesterday カラオケ', 'general: yesterday']);
    expect(queries(plan('yesterday', 'US', 3))).toEqual(['karaoke: yesterday karaoke', 'general: yesterday', 'karaoke: yesterday instrumental']);
    expect(queries(plan('yesterday', null, 1))).toEqual(['karaoke: yesterday karaoke']);
    expect(queries(plan('yesterday', 'AR', 2))).toEqual(['karaoke: yesterday karaoke', 'general: yesterday']);
  });

  it('uses the keyword that fits the writing system of the query, wherever the user is', () => {
    expect(queries(plan('아리랑', 'US', 3))).toEqual(['karaoke: 아리랑 노래방', 'general: 아리랑', 'karaoke: 아리랑 karaoke']);
    expect(queries(plan('さくらさくら', 'KR', 3))).toEqual(['karaoke: さくらさくら カラオケ', 'general: さくらさくら', 'karaoke: さくらさくら 노래방']);
    expect(queries(plan('茉莉花', 'US', 1))).toEqual(['karaoke: 茉莉花 伴奏']);
    expect(queries(plan('津軽海峡', 'JP', 1))).toEqual(['karaoke: 津軽海峡 カラオケ']);
    expect(queries(plan('Калинка', 'DE', 1))).toEqual(['karaoke: Калинка караоке']);
    expect(keywordCountryForQuery('hello', profileFor('KR', profiles))).toBeNull();
    expect(keywordCountryForQuery('ลาวดวงเดือน', profileFor('US', profiles))).toBe('TH');
    expect(keywordCountryForQuery('طلع البدر', profileFor('US', profiles))).toBe('SA');
  });

  it('sends the query as typed when it already asks for karaoke', () => {
    expect(queries(plan('아리랑 노래방', 'US'))).toEqual(['karaoke: 아리랑 노래방']);
    expect(queries(plan('amazing grace KARAOKE', 'KR'))).toEqual(['karaoke: amazing grace KARAOKE']);
    expect(queryHasKaraokeMarker('lý cây bông beat', profiles)).toBe(true);
    expect(queryHasKaraokeMarker('mr blue sky', profiles)).toBe(false);
  });

  it('passes the search country on and never exceeds the allowed number of calls', () => {
    expect(plan('song', 'kr', 2).map((step) => step.regionCode)).toEqual(['KR', 'KR']);
    expect(plan('song', 'not-a-country', 2).map((step) => step.regionCode)).toEqual([null, null]);
    expect(plan('song', 'KR', 99)).toHaveLength(4);
    expect(plan('song', 'KR', 0)).toHaveLength(1);
    expect(plan('   ', 'KR')).toEqual([]);
  });

  it('follows the profiles the operator saved', () => {
    const custom = [{ country: 'KR', karaoke: ['코인노래방'], brands: [], lyrics: [], quickSearches: [] }];
    expect(queries(planQueries({ query: 'yesterday', country: 'KR', profiles: custom, rules: { maxProviderCalls: 4 } }))).toEqual(['karaoke: yesterday 코인노래방', 'general: yesterday']);
  });
});

describe('M02 ranking [F-M02-05]', () => {
  it('orders karaoke > trusted source > lyrics > official video > other', () => {
    const videos = [
      raw('Neon Skyline live at the park'),
      raw('Aurora Lane - Neon Skyline (Official Video)'),
      raw('Aurora Lane - Neon Skyline (Lyrics)'),
      raw('Aurora Lane - Neon Skyline', { channelTitle: 'KaraFun Sample' }),
      raw('Aurora Lane - Neon Skyline (Karaoke Version)'),
      raw('Aurora Lane - Neon Skyline (Karaoke Version)', { channelTitle: 'Sing King Sample' }),
    ];
    const ranked = scoreVideos(videos, context('neon skyline'));
    expect(ranked.map((entry) => `${entry.video.kind}${entry.video.trusted ? '+trusted' : ''}`)).toEqual(['karaoke+trusted', 'karaoke', 'other+trusted', 'lyrics', 'official_mv', 'other']);
    expect(ranked.map((entry) => entry.parts.tier)).toEqual([120, 100, 80, 55, 40, 10]);
    expect(tierScore('lyrics', true, rules)).toBe(80);
    expect(tierScore('karaoke', false, rules)).toBe(100);
  });

  it('combines the type with title match, artist match and regional fit', () => {
    const right = raw('별빛 정류장 - 하늘소리 (노래방 반주)');
    const otherArtist = raw('별빛 정류장 - 달무리 밴드 (노래방 반주)');
    const otherSong = raw('여름밤의 편지 - 하늘소리 (노래방 반주)');
    const ranked = scoreVideos([otherSong, otherArtist, right], context('하늘소리 별빛 정류장', 'KR'));
    expect(titlesOf(ranked.map((entry) => entry.video))).toEqual([right.title, otherArtist.title, otherSong.title]);
    expect(ranked[0]!.parts).toEqual({ tier: 100, title: 30, artist: 15, region: 6, verified: 0 });
    expect(ranked[1]!.parts).toMatchObject({ title: 20, artist: 0 });
    // Same performer, different song: the performer's name is not counted again as a title match.
    expect(ranked[2]!.parts).toMatchObject({ title: 0, artist: 15 });

    // The channel name counts as the performer only for official videos.
    const officialVideo = scoreVideos([raw('Neon Skyline (Official Video)', { channelTitle: 'Aurora Lane Official' })], context('aurora lane neon skyline'))[0]!;
    expect(officialVideo.parts).toMatchObject({ title: 30, artist: 15 });
    const karaokeChannel = scoreVideos([raw('Neon Skyline (Karaoke)', { channelTitle: 'Aurora Karaoke' })], context('aurora lane neon skyline'))[0]!;
    expect(karaokeChannel.parts.artist).toBe(0);

    // A query that is one name only counts as a title match, whichever way the title is written.
    const nameOnly = scoreVideos([raw('Neon Skyline - Aurora Lane (Karaoke)'), raw('Aurora Lane - Neon Skyline (Karaoke)')], context('neon skyline'));
    expect(nameOnly.map((entry) => entry.parts)).toEqual([{ tier: 100, title: 30, artist: 0, region: 6, verified: 0 }, { tier: 100, title: 30, artist: 0, region: 6, verified: 0 }]);

  });

  it('the video type weighs most by default; the operator can let the title match decide', () => {
    const videos = [raw('Amazing Grace (Lyrics)'), raw('Auld Lang Syne (Karaoke Version)')];
    expect(titlesOf(rankVideos(videos, context('amazing grace')))).toEqual(['Auld Lang Syne (Karaoke Version)', 'Amazing Grace (Lyrics)']);
    const titleFirst = { ...defaultSearchRules(), titleMatchWeight: 80 };
    expect(titlesOf(rankVideos(videos, context('amazing grace', 'US', titleFirst)))).toEqual(['Amazing Grace (Lyrics)', 'Auld Lang Syne (Karaoke Version)']);
    // Within one type the better match comes first.
    const sameType = [raw('Auld Lang Syne (Karaoke Version)'), raw('Amazing Grace (Karaoke Version)'), raw('Amazing Graze (Karaoke Version)')];
    expect(titlesOf(rankVideos(sameType, context('amazing grace')))).toEqual(['Amazing Grace (Karaoke Version)', 'Amazing Graze (Karaoke Version)', 'Auld Lang Syne (Karaoke Version)']);
  });

  it('prefers local karaoke sources of the user country', () => {
    const local = raw('[TJ노래방] Yesterday - The Beatles', { channelTitle: 'Karaoke channel' });
    const global = raw('The Beatles - Yesterday (Karaoke Version)', { channelTitle: 'Karaoke channel' });
    expect(titlesOf(rankVideos([global, local], context('yesterday', 'KR')))).toEqual([local.title, global.title]);
    expect(titlesOf(rankVideos([global, local], context('yesterday', 'US')))).toEqual([global.title, local.title]);
    const kr = scoreVideos([local], context('yesterday', 'KR'))[0]!;
    expect(kr.parts.region).toBe(10);
  });

  it('keeps results that share no word with the query (cross-language matches) [F-M02-02]', () => {
    const ranked = rankVideos([raw('아리랑 - 민요 (노래방 반주)'), raw('아리랑 [가사]')], context('arirang', 'US'));
    expect(titlesOf(ranked)).toEqual(['아리랑 - 민요 (노래방 반주)', '아리랑 [가사]']);
    expect(ranked[0]).toMatchObject({ kind: 'karaoke', songTitle: '아리랑', artist: '민요', trusted: false });
  });

  it('ignores karaoke words of the query when matching titles and keeps provider order for ties', () => {
    expect(contentTokens('아리랑 노래방', profileFor('KR', profiles))).toEqual(['아리랑']);
    expect(contentTokens('karaoke', profileFor('US', profiles))).toEqual(['karaoke']);
    const a = raw('Song A (Karaoke)');
    const b = raw('Song B (Karaoke)');
    expect(titlesOf(rankVideos([a, b], context('zzz')))).toEqual([a.title, b.title]);
    expect(titlesOf(rankVideos([b, a], context('zzz')))).toEqual([b.title, a.title]);
    expect(rankVideos([a, { ...a }], context('song'))).toHaveLength(1);
  });
});

describe('M02 ranking for a karaoke app: covers, live clips and videos about a song go back [F-M02-05]', () => {
  const songs = () => [
    raw('IU - Good Day (Official MV Teaser)', { channelTitle: 'IU Official' }),
    raw('IU - Good Day (Live at Seoul Concert)', { channelTitle: 'Fan Channel' }),
    raw('Good Day - IU [Behind the Scenes]', { channelTitle: 'IU Official' }),
    raw('IU - Good Day (Cover by Mina)', { channelTitle: 'Mina Covers' }),
    raw('IU - Good Day (Official MV)', { channelTitle: 'IU Official' }),
    raw('[노래방] 좋은날(Good Day) - 아이유 / Karaoke', { channelTitle: 'Karaoke Hits' }),
    raw('IU - Good Day (Lyrics)', { channelTitle: 'Lyrics Channel' }),
    raw('IU Good Day Dance Practice', { channelTitle: 'IU Official' }),
  ];

  it('orders: karaoke, lyrics, official video, then covers and live clips, then teasers, behind the scenes and dance practice', () => {
    expect(titlesOf(rankVideos(songs(), context('good day')))).toEqual([
      '[노래방] 좋은날(Good Day) - 아이유 / Karaoke',
      'IU - Good Day (Lyrics)',
      'IU - Good Day (Official MV)',
      'IU - Good Day (Live at Seoul Concert)',
      'IU - Good Day (Cover by Mina)',
      'IU - Good Day (Official MV Teaser)',
      'Good Day - IU [Behind the Scenes]',
      'IU Good Day Dance Practice',
    ]);
  });

  it('one search box: the singer, the song, or both in either order find the karaoke version first', () => {
    for (const query of ['IU', 'good day', 'IU good day', 'good day IU']) {
      expect(titlesOf(rankVideos(songs(), context(query)))[0], query).toBe('[노래방] 좋은날(Good Day) - 아이유 / Karaoke');
    }
  });

  it('what the person typed is not held against a video: with "live" live clips are not pushed back, with "cover" covers', () => {
    const live = titlesOf(rankVideos(songs(), context('IU good day live')));
    expect(live.indexOf('IU - Good Day (Live at Seoul Concert)')).toBeLessThan(live.indexOf('IU - Good Day (Official MV Teaser)'));
    // Not pushed back is not pushed forward: the official video still comes first.
    expect(live.indexOf('IU - Good Day (Official MV)')).toBeLessThan(live.indexOf('IU - Good Day (Live at Seoul Concert)'));
    const cover = titlesOf(rankVideos(songs(), context('good day cover')));
    expect(cover.indexOf('IU - Good Day (Cover by Mina)')).toBeLessThan(cover.indexOf('IU - Good Day (Live at Seoul Concert)'));
    expect(cover.indexOf('IU - Good Day (Cover by Mina)')).toBeLessThan(cover.indexOf('IU - Good Day (Official MV Teaser)'));
  });

  it('tells song names that only look like covers or live clips apart', () => {
    expect(songFit('Bruce Springsteen - Cover Me (Official Video)')).toBe(0);
    expect(songFit('Oasis - Live Forever (Official Video)')).toBe(0);
    expect(songFit('Behind Blue Eyes - The Who')).toBe(0);
    expect(songFit('【LIVE】ラブリーズン')).toBe(1);
    expect(songFit('아이유 좋은날 직캠')).toBe(1);
    expect(songFit('【歌ってみた】アンハッピーリフレイン')).toBe(1);
    expect(songFit('Song (Official Teaser)')).toBe(2);
    expect(songFit('Song (Official Teaser)', 'song teaser')).toBe(0);
  });
});

describe('M02 changed tracks and people singing go behind the ordinary track [F-M02-26]', () => {
  // The shapes of titles real searches put first on 2026-12-28.
  const ordinary = '[KY 금영노래방] 눈사람 - 정승환 (KY.49492)';
  const noMelody = '[TJ노래방 / 멜로디제거] 눈사람 - 정승환';
  const chorus = '눈사람 - 정승환 (코러스) 노래방';
  const lower = '눈사람 - 정승환 (#2키내림) 노래방 반주';
  const person = '눈사람 - 정승환 일반인 노래방 커버';
  const lyrics = '정승환 - 눈사람 [가사]';
  const other = '[KY 금영노래방] 이 바보야 - 정승환';
  const list = () => [lower, noMelody, person, chorus, lyrics, other, ordinary].map((title) => raw(title));

  it('the ordinary track, then the changed ones, then lyrics; a person singing after the songs; another song never gets before', () => {
    const played = { ...context('눈사람 정승환', 'KR'), playback: (video: { videoId: string }) => (video.videoId === melody.videoId ? ('ok' as const) : null) };
    const videos = list();
    const melody = videos[1]!;
    const titles = titlesOf(rankVideos(videos, played));
    expect(titles[0]).toBe(ordinary);
    expect(titles.slice(1, 4).sort()).toEqual([lower, noMelody, chorus].sort());
    expect(titles.indexOf(lyrics)).toBeGreaterThan(titles.indexOf(chorus));
    expect(titles.indexOf(other)).toBeGreaterThan(titles.indexOf(ordinary));
    expect(titles.at(-1)).toBe(person);
  });

  it('also when the ordinary track writes the singer in another script than the search, or puts the names the other way round', () => {
    // The titles behind the search "사랑한만큼 Tim" on 2026-12-28.
    const lowered = ['#2키내림 [TJ노래방] 사랑한만큼 - Tim / TJ Karaoke', '#3키내림 [TJ노래방] 사랑한만큼 - Tim / TJ Karaoke'];
    const plain = ['사랑한 만큼 - 팀 (TIM) (원키D) 여기MR / KPOP / Karaoke / Music / 노래방', '팀 - 사랑한 만큼 | 원곡노래방 Karaoke MR 가사'];
    const another = '사랑한 마음 - 다른가수 노래방';
    for (const country of ['KR', 'US']) {
      const titles = titlesOf(rankVideos([...lowered, another, ...plain].map((title) => raw(title)), { ...context('사랑한만큼 Tim', country), playback: () => null }));
      expect(titles.slice(0, 2).sort(), country).toEqual([...plain].sort());
      // Another song does not come before them for that.
      expect(titles.slice(2), country).toEqual([...lowered, another]);
    }
    const name = (songTitle: string, artist: string) => ({ songTitle, artist });
    expect(mayBeSameSong(name('눈사람', '정승환'), name('정승환', '눈사람 (Acoustic MR)'))).toBe(true);
    expect(mayBeSameSong(name('눈사람', '정승환'), name('눈사람', ''))).toBe(true);
    expect(mayBeSameSong(name('눈사람', '정승환'), name('눈사람', '다른가수'))).toBe(false);
    expect(mayBeSameSong(name('눈사람', '정승환'), name('이 바보야', '정승환'))).toBe(false);
  });

  it('what the search asks for is not held back', () => {
    const first = (query: string) => titlesOf(rankVideos([raw(ordinary), raw(noMelody), raw(lower)], { ...context(query, 'KR'), playback: () => null }));
    expect(isChangedTrack(noMelody, '눈사람 멜로디제거')).toBe(false);
    expect(isChangedTrack(noMelody, '눈사람 여자키')).toBe(true);
    expect(isChangedTrack(lower, '눈사람 -2키')).toBe(false);
    expect(isChangedTrack(lower, '눈사람 키')).toBe(false);
    expect(isChangedTrack('키스해줘 (-2키)', '키스해줘')).toBe(true);
    expect(first('눈사람 정승환 멜로디제거')[0]).toBe(noMelody);
    expect(isSomebodySinging(person, '눈사람 커버')).toBe(false);
  });

  it('a backing track is no person singing, whatever its title says', () => {
    expect(isSomebodySinging('Cover Me - Bruce Springsteen (Karaoke Version)')).toBe(false);
    expect(isSomebodySinging('[KY 금영노래방] 커버 - 가수 (KY.12345)')).toBe(false);
    expect(isSomebodySinging('Live Forever - Oasis (Karaoke)')).toBe(false);
  });
});

describe('M02 playback knowledge in the ranking [F-M02-14]', () => {
  it('lists channels known to refuse playback near the end as suspects, without the trusted mark, whatever their score', () => {
    const tj = raw('Neon Skyline - Aurora Lane (Karaoke)', { channelTitle: 'TJ노래방 TJ KARAOKE' });
    const ky = raw('Neon Skyline - Aurora Lane (Karaoke)', { channelTitle: '금영노래방 KY Karaoke' });
    const fan = raw('Neon Skyline - Aurora Lane (Instrumental)');
    const live = raw('Neon Skyline live clip');
    const ranked = scoreVideos([tj, ky, fan, live], context('neon skyline aurora lane', 'KR'));
    // Kumyoung is no longer on the default list (its videos played on a real phone, D-072): it ranks by score.
    expect(ranked.map((entry) => entry.video.videoId)).toEqual([ky.videoId, fan.videoId, live.videoId, tj.videoId]);
    expect(ranked[0]!.video.playback).toBeUndefined();
    // Only a suspect: embedding is allowed per video, so the video may still be tried.
    expect(ranked[3]!.video).toMatchObject({ playback: 'suspect', trusted: false });
    // A listed channel can be limited to countries.
    const limited = { ...rules, blockedChannels: [{ match: 'name' as const, value: 'TJ노래방', countries: ['KR'] }] };
    expect(scoreVideos([tj], context('neon skyline', 'US', limited))[0]!.video.playback).toBeUndefined();
    expect(scoreVideos([tj], context('neon skyline', 'KR', limited))[0]!.video.playback).toBe('suspect');
    // A video that was really refused comes after the suspects.
    const refused = raw('Neon Skyline - Aurora Lane (Karaoke)');
    const order = scoreVideos([refused, tj, fan], { ...context('neon skyline aurora lane', 'KR'), playback: (video) => (video.videoId === refused.videoId ? 'blocked' : null) });
    expect(order.map((entry) => entry.video.playback ?? 'unknown')).toEqual(['unknown', 'suspect', 'blocked']);
  });

  it('uses what real players reported: played videos get the bonus, refused ones go last, and a report beats the channel list', () => {
    const a = raw('Neon Skyline - Aurora Lane (Karaoke)');
    const b = raw('Neon Skyline - Aurora Lane (Karaoke)');
    const c = raw('Neon Skyline - Aurora Lane (Karaoke)', { channelTitle: 'TJ노래방' });
    const seen: Array<string | null> = [];
    const playback = (video: { videoId: string }, country: string | null) => {
      seen.push(country);
      return video.videoId === a.videoId ? ('blocked' as const) : video.videoId === b.videoId || video.videoId === c.videoId ? ('ok' as const) : null;
    };
    const ranked = scoreVideos([a, b, c], { ...context('neon skyline aurora lane', 'KR'), playback });
    expect(ranked.map((entry) => entry.video.videoId).slice(0, 2).sort()).toEqual([b.videoId, c.videoId].sort());
    expect(ranked[2]!.video).toMatchObject({ videoId: a.videoId, playback: 'blocked' });
    const played = ranked.find((entry) => entry.video.videoId === b.videoId)!;
    expect(played.parts.verified).toBe(rules.verifiedBonus);
    expect(played.score - ranked[2]!.score).toBe(rules.verifiedBonus);
    // The channel is on the "does not play" list, but a real player played this video.
    expect(ranked.find((entry) => entry.video.videoId === c.videoId)!.video.playback).toBe('ok');
    expect(new Set(seen)).toEqual(new Set(['KR']));
  });

  it('adds the matching videos of the reviewed channels to the provider results and ranks them together, at no extra call [F-M02-19]', async () => {
    const about = [raw('Moonlit Singer at the airport'), raw('Moonlit Singer interview')];
    const reviewed = [raw('Paper Lantern - Moonlit Singer (Karaoke)', { channelTitle: 'Karaoke Hits' }), raw('Glass River - Moonlit Singer (Karaoke)', { channelTitle: 'Karaoke Hits' })];
    const fetchStep: StepFetcher = vi.fn(async () => ({ videos: about, cached: false }));
    const outcome = await runSearch({ query: 'moonlit singer', country: 'US' }, { profiles, rules, fetchStep, catalog: () => [...reviewed, about[0]!] });
    expect(outcome.results.slice(0, 2).map((video) => video.kind)).toEqual(['karaoke', 'karaoke']);
    // The same video twice (from YouTube and the lists) is listed once.
    expect(outcome.results.filter((video) => video.videoId === about[0]!.videoId)).toHaveLength(1);
    expect(outcome.steps.length).toBe((fetchStep as ReturnType<typeof vi.fn>).mock.calls.length);
    // The lists only add: when they fail, the provider's results stand alone.
    const alone = await runSearch({ query: 'moonlit singer', country: 'US' }, { profiles, rules, fetchStep, catalog: () => { throw new Error('lists unavailable'); } });
    expect(alone.results.map((video) => video.videoId).sort()).toEqual(about.map((video) => video.videoId).sort());
    // At most CATALOG_MATCHES_MAX join one search.
    const many = Array.from({ length: CATALOG_MATCHES_MAX + 10 }, (_, index) => raw(`Song ${index} - Moonlit Singer (Karaoke)`, { channelTitle: 'Karaoke Hits' }));
    const capped = await runSearch({ query: 'moonlit singer', country: 'US', limit: 50 }, { profiles, rules: { ...rules, maxResults: 100 }, fetchStep: vi.fn(async () => ({ videos: [], cached: false })), catalog: () => many });
    expect(capped.results.length).toBeLessThanOrEqual(CATALOG_MATCHES_MAX);
  });

  it('does not count refused backing videos as "enough karaoke results"', async () => {
    const blockedOnly = [raw('Neon Skyline (Karaoke)', { channelTitle: 'TJ노래방' }), raw('Neon Skyline (Karaoke)', { channelTitle: 'TJ노래방' }), raw('Neon Skyline (Karaoke)', { channelTitle: 'TJ노래방' })];
    const fetchStep: StepFetcher = vi.fn(async (step) => ({ videos: step.purpose === 'karaoke' ? blockedOnly : [raw('Neon Skyline (Lyrics)')], cached: false }));
    const outcome = await runSearch({ query: 'neon skyline', country: 'KR' }, { profiles, rules: { ...rules, minKaraokeResults: 3 }, fetchStep });
    expect(outcome.steps.length).toBeGreaterThan(1);
    expect(outcome.results[0]!.kind).toBe('lyrics');
    expect(outcome.results.at(-1)!.playback).toBe('suspect');
  });
});

describe('M02 exclusion and operator rules [F-M02-06]', () => {
  const us = { country: 'US', rules };

  it('never lists videos that cannot be played here', () => {
    expect(exclusionReason(raw('x', { embeddable: false }), us)).toBe('not_embeddable');
    expect(exclusionReason(raw('x', { embeddable: null }), us)).toBeNull();
    expect(exclusionReason(raw('x', { live: true }), us)).toBe('live');
    expect(exclusionReason(raw('x', { blockedIn: ['US', 'DE'] }), us)).toBe('region_blocked');
    expect(exclusionReason(raw('x', { blockedIn: ['US'] }), { country: 'KR', rules })).toBeNull();
    expect(exclusionReason(raw('x', { allowedIn: ['JP'] }), us)).toBe('region_blocked');
    expect(exclusionReason(raw('x', { allowedIn: [] }), us)).toBe('region_blocked');
    // Without a known country nothing can be said about regional blocks.
    expect(exclusionReason(raw('x', { blockedIn: ['US'] }), { country: null, rules })).toBeNull();
  });

  it('applies length limits and the default exclusion keywords', () => {
    expect(exclusionReason(raw('x', { durationSec: 20 }), us)).toBe('duration');
    expect(exclusionReason(raw('x', { durationSec: 3 * 3600 }), us)).toBe('duration');
    expect(exclusionReason(raw('x', { durationSec: null }), us)).toBeNull();
    expect(exclusionReason(raw('Amazing Grace karaoke REACTION'), us)).toBe('keyword');
    expect(exclusionReason(raw('아리랑 노래방 리액션'), us)).toBe('keyword');
    expect(exclusionReason(raw('Chain Reactions (Karaoke)'), us)).toBe('keyword');
    expect(exclusionReason(raw('Overreaction Blues (Karaoke)'), us)).toBeNull();
    // A word the user searched for is not held against the result.
    expect(exclusionReason(raw('Chain Reaction (Karaoke)'), { ...us, query: 'chain reaction' })).toBeNull();
    expect(rankVideos([raw('Chain Reaction (Karaoke)')], context('chain reaction'))).toHaveLength(1);
    expect(rankVideos([raw('Chain Reaction (Karaoke)')], context('chain'))).toHaveLength(0);
  });

  it('follows exclusion rules and weights changed by the operator', () => {
    const custom = { ...defaultSearchRules(), excludeKeywords: ['cover'], excludeChannels: ['UCbad', 'Spam Karaoke'] };
    expect(exclusionReason(raw('Song (acoustic cover)'), { country: 'US', rules: custom })).toBe('keyword');
    expect(exclusionReason(raw('Song', { channelId: 'UCbad' }), { country: 'US', rules: custom })).toBe('channel');
    expect(exclusionReason(raw('Song', { channelTitle: 'SPAM karaoke 24/7' }), { country: 'US', rules: custom })).toBe('channel');
    expect(exclusionReason(raw('Song reaction'), { country: 'US', rules: custom })).toBeNull();

    const lyricsFirst = { ...defaultSearchRules(), kindWeights: { karaoke: 10, lyrics: 200, official_mv: 40, other: 5 } };
    const videos = [raw('Amazing Grace (Karaoke Version)'), raw('Amazing Grace (Lyrics)')];
    expect(rankVideos(videos, context('amazing grace')).map((video) => video.kind)).toEqual(['karaoke', 'lyrics']);
    expect(rankVideos(videos, context('amazing grace', 'US', lyricsFirst)).map((video) => video.kind)).toEqual(['lyrics', 'karaoke']);

    const trusted = { ...defaultSearchRules(), trustedChannels: [{ match: 'name' as const, value: 'Some channel', countries: [] }] };
    expect(rankVideos(videos, context('amazing grace', 'US', trusted)).every((video) => video.trusted)).toBe(true);
  });
});

describe('M02 search engine: calls, budget and failures [F-M02-07]', () => {
  const karaoke = (n: number) => Array.from({ length: n }, (_, i) => raw(`Amazing Grace (Karaoke Version) ${i}`));
  const deps = (fetchStep: StepFetcher, overrides = rules) => ({ profiles, rules: overrides, fetchStep });

  it('stops after the first call when enough karaoke videos were found (every call costs quota) [F-M02-10]', async () => {
    const fetchStep = vi.fn<StepFetcher>(async () => ({ videos: karaoke(4), cached: false }));
    const outcome = await runSearch({ query: ' amazing   grace ', country: 'us' }, deps(fetchStep));
    expect(fetchStep).toHaveBeenCalledTimes(1);
    expect(fetchStep.mock.calls[0]![0]).toEqual({ purpose: 'karaoke', query: 'amazing grace karaoke', regionCode: 'US' });
    expect(outcome).toMatchObject({ query: 'amazing grace', country: 'US', partial: false });
    expect(outcome.results).toHaveLength(4);
    expect(outcome.steps).toEqual([{ purpose: 'karaoke', query: 'amazing grace karaoke', cached: false, count: 4 }]);
  });

  it('adds the plain query when karaoke videos are scarce and merges without duplicates', async () => {
    const first = karaoke(1);
    const second = [first[0]!, raw('Amazing Grace (Lyrics)'), raw('Amazing Grace - official video', { channelTitle: 'Choir Official' })];
    const fetchStep = vi.fn<StepFetcher>(async (step) => ({ videos: step.purpose === 'karaoke' ? first : second, cached: step.purpose === 'general' }));
    const outcome = await runSearch({ query: 'amazing grace', country: 'US' }, deps(fetchStep));
    expect(fetchStep.mock.calls.map(([step]) => step.query)).toEqual(['amazing grace karaoke', 'amazing grace']);
    expect(outcome.results.map((video) => video.kind)).toEqual(['karaoke', 'lyrics', 'official_mv']);
    expect(outcome.steps.map((step) => step.cached)).toEqual([false, true]);
    expect(outcome.partial).toBe(false);
  });

  it('respects the result limit of the request and of the operator', async () => {
    const fetchStep: StepFetcher = async () => ({ videos: karaoke(30), cached: false });
    expect((await runSearch({ query: 'amazing grace', country: 'US' }, deps(fetchStep))).results).toHaveLength(20);
    expect((await runSearch({ query: 'amazing grace', country: 'US', limit: 5 }, deps(fetchStep))).results).toHaveLength(5);
    expect((await runSearch({ query: 'amazing grace', country: 'US', limit: 500 }, deps(fetchStep))).results).toHaveLength(20);
    expect((await runSearch({ query: 'amazing grace', country: 'US', limit: 500 }, deps(fetchStep, { ...rules, maxResults: 3 }))).results).toHaveLength(3);
  });

  it('rejects an empty query', async () => {
    const fetchStep = vi.fn<StepFetcher>();
    await expect(runSearch({ query: '  | - ', country: 'US' }, deps(fetchStep))).rejects.toMatchObject({ code: SEARCH_ERRORS.SEARCH_QUERY_INVALID, status: 400 });
    expect(fetchStep).not.toHaveBeenCalled();
  });

  it('reports an exhausted budget on the first call and returns partial results on a later one', async () => {
    await expect(runSearch({ query: 'song', country: 'US' }, deps(async () => 'budget'))).rejects.toMatchObject({ code: SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED, status: 503 });
    let calls = 0;
    const outcome = await runSearch(
      { query: 'amazing grace', country: 'US' },
      deps(async () => {
        calls += 1;
        return calls === 1 ? { videos: karaoke(2), cached: false } : 'budget';
      }),
    );
    expect(outcome.partial).toBe(true);
    expect(outcome.results).toHaveLength(2);
  });

  it('passes a provider failure on when nothing was found, and keeps earlier results otherwise', async () => {
    const boom = new AppError(SEARCH_ERRORS.SEARCH_PROVIDER_ERROR, 'down', { status: 502, retryable: true });
    await expect(runSearch({ query: 'song', country: 'US' }, deps(async () => Promise.reject(boom)))).rejects.toBe(boom);
    let calls = 0;
    const outcome = await runSearch(
      { query: 'amazing grace', country: 'US' },
      deps(async () => {
        calls += 1;
        if (calls > 1) throw boom;
        return { videos: karaoke(1), cached: false };
      }),
    );
    expect(outcome).toMatchObject({ partial: true });
    expect(outcome.results).toHaveLength(1);
  });

  it('does not count excluded videos as karaoke results', async () => {
    const blocked = karaoke(6).map((video) => ({ ...video, blockedIn: ['US'] }));
    const fetchStep = vi.fn<StepFetcher>(async (step) => ({ videos: step.purpose === 'karaoke' ? blocked : [raw('Amazing Grace (Lyrics)')], cached: false }));
    const outcome = await runSearch({ query: 'amazing grace', country: 'US' }, deps(fetchStep));
    expect(fetchStep).toHaveBeenCalledTimes(2);
    expect(outcome.results.map((video) => video.kind)).toEqual(['lyrics']);
  });
});
