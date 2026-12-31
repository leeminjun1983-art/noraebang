import { describe, expect, it } from 'vitest';
import type { Video } from '@gk/shared-types';
import { parseSongInfo } from './classify';
import { catalogNumber, groupVersions, pickVersion, preferVersion, isOrdinaryTrack, songVersion } from './versions';

const KY = 'UCDqaUIUSJP5EVMEI178Zfag';
const video = (videoId: string, title: string, extra: Partial<Video> = {}): Video => {
  const info = parseSongInfo(title, '금영 노래방 공식 유튜브 채널');
  const version = songVersion(title);
  return { videoId, title, channelId: KY, channelTitle: '금영 노래방 공식 유튜브 채널', durationSec: 259, kind: 'karaoke', trusted: false, ...info, ...(version !== 'standard' ? { version } : {}), ...extra };
};

describe('versions of one song [F-M02-17]', () => {
  it('reads the version from a bracketed remark only', () => {
    expect(songVersion('[멜로디제거] 밤 편지 - 아이유 (KY.49492) / KY Karaoke')).toBe('no_melody');
    expect(songVersion('[코러스] 밤 편지 - 아이유 (KY.49492)')).toBe('chorus');
    expect(songVersion('[남자키] 밤 편지 - 아이유 (KY.49492)')).toBe('male_key');
    expect(songVersion('[여자키] 사랑 - 가수')).toBe('female_key');
    expect(songVersion('[女性キー+4カラオケガイドあり] 米津玄師 / Lemon')).toBe('female_key');
    expect(songVersion('[カラオケガイドなし] 米津玄師 / Lemon')).toBe('no_melody');
    expect(songVersion('Let It Be (Karaoke Version, No Melody)')).toBe('no_melody');
    expect(songVersion('밤 편지 - 아이유 (KY.49492) / KY Karaoke')).toBe('standard');
    // A song named "Chorus" is not a version.
    expect(songVersion('Chorus - Erasure (Karaoke)')).toBe('standard');
  });

  it('[F-M14-15] tells the ordinary backing track from one without the melody, with chorus or in another key, however it is written', () => {
    for (const title of ['밤 편지 - 아이유 (KY.49492) / KY Karaoke', '좋은날 (원키/C) MR', '그 남자 키스 - 누군가', 'Key - Good & Great', 'Tears - 소찬휘 [원곡 MR][진짜반주]', '10키로 - 누구', '2024 - 가수 (KY.123)', '15-LOVE - Hearts2Hearts(하츠투하츠) / 노래방 / 가사 / MR', '24시간이 모자라 - 선미 (KY.47820)', 'JENNIE - SOLO (Melody) (Karaoke Version)', "I CAN'T STOP ME - TWICE (트와이스) (고퀄리티 MRㅣ멜로디 포함 | 가사 Kor+Rom) 싱잇 노래방"]) expect(isOrdinaryTrack(title), title).toBe(true);
    for (const title of ['[멜로디제거] 밤 편지 - 아이유', '밤 편지 멜로디 제거 MR', '밤 편지 (코러스)', '삭제 - 이승기 (고퀄리티 MRㅣ멜로디 미포함 | 가사 Kor+Rom) 싱잇 노래방', '밤 편지 MR 멜로디 미포함', '밤 편지 노멜로디 MR', '【カラオケ】歌 / 歌手 ガイドメロディなし', '[여자키] 밤 편지', '밤 편지 여자키 MR', '밤 편지 #2키내림', '밤 편지 (원키-2/C)', '밤 편지 (원키+2/B)', '밤 편지 (남자키Eb/-2)', 'SOLO (-1키)', 'SOLO [Key -2]', 'SOLO (+3 key)', '밤 편지 2키 낮춘 반주', 'aespa - Supernova (원곡 + 가사) | 원곡노래방 AR Karaoke Lyrics',
      // D-244: seen among the makers' videos on 1 January 2027.
      '[세로MR] Super Shy - NewJeans(뉴진스) I Singit Karaoke', '[JW노래방] Pink Venom(핑크베놈) / 블랙핑크(BLACKPINK) #Shorts', '[JW노래방] Shut Down | BLACKPINK(블랙핑크) | 1시간 연속 부르기', '[은성반주기] Whiplash - 에스파(aespa)(드럼악보)/악보/MR/가사', 'JISOO - FLOWER (꽃) (Instrumental) (Karaoke Version)']) expect(isOrdinaryTrack(title), title).toBe(false);
  });

  it('reads song and singer without the version and without the translation in brackets', () => {
    for (const title of ['밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke', '[멜로디제거] 밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke', '[남자키] 밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke']) {
      expect(parseSongInfo(title, '금영 노래방 공식 유튜브 채널')).toEqual({ songTitle: '밤 편지', artist: '아이유' });
    }
    expect(parseSongInfo('Open Arms(Journey) - 울랄라세션 (KY.87047) / KY KARAOKE', '금영 노래방')).toEqual({ songTitle: 'Open Arms(Journey)', artist: '울랄라세션' });
    expect(parseSongInfo('AC/DC - Back In Black (Karaoke)')).toEqual({ songTitle: 'Back In Black', artist: 'AC/DC' });
  });

  it('finds catalogue numbers', () => {
    expect(catalogNumber('밤 편지 - 아이유 (KY.49492) / KY Karaoke')).toBe('KY.49492');
    expect(catalogNumber('[멜로디제거] 재회 - 어반자카파 (KY.87445)')).toBe('KY.87445');
    expect(catalogNumber('좋은날 - 아이유 (TJ 31873)')).toBe('TJ.31873');
    expect(catalogNumber('🤍금영노래방 챌린지 : DK를 이겨라🤍')).toBeNull();
  });

  it('puts the versions of one song on one card, the standard version shown, at the place of the best ranked one', () => {
    const list = [
      video('chorus00001', '[코러스] 밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke'),
      video('otherson001', 'Other Song - Someone (KY.10000) / KY Karaoke'),
      video('standard001', '밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke'),
      video('nomelody001', '[멜로디제거] 밤 편지 - 아이유(Through the Night - IU) (KY.87001) / KY Karaoke'),
      video('malekey0001', '[남자키] 밤 편지 - 아이유(Through the Night - IU) (KY.49492) / KY Karaoke'),
      video('anotherch01', '밤 편지 - 아이유 (TJ 12345)', { channelId: 'UCother' }),
    ];
    const grouped = groupVersions(list);
    expect(grouped.map((entry) => entry.videoId)).toEqual(['standard001', 'otherson001', 'anotherch01']);
    expect(grouped[0]!.versions?.map((entry) => [entry.version, entry.videoId])).toEqual([
      ['standard', 'standard001'],
      ['no_melody', 'nomelody001'],
      ['chorus', 'chorus00001'],
      ['male_key', 'malekey0001'],
    ]);
    expect(grouped[1]!.versions).toBeUndefined();
    // Choosing a version on the card plays that video.
    const picked = pickVersion(grouped[0]!, 'nomelody001');
    expect(picked).toMatchObject({ videoId: 'nomelody001', version: 'no_melody', songTitle: '밤 편지', artist: '아이유' });
    expect(picked.title).toContain('[멜로디제거]');
  });

  it('shows another version when the standard one is refused here; the refused one stays listed', () => {
    const grouped = groupVersions([
      video('standard001', '밤 편지 - 아이유 (KY.49492) / KY Karaoke', { playback: 'blocked' }),
      video('nomelody001', '[멜로디제거] 밤 편지 - 아이유 (KY.87001) / KY Karaoke', { playback: 'ok' }),
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ videoId: 'nomelody001', playback: 'ok' });
    expect(grouped[0]!.versions?.find((entry) => entry.version === 'standard')).toMatchObject({ videoId: 'standard001', playback: 'blocked' });
  });

  it('keeps lyrics videos, other channels and re-uploads of the same version apart', () => {
    const grouped = groupVersions([
      video('standard001', '밤 편지 - 아이유 (KY.49492)'),
      video('standard002', '밤 편지 - 아이유 (KY.49492)'),
      video('lyrics00001', '밤 편지 - 아이유', { kind: 'lyrics' }),
    ]);
    expect(grouped.map((entry) => entry.videoId)).toEqual(['standard001', 'standard002', 'lyrics00001']);
  });

  it('shows the version the user prefers first when the song has it and it is not refused here [F-M02-18]', () => {
    const [card] = groupVersions([
      video('standard001', '밤 편지 - 아이유 (KY.49492)'),
      video('nomelody001', '[멜로디제거] 밤 편지 - 아이유 (KY.49492)'),
      video('malekey0001', '[남자키] 밤 편지 - 아이유 (KY.49492)'),
    ]);
    const order = (entry: Video) => entry.versions!.map((item) => item.version);
    expect(card!.videoId).toBe('standard001');

    const melody = preferVersion(card!, 'no_melody');
    expect(melody.videoId).toBe('nomelody001');
    expect(melody.version).toBe('no_melody');
    expect(melody.title).toContain('멜로디제거');
    expect(order(melody)).toEqual(['no_melody', 'standard', 'male_key']);

    // Standard preferred, or a version the song does not have: the card stays as it was.
    expect(preferVersion(card!, 'standard')).toBe(card);
    expect(preferVersion(card!, 'female_key')).toBe(card);

    // The preferred version refused here: its chip comes first, but the card keeps a playable one.
    const [refused] = groupVersions([video('standard001', '밤 편지 - 아이유 (KY.49492)'), video('malekey0001', '[남자키] 밤 편지 - 아이유 (KY.49492)', { playback: 'blocked' })]);
    const kept = preferVersion(refused!, 'male_key');
    expect(kept.videoId).toBe('standard001');
    expect(order(kept)).toEqual(['male_key', 'standard']);

    // A single video is left alone.
    const single = video('single00001', '좋은날 - 아이유 (KY.12345)');
    expect(preferVersion(single, 'no_melody')).toBe(single);
  });
});
