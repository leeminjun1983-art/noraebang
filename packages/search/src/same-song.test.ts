import { describe, expect, it } from 'vitest';
import answers from '../../../tests/fixtures/song-answers.json';
import { normalizeName } from './aliases';
import { flatTitle, sameSong, songNames, titleNames } from './same-song';
import { isOrdinaryTrack } from './versions';

const is = (title: string, artist: string, name: string, channelTitle = '', other?: (name: string) => readonly string[]) => sameSong({ title, channelTitle }, { title: name, artist }, other);

/** Real titles of 29 December 2026. */
describe('is this video of that song: one rule for the chart, karaoke videos and dances (D-233) [F-M02-27]', () => {
  it('the singer is known by any of the names written, in or beside brackets', () => {
    expect(is('[JW노래방] 애상 / COOL(쿨) / JW Karaoke', '쿨', '애상')).toBe(true);
    expect(is('애상 | 쿨(Cool) 노래방 | 유래방', '쿨', '애상')).toBe(true);
    expect(is('[TJ노래방] Drowning - WOODZ / TJ Karaoke', 'WOODZ(조승연)', 'Drowning')).toBe(true);
    expect(is('[-1키] DK(디셈버) 심(心) 노래방 MR', 'DK(디셈버)', '심(心)')).toBe(true);
    expect(is('존박, 곽진언 - 이제 나만 믿어요', '존박·곽진언', '이제 나만 믿어요')).toBe(true);
    expect(is('Sunset - Crush', '크러쉬', 'Sunset')).toBe(false);
    expect(is('Sunset - Crush', '크러쉬', 'Sunset', '', (name) => (name === '크러쉬' ? ['crush'] : []))).toBe(true);
    expect(is('SOLO 안무 거울모드', '제니', 'SOLO', '제니 Official')).toBe(true);
  });

  it('a part of a name is no name', () => {
    expect(is('OH MY GIRL (오마이걸) - Liar Liar', '오마이걸(OH MY GIRL)', 'Oh My')).toBe(false);
    expect(is('비행기 - 거북이 노래방', '비', '비행기')).toBe(false);
    expect(is('쿨하게 헤어지는 방법 - 울랄라세션', '쿨', '방법')).toBe(false);
    expect(is('눈사람 - 이수영', '이수', '눈사람')).toBe(false);
    expect(is('[JW노래방] 애상 / 10CM / JW Karaoke', '쿨', '애상')).toBe(false);
    expect(is('[TJ노래방] FAKE IT - izna(이즈나) / TJ Karaoke', 'izna', 'IZNA')).toBe(false);
    expect(is("TWICE 트와이스 - 'Alcohol-Free' | 커버댄스 DANCE COVER | 7 MEMBERS VER.", 'TWICE', 'MORE & MORE', 'MORE THAN YOUTH')).toBe(false);
  });

  it('spacing, remarks, both spellings in a row and the words beside a name do not matter', () => {
    expect(is('[ 오마이걸(OH MY GIRL) - \'한 발짝 두 발짝(One step, two steps)\' 커버댄스 DANCECOVER | 2인 안무 ]', '오마이걸', '한발짝 두발짝')).toBe(true);
    expect(is('ILLIT 아일릿 - Lucky Girl Syndrome 럭키걸신드롬 (FULL CAM) | 커버댄스 DANCE COVER', '아일릿', 'Lucky Girl Syndrome')).toBe(true);
    expect(is('NAYEON (나연) - POP! DANCE COVER 안무 커버댄스 거울모드 (Mirrored)', '나연', 'POP!')).toBe(true);
    expect(is('[4X4] ITZY(있지) - GOLD I 안무 댄스커버 DANCE COVER', 'ITZY', 'GOLD')).toBe(true);
    expect(is('IVE(아이브) - ELEVEN Lisa Rhee Dance Cover', '아이브', 'ELEVEN', 'imlisarhee')).toBe(true);
    expect(is('응급실(쾌걸춘향ost)-izi(노래방)', 'izi', '응급실(쾌걸춘향OST)')).toBe(true);
    expect(is('[멜로디제거] 그런 사람 또 없습니다 (영화\'슬픔보다 더 슬픈 이야기\'... - 이승철 (KY.46557) / KY Karaoke', '이승철', '그런 사람 또 없습니다')).toBe(true);
    expect(is('JENNIE - like JENNIE dance cover', '제니(JENNIE)', 'like JENNIE')).toBe(true);
    expect(is('이즈나(izna) - IZNA 안무', 'izna', 'IZNA')).toBe(true);
  });

  it('tells the names a title may be giving a song, not the words beside them', () => {
    expect(titleNames('[MIRRORED] aespa 에스파 - Dirty Work 안무 거울모드')).toEqual(expect.arrayContaining(['aespa', '에스파', 'dirtywork']));
    expect(titleNames('[MIRRORED] aespa 에스파 - Dirty Work 안무 거울모드')).not.toContain('mirrored');
  });

  it('a singer named as the one who sang it before is not the singer of this recording', () => {
    expect(is('정승환 - 입춘 (원곡 한로로) [Project PRANK 2 ver.] | 원곡노래방 Karaoke MR 가사', '한로로', '입춘')).toBe(false);
    expect(is('정승환 - 입춘 (원곡 한로로) [Project PRANK 2 ver.] | 원곡노래방 Karaoke MR 가사', '정승환', '입춘')).toBe(true);
    expect(is('Tears - 소찬휘 [원곡 MR][진짜반주]', '소찬휘', 'Tears')).toBe(true);
  });
});

