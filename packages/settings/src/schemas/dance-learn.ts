import { z } from 'zod';

/**
 * M12 — automatic learning of choreography on the operator's laptop (D-102, D-103): singers whose
 * songs are learned first. Names are matched in the titles of noraebang videos, so a singer
 * usually needs both spellings (Korean and Latin letters).
 */
export const DEFAULT_PRIORITY_ARTISTS: readonly string[] = [
  '뉴진스', 'NewJeans',
  '아이브', 'IVE',
  '르세라핌', 'LE SSERAFIM',
  '에스파', 'aespa',
  '아이들', '여자아이들', '(G)I-DLE', 'i-dle',
  '있지', 'ITZY',
  '엔믹스', 'NMIXX',
  '베이비몬스터', 'BABYMONSTER',
  '아일릿', 'ILLIT',
  '키스오브라이프', 'KISS OF LIFE',
  '트와이스', 'TWICE',
  '블랙핑크', 'BLACKPINK',
  '스테이씨', 'STAYC',
  '트리플에스', 'tripleS',
  '프로미스나인', 'fromis_9',
];

/**
 * Names written in more than one script ("빅뱅 = BIGBANG"): a dance video titled in Latin letters
 * finds the noraebang song titled in Hangul. One group a line, spellings separated by "=". Songs
 * can be added too ("뱅뱅뱅 = BANG BANG BANG").
 */
export const DEFAULT_NAME_ALIASES: readonly string[] = [
  '뉴진스 = NewJeans',
  '아이브 = IVE',
  '르세라핌 = LE SSERAFIM',
  '에스파 = aespa',
  '여자아이들 = (G)I-DLE = i-dle',
  '있지 = ITZY',
  '엔믹스 = NMIXX',
  '베이비몬스터 = BABYMONSTER',
  '아일릿 = ILLIT',
  '키스오브라이프 = KISS OF LIFE',
  '트와이스 = TWICE',
  '블랙핑크 = BLACKPINK',
  '스테이씨 = STAYC',
  '트리플에스 = tripleS',
  '프로미스나인 = fromis_9',
  '빅뱅 = BIGBANG',
  '방탄소년단 = BTS',
  '뱅뱅뱅 = BANG BANG BANG',
];

export const DanceLearnConfigSchema = z.object({
  priorityArtists: z
    .array(z.string().trim().min(2, 'a name needs at least 2 letters').max(60))
    .max(200)
    .default([...DEFAULT_PRIORITY_ARTISTS])
    .transform((list) => [...new Set(list)]),
  nameAliases: z
    .array(z.string().trim().min(3).max(200))
    .max(500)
    .default([...DEFAULT_NAME_ALIASES])
    .transform((list) => [...new Set(list)]),
  /**
   * D-113: the automatic learning also searches dance videos for the most sung songs. Off: only the
   * videos pasted or uploaded by the registered dance channels are learned (video first).
   * D-117: on by default (the operator asked for one person dancing to be found by itself).
   * D-128: off by default again (the operator asked for only pasted videos and channels).
   */
  searchSungSongs: z.boolean().default(false),
  /**
   * D-117: songs the automatic learning looks for one person dancing each day (one search, 100
   * quota units, a song: 50 songs use half of the default daily budget of 10,000 units).
   */
  autoFindSongsPerDay: z.number().int().min(1).max(200).default(50),
  /** D-168: songs on the list that are stuck are put right by the server itself (another karaoke video, more dance videos). */
  autoRepair: z.boolean().default(true),
  /** D-181: a dance scanned well is given to visitors without the operator's press, who looks at it later. */
  autoFinish: z.boolean().default(true),
});

export type DanceLearnConfig = z.output<typeof DanceLearnConfigSchema>;
