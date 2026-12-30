import { describe, expect, it } from 'vitest';
import { danceLengthFit, lengthGap, DANCE_VIDEO_CANDIDATES, cameraRank, danceInboxSkip, danceTitle, duetTitle, groupTitle, mirroredTitle, danceSoloQuery, danceVideoQuery, musicVideoQuery, ownSteps, partialTitle, pickDanceVideos, pickMusicVideos, sameUpload, soloTitle } from './dance-videos';
import type { RawVideo } from './types';

const video = (videoId: string, title: string, extra: Partial<RawVideo> = {}): RawVideo => ({
  videoId,
  title,
  channelId: 'UCx',
  channelTitle: 'Channel',
  durationSec: 210,
  embeddable: true,
  blockedIn: null,
  allowedIn: null,
  viewCount: 1000,
  live: false,
  ...extra,
});

const song = { songTitle: 'Starlit Steps', artist: 'Neon Comet', durationSec: 208 };
const context = { karaokeVideoId: 'karaoke0001', excluded: () => false };

describe('choreography video candidates [F-M12-14]', () => {
  it('asks for the dance practice video of the song by its singer and name', () => {
    expect(danceVideoQuery(song)).toBe('Neon Comet Starlit Steps dance practice 안무');
    expect(danceVideoQuery({ songTitle: '소원을 말해봐', artist: '소녀시대' })).toBe(
      '소녀시대 소원을 말해봐 dance practice 안무',
    );
    expect(danceVideoQuery({ songTitle: '', artist: 'Neon Comet' })).toBeNull();
    expect(danceVideoQuery({ songTitle: 'a', artist: '' })).toBeNull();
  });

  it('finds the song name as whole words, and a short name only with its singer', () => {
    const short = { songTitle: 'ON', artist: 'Seven Stars', durationSec: 240 };
    const picked = pickDanceVideos(
      [
        video('other000001', 'Other Band - Another Song Dance Practice'),
        video('other000002', 'Someone - ON Dance Practice'),
        video('dancecover1', 'Seven Stars - ON dance cover'),
        video('right000001', 'Seven Stars - ON Dance Practice'),
        video('right000002', "'ON' Dance Practice", { channelTitle: 'Seven Stars Official' }),
      ],
      short,
      context,
    );
    expect(picked.map((v) => v.videoId)).toEqual(['right000001', 'right000002']);
  });

  it('keeps dance videos of this song in the provider order, at most three', () => {
    const picked = pickDanceVideos(
      [
        video('karaoke0001', 'Starlit Steps (Karaoke Version)'),
        video('dance000001', 'Neon Comet - Starlit Steps Dance Practice'),
        video('mv000000001', 'Neon Comet - Starlit Steps (Official Video)'),
        video('dance000002', '[안무 연습] 네온 코멧 Starlit Steps'),
        video('dance000003', 'Starlit Steps choreography video'),
        video('dance000004', 'STARLIT STEPS dance ver.'),
      ],
      song,
      context,
    );
    expect(picked.map((v) => v.videoId)).toEqual(['dance000001', 'dance000002', 'dance000003']);
    expect(picked).toHaveLength(DANCE_VIDEO_CANDIDATES);
  });

  it('leaves out tutorials, covers, slow or mirrored lessons, shorts, medleys and other songs', () => {
    const picked = pickDanceVideos(
      [
        video('tutorial001', 'Starlit Steps Dance Tutorial (Slow Mirrored)'),
        video('cover000001', 'Starlit Steps cover dance by Team X'),
        video('random00001', 'K-pop random play dance: Starlit Steps and more'),
        video('short000001', 'Starlit Steps dance practice', { durationSec: 40 }),
        video('medley00001', 'Neon Comet dance practice', { durationSec: 1200 }),
        video('other000001', 'Moonlit Road dance practice'),
      ],
      song,
      context,
    );
    expect(picked).toEqual([]);
  });

  it('never offers a video this app may not play: not embeddable, live, excluded or refused by players', () => {
    const picked = pickDanceVideos(
      [
        video('noembed0001', 'Starlit Steps Dance Practice', { embeddable: false }),
        video('livenow0001', 'Starlit Steps Dance Practice', { live: true }),
        video('regioned001', 'Starlit Steps Dance Practice'),
        video('refused0001', 'Starlit Steps Dance Practice'),
        video('playable001', 'Starlit Steps Dance Practice'),
      ],
      song,
      {
        karaokeVideoId: 'karaoke0001',
        excluded: (v) => v.videoId === 'regioned001',
        playback: (v) => (v.videoId === 'refused0001' ? 'blocked' : null),
      },
    );
    expect(picked.map((v) => v.videoId)).toEqual(['playable001']);
  });
});