/** The 100 songs of the popularity chart and the 82 dance songs of 29 December 2026, with real videos of each. */
describe('the answer sheet of 182 songs (D-233) [F-M02-27]', () => {
  const pairs = answers.names.flatMap(([a, b]) => [[a!, b!], [b!, a!]]).map(([name, other]) => [normalizeName(name!), other!] as const);
  const spellings = (name: string) => pairs.filter(([known]) => known === normalizeName(name)).map(([, other]) => other);
  const of = (one: { title: string; channel: string }, song: { title: string; artist: string }) => sameSong({ title: one.title, channelTitle: one.channel }, song, spellings);

  it('every real video is found for its song, and none of another song or singer is', () => {
    expect(answers.songs).toHaveLength(182);
    expect(answers.songs.flatMap((song) => [...song.karaoke, ...song.dances].filter((one) => !of(one, song)).map((one) => `${song.artist} - ${song.title}: ${one.title}`))).toEqual([]);
    expect(answers.other.flatMap((one) => answers.songs.filter((song) => of(one, song)).map((song) => `${song.artist} - ${song.title}: ${one.title}`))).toEqual([]);
  });

  // On both lists.
  const SAME = new Set(['체포하겠어|체포하겠어', '퇴사할게여|퇴사할게여']);
  it('a video of one song is never taken for another of the 182', () => {
    const wrong: string[] = [];
    const flat = new Map(answers.songs.flatMap((song) => [...song.karaoke, ...song.dances]).map((one) => [one.title, flatTitle(one.title)]));
    for (const song of answers.songs) {
      // As the lists do: only titles that hold one of the song's names are read.
      const names = songNames(song, spellings).titles;
      const own = new Set([...song.karaoke, ...song.dances].map((one) => one.title));
      for (const other of answers.songs) if (!SAME.has(`${song.title}|${other.title}`)) for (const one of [...other.karaoke, ...other.dances]) if (!own.has(one.title) && names.some((name) => flat.get(one.title)!.includes(name)) && of(one, song)) wrong.push(`${song.artist} - ${song.title}: ${one.title}`);
    }
    expect(wrong).toEqual([]);
  });

  it('counts: 98 of the chart and 80 of the dance songs have a karaoke track, 64 a dance of one person', () => {
    const [chart, dances] = [answers.songs.slice(0, 100), answers.songs.slice(100)];
    expect([chart.filter((song) => song.karaoke.length).length, dances.filter((song) => song.karaoke.length).length, dances.filter((song) => song.dances.length).length]).toEqual([98, 80, 64]);
    expect(answers.songs.flatMap((song) => song.karaoke).filter((one) => !isOrdinaryTrack(one.title))).toEqual([]);
  });
});
