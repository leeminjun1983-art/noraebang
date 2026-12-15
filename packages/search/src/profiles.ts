import type { KeywordProfile, KeywordProfilesConfig } from './types';

export const DEFAULT_PROFILE_COUNTRY = 'DEFAULT';

/**
 * Built-in keyword profiles (work order §4.3). The operator can edit them in the dashboard.
 * Brand names (TJ, KY, JOYSOUND, DAM …) are search keywords only — this service is not connected
 * to those companies' catalogs.
 */
export const DEFAULT_KEYWORD_PROFILES: readonly KeywordProfile[] = [
  { country: DEFAULT_PROFILE_COUNTRY, karaoke: ['karaoke', 'instrumental', 'sing along'], brands: [], lyrics: ['lyrics'], quickSearches: ['pop hits', 'rock classics', 'love songs', '80s hits', "children's songs", 'Christmas songs'] },
  { country: 'KR', karaoke: ['노래방', '반주', 'karaoke'], brands: ['TJ', 'KY'], lyrics: ['가사'], quickSearches: ['발라드', '트로트', '댄스곡', '팝송', '동요', '애니 주제가'] },
  { country: 'JP', karaoke: ['カラオケ', 'オフボーカル', 'karaoke'], brands: ['JOYSOUND', 'DAM'], lyrics: ['歌詞'], quickSearches: ['J-POP', 'アニソン', '演歌', 'ボカロ', '童謡', '洋楽'] },
  { country: 'CN', karaoke: ['伴奏', 'KTV', '卡拉OK'], brands: [], lyrics: ['歌词'], quickSearches: ['流行歌曲', '经典老歌', '情歌', '儿歌', '粤语歌'] },
  { country: 'TW', karaoke: ['伴奏', 'KTV', '卡拉OK'], brands: [], lyrics: ['歌詞'], quickSearches: ['流行歌曲', '經典老歌', '情歌', '兒歌', '台語歌'] },
  { country: 'HK', karaoke: ['伴奏', 'KTV', '卡拉OK'], brands: [], lyrics: ['歌詞'], quickSearches: ['粵語流行曲', '經典金曲', '情歌', '兒歌'] },
  { country: 'ES', karaoke: ['karaoke', 'instrumental', 'pista'], brands: [], lyrics: ['letra'], quickSearches: ['baladas', 'pop español', 'rumba', 'canciones infantiles', 'éxitos de los 80'] },
  { country: 'MX', karaoke: ['karaoke', 'pista', 'instrumental'], brands: [], lyrics: ['letra'], quickSearches: ['rancheras', 'baladas', 'cumbia', 'banda', 'canciones infantiles'] },
  { country: 'BR', karaoke: ['karaokê', 'playback', 'karaoke'], brands: [], lyrics: ['letra'], quickSearches: ['sertanejo', 'MPB', 'pagode', 'forró', 'músicas infantis'] },
  { country: 'FR', karaoke: ['karaoké', 'instrumental', 'karaoke'], brands: [], lyrics: ['paroles'], quickSearches: ['chanson française', 'variété', 'années 80', 'comptines', 'pop'] },
  { country: 'DE', karaoke: ['karaoke', 'instrumental', 'playback'], brands: [], lyrics: ['songtext', 'lyrics'], quickSearches: ['Schlager', 'Deutschpop', '80er Hits', 'Kinderlieder', 'Rock'] },
  { country: 'IT', karaoke: ['karaoke', 'base musicale', 'instrumental'], brands: [], lyrics: ['testo'], quickSearches: ['canzoni italiane', 'anni 80', 'pop', 'canzoni per bambini'] },
  { country: 'RU', karaoke: ['караоке', 'минус', 'karaoke'], brands: [], lyrics: ['текст'], quickSearches: ['поп', 'шансон', 'рок', 'детские песни', 'хиты 90-х'] },
  { country: 'TR', karaoke: ['karaoke', 'altyapı', 'enstrümantal'], brands: [], lyrics: ['şarkı sözleri'], quickSearches: ['pop', 'arabesk', 'türk halk müziği', 'çocuk şarkıları', '90lar'] },
  { country: 'VN', karaoke: ['karaoke', 'beat', 'tone nam', 'tone nữ'], brands: [], lyrics: ['lời bài hát'], quickSearches: ['nhạc trẻ', 'bolero', 'nhạc vàng', 'nhạc thiếu nhi', 'nhạc xuân'] },
  { country: 'TH', karaoke: ['คาราโอเกะ', 'karaoke', 'backing track'], brands: [], lyrics: ['เนื้อเพลง'], quickSearches: ['เพลงฮิต', 'ลูกทุ่ง', 'เพลงรัก', 'เพลงเด็ก', 'เพลงสากล'] },
  { country: 'ID', karaoke: ['karaoke', 'tanpa vokal', 'instrumental'], brands: [], lyrics: ['lirik'], quickSearches: ['pop Indonesia', 'dangdut', 'lagu anak', 'lagu kenangan', 'lagu barat'] },
  { country: 'PH', karaoke: ['karaoke', 'videoke', 'minus one'], brands: [], lyrics: ['lyrics'], quickSearches: ['OPM', 'love songs', 'videoke hits', '80s hits', "children's songs"] },
  { country: 'IN', karaoke: ['karaoke', 'instrumental', 'unplugged karaoke'], brands: [], lyrics: ['lyrics'], quickSearches: ['Bollywood hits', 'old Hindi songs', 'romantic songs', 'Punjabi songs', 'devotional songs'] },
  { country: 'SA', karaoke: ['كاريوكي', 'karaoke', 'موسيقى فقط'], brands: [], lyrics: ['كلمات'], quickSearches: ['أغاني عربية', 'طرب', 'أغاني خليجية', 'أغاني أطفال'] },
];