describe('one person dancing the song (D-107) [F-M12-20]', () => {
  it('asks for covers of the song, and keeps them only in that search; a mirrored one is as good (D-233)', () => {
    expect(danceSoloQuery(song)).toBe('Neon Comet Starlit Steps 1인안무 dance cover');
    expect(danceSoloQuery({ songTitle: '', artist: 'x' })).toBeNull();
    const found = [
      video('practice001', 'Neon Comet - Starlit Steps Dance Practice'),
      video('cover000001', 'Starlit Steps - Neon Comet Dance Cover by Mina'),
      video('cover000002', '네온 코멧 Starlit Steps 안무 커버'),
      video('mirror00001', 'Starlit Steps Dance Cover (Mirrored)'),
      video('tutorial001', 'Starlit Steps dance cover tutorial'),
    ];
    expect(pickDanceVideos(found, song, context).map((v) => v.videoId)).toEqual(['practice001']);
    expect(pickDanceVideos(found, song, { ...context, solo: true, max: 4 }).map((v) => v.videoId)).toEqual(['practice001', 'cover000001', 'cover000002', 'mirror00001']);
    // D-127: a group or a stage is kept in the one-person search too; the short look decides. Fixed cameras first.
    // D-141: one cut together from several is not.
    const more = [video('group000001', 'Starlit Steps dance cover by team MAD'), video('stage000001', 'Starlit Steps 무대 dance'), video('stagemix001', 'Starlit Steps 교차편집 stage mix dance'), ...found];
    expect(pickDanceVideos(more, song, { ...context, solo: true, max: 6 }).map((v) => v.videoId)).toEqual(['practice001', 'group000001', 'cover000001', 'cover000002', 'mirror00001', 'stage000001']);
  });
});

describe('a fixed camera first (D-109) [F-M12-21]', () => {
  it('tells fixed cameras, moving cameras and titles that say neither apart', () => {
    expect(cameraRank('Neon Comet - Starlit Steps Dance Practice')).toBe(0);
    expect(cameraRank('[안무 연습] 네온 코멧 Starlit Steps')).toBe(0);
    expect(cameraRank('Starlit Steps dance (Fix ver.)')).toBe(0);
    expect(cameraRank('Starlit Steps 안무 고정캠')).toBe(0);
    expect(cameraRank('Starlit Steps Dance Practice (Moving Ver.)')).toBe(2);
    expect(cameraRank('Neon Comet - Starlit Steps M/V dance')).toBe(2);
    expect(cameraRank('Starlit Steps 무대 안무 @인기가요')).toBe(2);
    expect(cameraRank('Starlit Steps dance stage mix 교차편집')).toBe(2);
    expect(cameraRank('STARLIT STEPS dance ver.')).toBe(1);
  });

  it('offers fixed-camera videos first and moving cameras last, keeping the provider order within each', () => {
    const picked = pickDanceVideos(
      [
        video('stage000001', 'Neon Comet - Starlit Steps 무대 안무 @인기가요'),
        video('plain000001', 'STARLIT STEPS dance ver.'),
        video('moving00001', 'Starlit Steps Dance Practice (Moving Ver.)'),
        video('fixed000001', 'Neon Comet - Starlit Steps Dance Practice'),
        video('fixed000002', 'Starlit Steps 안무 고정캠'),
      ],
      song,
      { ...context, max: 5 },
    );
    expect(picked.map((v) => v.videoId)).toEqual(['fixed000001', 'fixed000002', 'plain000001', 'stage000001', 'moving00001']);
    // With room for three, the moving cameras are the ones left out.
    expect(pickDanceVideos(picked, song, context).map((v) => v.videoId)).toEqual(['fixed000001', 'fixed000002', 'plain000001']);
  });
});