export function defaultKeywordProfiles(): KeywordProfilesConfig {
  return { profiles: DEFAULT_KEYWORD_PROFILES.map((profile) => ({ ...profile, karaoke: [...profile.karaoke], brands: [...profile.brands], lyrics: [...profile.lyrics], quickSearches: [...profile.quickSearches] })) };
}

/** Countries that share another country's profile when they have none of their own. */
const PROFILE_ALIASES: Record<string, string> = {
  AR: 'MX', CL: 'MX', CO: 'MX', PE: 'MX', VE: 'MX', EC: 'MX', UY: 'MX', BO: 'MX', PY: 'MX', GT: 'MX', DO: 'MX', CR: 'MX', PA: 'MX', HN: 'MX', NI: 'MX', SV: 'MX', PR: 'MX',
  PT: 'BR',
  AT: 'DE', CH: 'DE',
  BE: 'FR', LU: 'FR', SN: 'FR',
  BY: 'RU', KZ: 'RU', UA: 'RU',
  AE: 'SA', EG: 'SA', KW: 'SA', QA: 'SA', BH: 'SA', OM: 'SA', JO: 'SA', LB: 'SA', IQ: 'SA', MA: 'SA', DZ: 'SA', TN: 'SA', LY: 'SA', YE: 'SA',
  SG: 'CN', MY: 'ID',
};

/** The profile for a country: its own, a related country's, or the default one. Never throws. */
export function profileFor(country: string | null | undefined, profiles: readonly KeywordProfile[]): KeywordProfile {
  const find = (code: string | undefined) => (code ? profiles.find((profile) => profile.country === code) : undefined);
  const code = country?.toUpperCase();
  return find(code) ?? find(code ? PROFILE_ALIASES[code] : undefined) ?? find(DEFAULT_PROFILE_COUNTRY) ?? DEFAULT_KEYWORD_PROFILES[0]!;
}

/** The screen languages whose words each built-in profile's quick searches are in. */
const PROFILE_LANGUAGES: Record<string, readonly string[]> = {
  [DEFAULT_PROFILE_COUNTRY]: ['en'], KR: ['ko'], JP: ['ja'], CN: ['zh-CN'], TW: ['zh-TW'], HK: ['zh-TW'], ES: ['es'], MX: ['es'], BR: ['pt'],
  FR: ['fr'], DE: ['de'], IT: [], RU: ['ru'], TR: ['tr'], VN: ['vi'], TH: ['th'], ID: ['id'], PH: ['en'], IN: ['hi', 'en'], SA: ['ar'],
};

/** The profile whose quick searches suit a screen language when the country's do not. */
const LANGUAGE_PROFILES: Record<string, string> = {
  en: DEFAULT_PROFILE_COUNTRY, ko: 'KR', ja: 'JP', 'zh-CN': 'CN', 'zh-TW': 'TW', es: 'ES', pt: 'BR', fr: 'FR', de: 'DE', ru: 'RU', tr: 'TR', vi: 'VN', th: 'TH', id: 'ID', hi: 'IN', ar: 'SA',
};

/**
 * The profile for the start screen's quick searches: they are words to tap, so they follow the
 * screen language. The search country's own list is kept when it is in that language (Spanish in
 * Mexico: "rancheras"); otherwise the language's list is used (Korean in the US: "발라드").
 * A profile the operator added, whose language is not known here, is kept as it is.
 */
export function quickSearchProfile(country: string | null | undefined, locale: string | null | undefined, profiles: readonly KeywordProfile[]): KeywordProfile {
  const own = profileFor(country, profiles);
  if (!locale) return own;
  const languages = PROFILE_LANGUAGES[own.country];
  if (!languages || languages.includes(locale)) return own;
  return profileFor(LANGUAGE_PROFILES[locale] ?? DEFAULT_PROFILE_COUNTRY, profiles);
}