describe('D-113 pasted or channel dance videos', () => {
  it('[F-M12-26] leaves out only what cannot be played here (D-134: the operator chose the rest)', () => {
    expect(danceInboxSkip(video('a', 'Neon Comet - Starlit Steps Dance Cover by Mina'))).toBeNull();
    // The operator chose it: the title need not say "dance".
    expect(danceInboxSkip(video('a', 'Starlit Steps | Mina'))).toBeNull();
    // D-129: mirrored videos are learned and turned back.
    expect(danceInboxSkip(video('a', 'Starlit Steps Dance Cover (Mirrored)'))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps 거울모드'))).toBeNull();
    expect(mirroredTitle('Starlit Steps 거울모드')).toBe(true);
    expect(mirroredTitle('Starlit Steps Dance Cover by Mina')).toBe(false);
    expect(danceInboxSkip(video('a', 'Starlit Steps Dance Tutorial'))).toBeNull(); // D-134: the operator chose it
    expect(danceInboxSkip(video('a', 'Starlit Steps 0.5x slow'))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps challenge #shorts'))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps', { durationSec: 40 }))).toBeNull();
    // D-127: a long video is no longer left out (the short look decides).
    expect(danceInboxSkip(video('a', 'Starlit Steps', { durationSec: 20 * 60 }))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps', { durationSec: null }))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps', { live: true }))).toBe('live');
    expect(danceInboxSkip(video('a', 'Starlit Steps', { embeddable: false }))).toBe('not_embeddable');
  });

  it('[F-M13-07] D-205: a title that says exactly two people dance', () => {
    for (const title of ['Starlit Steps 2인 안무', 'Starlit Steps 커버댄스 (2명)', '듀오 커버 Starlit Steps', 'Starlit Steps two-person dance', 'Starlit Steps (2 people)', 'Starlit Steps DUO ver.']) expect(duetTitle(title), title).toBe(true);
    for (const title of ['Starlit Steps 12인 안무', 'Starlit Steps 1인 안무', 'Starlit Steps 5인 듀오 커버', 'Starlit Steps 2024', 'Starlit Steps 2인조 신곡', 'Starlit Steps crew duo', '']) expect(duetTitle(title), title).toBe(false);
  });

  it('[F-M12-31] D-127: groups, stages, music videos and long videos are no longer left out by their title', () => {
    for (const title of ['Starlit Steps dance cover by team MAD', '5인 커버 Starlit Steps', 'Starlit Steps cover | crew X', '단체 커버 Starlit Steps', 'Starlit Steps 1인 안무 커버']) {
      expect(danceInboxSkip(video('a', title)), title).toBeNull();
    }
    expect(groupTitle('Starlit Steps (2 people)')).toBe(true);
    expect(danceInboxSkip(video('a', 'Starlit Steps 교차편집 stage mix'))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps @인기가요'))).toBeNull();
    expect(danceInboxSkip(video('a', 'Starlit Steps', { durationSec: 11 * 60 }))).toBeNull();
    expect(danceTitle('Starlit Steps | Mina')).toBe(false);
    expect(danceTitle('Starlit Steps 커버')).toBe(true);
  });
});

describe('D-138 the length of a dance video against its karaoke video', () => {
  it('fits only when it can be played beside the song to the end', () => {
    expect(danceLengthFit(208, 208)).toBe('fits');
    expect(danceLengthFit(180, 208)).toBe('fits');
    expect(danceLengthFit(265, 208)).toBe('fits');
    // A short, the first verse only, a medley.
    expect(danceLengthFit(45, 208)).toBe('short');
    expect(danceLengthFit(110, 208)).toBe('short');
    expect(danceLengthFit(600, 208)).toBe('long');
    expect(danceLengthFit(null, 208)).toBe('unknown');
    expect(danceLengthFit(200, null)).toBe('unknown');
  });
});

describe('a song written in two ways (D-206)', () => {
  it('[F-M12-95] a dance names it in one of them, but then its singer too', () => {
    const both = { songTitle: 'STARLIT (스타릿)', artist: 'Neon (네온)', durationSec: 200 };
    const found = [
      video('latin000001', 'NEON - STARLIT dance cover', { durationSec: 200 }),
      video('hangul00001', '네온 스타릿 커버댄스', { durationSec: 200 }),
      video('another0001', 'Somebody - STARLIT dance cover', { durationSec: 200 }),
      video('othersong01', 'NEON - Daylight dance cover', { durationSec: 200 }),
    ];
    expect(pickDanceVideos(found, both, { ...context, solo: true, max: 8 }).map((v) => v.videoId)).toEqual(['latin000001', 'hangul00001']);
  });
});

describe('the closest in length first (D-169) [F-M12-64]', () => {
  it('within five seconds is as good as equal; not known comes after all others', () => {
    expect([lengthGap(205, 200), lengthGap(195, 200), lengthGap(206, 200), lengthGap(180, 200)]).toEqual([0, 0, 6, 20]);
    expect(lengthGap(null, 200)).toBe(lengthGap(200, null));
    expect(lengthGap(null, 200)).toBeGreaterThan(100_000);
  });

  it('orders what the search found, after one person and the camera', () => {
    const long = song.durationSec!;
    const found = [
      video('far00000001', 'Starlit Steps Dance Practice', { durationSec: long + 40 }),
      video('unknown0001', 'Starlit Steps Dance Practice 2', { durationSec: null }),
      video('stage000001', 'Starlit Steps 무대 dance', { durationSec: long }),
      video('near0000001', 'Starlit Steps Dance Practice 3', { durationSec: long + 10 }),
      video('same0000001', 'Starlit Steps Dance Practice 4', { durationSec: long - 4 }),
      video('verse000001', 'Starlit Steps Dance Practice 5', { durationSec: 90 }),
      video('solo0000001', 'Starlit Steps 1인 안무', { durationSec: long + 30 }),
    ];
    expect(pickDanceVideos(found, song, { ...context, solo: true, max: 8 }).map((v) => v.videoId)).toEqual(['solo0000001', 'same0000001', 'near0000001', 'far00000001', 'unknown0001', 'stage000001']);
  });
});

describe('the music video of a song (D-139)', () => {
  it("[F-M12-47] only the singer's released video of the whole song is taken, not a dance, a teaser, lyrics, karaoke or another song", () => {
    expect(musicVideoQuery(song)).toBe('Neon Comet Starlit Steps official MV');
    expect(musicVideoQuery({ songTitle: '', artist: 'Neon Comet' })).toBeNull();
    const picked = pickMusicVideos(
      [
        video('retro000001', 'Neon Comet - Starlit Steps (7080 버전) [MV]'),
        video('mv000000001', "Neon Comet 'Starlit Steps' M/V"),
        video('mvlabel0001', '[MV] Starlit Steps', { channelTitle: 'Neon Comet Official' }),
        video('teaser00001', 'Neon Comet - Starlit Steps MV Teaser'),
        video('dance000001', 'Neon Comet - Starlit Steps Dance Practice MV ver.'),
        video('lyrics00001', 'Neon Comet - Starlit Steps MV (Lyrics)'),
        video('karaoke0001', 'Neon Comet - Starlit Steps MV karaoke'),
        video('other000001', 'Neon Comet - Paper Moon MV'),
        video('unknown0001', 'Starlit Steps MV', { channelTitle: 'Someone' }),
        video('plain000001', 'Neon Comet - Starlit Steps'),
        video('long0000001', 'Neon Comet - Starlit Steps MV full story', { durationSec: 600 }),
        video('blocked0001', 'Neon Comet - Starlit Steps Official MV', { embeddable: false }),
      ],
      song,
      { karaokeVideoId: 'karaoke0009', excluded: () => false },
    );
    // D-199: the singer's own channel first.
    expect(picked.map((item) => item.videoId)).toEqual(['mvlabel0001', 'mv000000001', 'retro000001']);
  });

  it('[F-M12-88] the upload of the singer or the label comes before one made sharper by somebody (D-199)', () => {
    const title = "Neon Comet 'Starlit Steps' MV";
    const picked = pickMusicVideos([video('again000001', `[4K 60FPS] ${title}`), video('someone0001', title), video('label000001', title, { channelTitle: '1theK (원더케이)' })], song, { karaokeVideoId: 'karaoke0009', excluded: () => false });
    expect(picked.map((item) => item.videoId)).toEqual(['label000001', 'someone0001', 'again000001']);
  });

  it('[F-M12-84] names spaced differently, with a remark, or in another script are the same names (D-193)', () => {
    const pick = (title: string, channelTitle: string, named: { songTitle: string; artist: string }, aliases: string[][] = []) =>
      pickMusicVideos([video('mv000000001', title, { channelTitle })], { ...song, ...named }, { karaokeVideoId: 'karaoke0009', excluded: () => false, aliases }).length;
    expect(pick("[MV] OH MY GIRL(오마이걸) _ 한 발짝 두 발짝(One Step Two Steps)", '1theK', { songTitle: '한발짝두발짝', artist: '오마이걸' })).toBe(1);
    expect(pick("ITZY(있지) 'None of My Business' M/V", 'JYP Entertainment', { songTitle: 'None of My Business', artist: 'ITZY(있지)' })).toBe(1);
    const jennie = { songTitle: 'like JENNIE', artist: '제니' };
    expect(pick('JENNIE - like JENNIE (Official Video)', 'JENNIE', jennie)).toBe(0);
    expect(pick('JENNIE - like JENNIE (Official Video)', 'JENNIE', jennie, [['제니', 'JENNIE']])).toBe(1);
    // Another song of the singer, or the song of somebody else.
    expect(pick('[MV] OH MY GIRL(오마이걸) _ 비밀정원', '1theK', { songTitle: '한발짝두발짝', artist: '오마이걸' })).toBe(0);
    expect(pick('[MV] 한 발짝 두 발짝', 'Someone', { songTitle: '한발짝두발짝', artist: '오마이걸' })).toBe(0);
  });
});

describe('a piece or an angle by its title (D-141)', () => {
  it('[F-M12-47] shorts, one verse, angles and the like are told, whole dances are not, and the song name does not count', () => {
    for (const title of ['Starlit Steps 1인안무 쇼츠', 'Starlit Steps 안무 1절', 'Starlit Steps 안무 1 절 거울모드', 'Starlit Steps 커버댄스 #shorts', 'Starlit Steps dance challenge', 'Starlit Steps 안무 앵글 ver.', 'Starlit Steps dance (Side Angle)', 'Starlit Steps 안무 세로 캠', 'Starlit Steps 하이라이트 안무', 'Starlit Steps 틱톡 안무', 'Starlit Steps dance first verse', 'Starlit Steps 교차편집 안무', '[릴레이댄스] Starlit Steps (4K)', 'Starlit Steps Relay Dance']) expect(partialTitle(title), title).toBe(true);
    for (const title of ['Starlit Steps 1인안무', 'Starlit Steps 안무 full ver.', 'Starlit Steps Dance Practice (Fix ver.)', 'Starlit Steps 안무 거울모드', 'Triangle Dance Practice', 'Angela - Starlit Steps dance', 'Starlit Steps 안무 11절기']) expect(partialTitle(title), title).toBe(false);
    for (const title of ['아일릿 (ILLIT) - 체포하겠어 (7080 버전) [MV]', 'Starlit Steps 80년대 버전', 'Starlit Steps sped up dance', 'Starlit Steps (Acoustic Ver.) MV', 'Starlit Steps AI 커버', 'Starlit Steps remix 안무']) expect(partialTitle(title), title).toBe(true);
    expect(partialTitle('아일릿 (ILLIT) - 체포하겠어 (7080 버전) [MV]', '', 'mv')).toBe(false);
    for (const title of ['Starlit Steps 안무 1080p', 'Starlit Steps Dance Practice (Moving Ver.)', 'Starlit Steps MV 2080 만뷰', 'Starlit Steps 4K 60fps 안무']) expect(partialTitle(title), title).toBe(false);
    expect(partialTitle('Neon Comet - Challenge Dance Practice', 'Challenge - Neon Comet (Karaoke)')).toBe(false);
    expect(partialTitle('Neon Comet - Challenge 안무 쇼츠', 'Challenge - Neon Comet')).toBe(true);
  });
});

describe('one person first, the same upload once (D-142)', () => {
  it('[F-M12-47] a title that says one person is told, and comes first in the search for one dancer', () => {
    for (const title of ['럭키 1인안무 커버', 'Lucky 1인 안무 거울모드', 'Lucky dance cover solo ver.', 'Lucky 솔로 안무']) expect(soloTitle(title), title).toBe(true);
    for (const title of ['Lucky 안무 커버', 'Lucky 11인 안무', 'Lucky 4인 안무', 'Lucky dance practice']) expect(soloTitle(title), title).toBe(false);
    const found = [video('practice001', 'Neon Comet - Starlit Steps Dance Practice'), video('solo0000001', 'Starlit Steps 1인 안무 커버')];
    expect(pickDanceVideos(found, song, { karaokeVideoId: 'karaoke0001', excluded: () => false, solo: true }).map((v) => v.videoId)).toEqual(['solo0000001', 'practice001']);
  });
  it('[F-M12-47] the same video uploaded again is told by its length and title; other dancers, a mirrored one and another framing are not the same', () => {
    const v = (title: string, durationSec: number | null) => ({ title, durationSec });
    const mirrored = v("KISS OF LIFE - 'Lucky' Dance Practice [MIRRORED]", 150);
    expect(sameUpload(mirrored, v("KISS OF LIFE - 'Lucky' Dance Practice [MIRRORED]", 149))).toBe(true);
    expect(sameUpload(mirrored, v('키스오브라이프 "럭키" 안무 연습 거울모드 KISS OF LIFE Lucky', 150))).toBe(true);
    expect(sameUpload(v('[4K] Lucky Dance Cover by A', 150), v('Lucky Dance Cover by A', 151))).toBe(true);
    expect(sameUpload(mirrored, v("KISS OF LIFE - 'Lucky' Dance Practice", 150))).toBe(false);
    expect(sameUpload(mirrored, v("KISS OF LIFE - 'Lucky' Dance Practice [MIRRORED]", 153))).toBe(false);
    expect(sameUpload(mirrored, v("KISS OF LIFE - 'Lucky' Dance Practice [MIRRORED]", null))).toBe(false);
    expect(sameUpload(v('Lucky Dance Cover by A', 150), v('Lucky Dance Cover by B', 150))).toBe(false);
    expect(sameUpload(v('Lucky Dance Practice (Fix ver.)', 150), v('Lucky Dance Practice (Moving ver.)', 150))).toBe(false);
  });
});

describe('another song of the same singer (D-165)', () => {
  it('[F-M12-61] is left out once enough videos name song and singer, also when the karaoke title is read the wrong way round', () => {
    const found = [
      video('naughty0001', "Neon Comet - MINA & YUNA '놀이 (Naughty)' Choreography Video", { channelTitle: 'Neon Comet' }),
      video('other000001', "OTHER! 'Starlit Steps' Dance Practice", { channelTitle: 'Other Label' }),
      video('right000001', 'Neon Comet - Starlit Steps Dance Practice'),
      video('right000002', "'Starlit Steps' 안무 고정캠", { channelTitle: 'Neon Comet Official' }),
      video('right000003', 'Starlit Steps (Neon Comet) dance ver.'),
      video('right000004', 'Neon Comet Starlit Steps 안무'),
    ];
    const ids = (read: { songTitle: string; artist: string }, videos = found) => pickDanceVideos(videos, { ...read, durationSec: song.durationSec }, { ...context, max: 8 }).map((v) => v.videoId);
    expect(ids({ songTitle: 'Starlit Steps', artist: 'Neon Comet' }).sort()).toEqual(['right000001', 'right000002', 'right000003', 'right000004']);
    // "NEON COMET | STARLIT STEPS【…】" is read as a song "NEON COMET".
    expect(ids({ songTitle: 'NEON COMET', artist: 'STARLIT STEPS' })).not.toContain('naughty0001');
    // Too few name both (the singer written in another script): nothing is left out for it.
    expect(ids({ songTitle: 'Starlit Steps', artist: 'Neon Comet' }, found.slice(0, 3))).toEqual(['other000001', 'right000001']);
  });

  it('[F-M12-62] a line dance is told by its title, unless the song is called so (D-167)', () => {
    for (const title of ["퇴사할게여 I'm gonna TEOSA 초급 라인댄스", 'Starlit Steps Line Dance (Beginner)', 'Starlit Steps 줌바', '[다이어트댄스]_뱅뱅뱅_(빅뱅BigBang)/편집/쉬운/힙합/이지/댄스', '“퇴사할게여” 낭만 가득 댄스핏 다이어트 안무']) expect(ownSteps(title), title).toBe(true);
    for (const title of ['Starlit Steps 1인안무', 'Airline dance cover', 'Online dance class']) expect(ownSteps(title), title).toBe(false);
    expect(ownSteps('Line Dance 안무', 'Line Dance - Neon Comet')).toBe(false);
  });
});
