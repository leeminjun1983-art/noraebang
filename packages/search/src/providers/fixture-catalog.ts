import type { RawVideo } from '../types';

/**
 * Sample catalog for development and automated tests (SEARCH_PROVIDER=fixture; refused in
 * production). Songs are traditional / public-domain titles and invented songs by invented
 * performers; channel names are invented and marked as samples. Nothing here is real YouTube data.
 */
export type FixtureStyle = 'ko' | 'ja' | 'en' | 'zh' | 'es' | 'fr' | 'de' | 'it' | 'ru' | 'pt' | 'id' | 'vi' | 'th' | 'ar' | 'hi';

export interface FixtureSong {
  title: string;
  /** Invented performer, or the local word for "traditional". */
  artist: string;
  /** Other spellings a user may type (romanized or translated). */
  aliases: string[];
  style: FixtureStyle;
  durationSec: number;
}

export const FIXTURE_SONGS: readonly FixtureSong[] = [
  { title: '아리랑', artist: '민요', aliases: ['arirang', 'アリラン', '阿里郎'], style: 'ko', durationSec: 212 },
  { title: '도라지 타령', artist: '민요', aliases: ['doraji taryeong', 'doraji'], style: 'ko', durationSec: 185 },
  { title: '밀양 아리랑', artist: '민요', aliases: ['miryang arirang'], style: 'ko', durationSec: 176 },
  { title: '별빛 정류장', artist: '하늘소리', aliases: ['starlight bus stop', 'byeolbit jeongryujang'], style: 'ko', durationSec: 228 },
  { title: '별빛 정류장', artist: '달무리 밴드', aliases: ['starlight bus stop'], style: 'ko', durationSec: 241 },
  { title: '여름밤의 편지', artist: '하늘소리', aliases: ['summer night letter'], style: 'ko', durationSec: 204 },
  { title: 'さくらさくら', artist: '日本古謡', aliases: ['sakura sakura', '사쿠라 사쿠라', '樱花'], style: 'ja', durationSec: 148 },
  { title: 'ふるさと', artist: '唱歌', aliases: ['furusato', '故郷', '후루사토'], style: 'ja', durationSec: 171 },
  { title: '星空のメロディ', artist: 'ソラノオト', aliases: ['hoshizora no melody', 'starry sky melody'], style: 'ja', durationSec: 236 },
  { title: 'Amazing Grace', artist: 'Traditional', aliases: ['어메이징 그레이스', 'アメイジング・グレイス', '奇异恩典'], style: 'en', durationSec: 224 },
  { title: 'Auld Lang Syne', artist: 'Traditional', aliases: ['올드 랭 사인', '蛍の光', '友谊地久天长'], style: 'en', durationSec: 198 },
  { title: 'Twinkle Twinkle Little Star', artist: 'Traditional', aliases: ['반짝반짝 작은 별', 'きらきら星', '小星星'], style: 'en', durationSec: 122 },
  { title: 'Greensleeves', artist: 'Traditional', aliases: ['그린슬리브스', 'グリーンスリーブス'], style: 'en', durationSec: 207 },
  { title: 'Neon Skyline', artist: 'Aurora Lane', aliases: ['네온 스카이라인'], style: 'en', durationSec: 233 },
  { title: 'Paper Lantern Road', artist: 'Juno Vale', aliases: ['페이퍼 랜턴 로드'], style: 'en', durationSec: 219 },
  { title: '茉莉花', artist: '民歌', aliases: ['mo li hua', 'jasmine flower', '모리화'], style: 'zh', durationSec: 189 },
  { title: '月光小巷', artist: '晴天乐队', aliases: ['yue guang xiao xiang', 'moonlight alley'], style: 'zh', durationSec: 244 },
  { title: 'La Cucaracha', artist: 'Tradicional', aliases: ['라 쿠카라차', 'ラ・クカラーチャ'], style: 'es', durationSec: 164 },
  { title: 'Cielito Lindo', artist: 'Tradicional', aliases: ['시엘리토 린도'], style: 'es', durationSec: 201 },
  { title: 'Frère Jacques', artist: 'Traditionnel', aliases: ['frere jacques', '프레르 자크'], style: 'fr', durationSec: 96 },
  { title: 'O Tannenbaum', artist: 'Volkslied', aliases: ['o christmas tree', '소나무야'], style: 'de', durationSec: 143 },
  { title: 'Santa Lucia', artist: 'Tradizionale', aliases: ['산타 루치아', 'サンタ・ルチア'], style: 'it', durationSec: 187 },
  { title: 'Калинка', artist: 'Народная', aliases: ['kalinka', '칼린카', 'カリンカ'], style: 'ru', durationSec: 173 },
  { title: 'Ciranda Cirandinha', artist: 'Tradicional', aliases: ['ciranda'], style: 'pt', durationSec: 118 },
  { title: 'Burung Kakak Tua', artist: 'Lagu Daerah', aliases: ['burung kakatua'], style: 'id', durationSec: 132 },
  { title: 'Lý Cây Bông', artist: 'Dân ca', aliases: ['ly cay bong'], style: 'vi', durationSec: 158 },
  { title: 'ลาวดวงเดือน', artist: 'เพลงไทยเดิม', aliases: ['lao duang duean'], style: 'th', durationSec: 226 },
  { title: 'طلع البدر علينا', artist: 'تراث', aliases: ['talaa al badru alayna', 'tala al badr'], style: 'ar', durationSec: 194 },
  { title: 'सारे जहाँ से अच्छा', artist: 'पारंपरिक', aliases: ['saare jahan se achha', 'sare jahan se accha'], style: 'hi', durationSec: 181 },
];

type Variant = 'karaoke' | 'karaoke2' | 'lyrics' | 'official' | 'other';

interface StyleTemplates {
  /** Country the sample channels belong to (used for the "popular" list). */
  country: string;
  channels: Record<Variant, string>;
  titles: Record<Variant, (song: FixtureSong) => string>;
}

const official = (song: FixtureSong) => `${song.artist} Official`;

const STYLES: Record<FixtureStyle, StyleTemplates> = {
  ko: {
    country: 'KR',
    channels: { karaoke: '한소리 노래방 [샘플]', karaoke2: '뮤직박스 반주 [샘플]', lyrics: '가사 한 줄 [샘플]', official: '', other: '공연 기록 [샘플]' },
    titles: {
      karaoke: (s) => `${s.title} - ${s.artist} (노래방 반주)`,
      karaoke2: (s) => `${s.title} / ${s.artist} 반주 Instrumental`,
      lyrics: (s) => `${s.artist} - ${s.title} [가사]`,
      official: (s) => `${s.artist} '${s.title}' Official MV`,
      other: (s) => `${s.title} 라이브 무대 직캠`,
    },
  },
  ja: {
    country: 'JP',
    channels: { karaoke: 'うたひろば カラオケ [サンプル]', karaoke2: 'オフボ工房 [サンプル]', lyrics: '歌詞ノート [サンプル]', official: '', other: '演奏きろく [サンプル]' },
    titles: {
      karaoke: (s) => `【カラオケ】${s.title} / ${s.artist}`,
      karaoke2: (s) => `${s.title} - ${s.artist} (オフボーカル)`,
      lyrics: (s) => `${s.artist}「${s.title}」歌詞付き`,
      official: (s) => `${s.artist} - ${s.title} (Official Music Video)`,
      other: (s) => `${s.title} 弾いてみた`,
    },
  },
  en: {
    country: 'US',
    channels: { karaoke: 'Sample Karaoke Studio', karaoke2: 'Sing Along Lab [sample]', lyrics: 'Lyric Lantern [sample]', official: '', other: 'Open Stage Clips [sample]' },
    titles: {
      karaoke: (s) => `${s.artist} - ${s.title} (Karaoke Version)`,
      karaoke2: (s) => `${s.title} - ${s.artist} | Instrumental with Lyrics`,
      lyrics: (s) => `${s.artist} - ${s.title} (Lyrics)`,
      official: (s) => `${s.artist} - ${s.title} (Official Video)`,
      other: (s) => `${s.title} - acoustic cover`,
    },
  },
  zh: {
    country: 'TW',
    channels: { karaoke: '好声音伴奏 [样本]', karaoke2: '欢唱KTV [样本]', lyrics: '歌词本 [样本]', official: '', other: '现场纪录 [样本]' },
    titles: {
      karaoke: (s) => `${s.title} - ${s.artist} (伴奏)`,
      karaoke2: (s) => `${s.title} ${s.artist} KTV 卡拉OK`,
      lyrics: (s) => `${s.artist} - ${s.title}【歌词】`,
      official: (s) => `${s.artist}《${s.title}》官方MV`,
      other: (s) => `${s.title} 现场版`,
    },
  },
  es: {
    country: 'MX',
    channels: { karaoke: 'Karaoke Estrella [muestra]', karaoke2: 'Pistas y Voces [muestra]', lyrics: 'Letras Claras [muestra]', official: '', other: 'En Vivo Hoy [muestra]' },
    titles: {
      karaoke: (s) => `${s.artist} - ${s.title} (Karaoke)`,
      karaoke2: (s) => `${s.title} - ${s.artist} (Instrumental)`,
      lyrics: (s) => `${s.artist} - ${s.title} (Letra)`,
      official: (s) => `${s.artist} - ${s.title} (Video Oficial)`,
      other: (s) => `${s.title} en vivo`,
    },
  },
  fr: simpleStyle('FR', 'Karaoké', 'Paroles', 'Clip officiel'),
  de: simpleStyle('DE', 'Karaoke', 'Songtext', 'Offizielles Video'),
  it: simpleStyle('IT', 'Karaoke', 'Testo', 'Video Ufficiale'),
  ru: simpleStyle('RU', 'Караоке', 'Текст', 'Official Video'),
  pt: simpleStyle('BR', 'Karaokê', 'Letra', 'Vídeo Oficial'),
  id: simpleStyle('ID', 'Karaoke Tanpa Vokal', 'Lirik', 'Official Video'),
  vi: simpleStyle('VN', 'Karaoke', 'Lời bài hát', 'Official Video'),
  th: simpleStyle('TH', 'คาราโอเกะ', 'เนื้อเพลง', 'Official Video'),
  ar: simpleStyle('SA', 'كاريوكي', 'كلمات', 'Official Video'),
  hi: simpleStyle('IN', 'Karaoke', 'Lyrics', 'Official Video'),
};

function simpleStyle(country: string, karaokeWord: string, lyricsWord: string, officialWord: string): StyleTemplates {
  return {
    country,
    channels: { karaoke: `Sample Karaoke ${country}`, karaoke2: `Sample Instrumentals ${country}`, lyrics: `Sample Lyrics ${country}`, official: '', other: `Sample Clips ${country}` },
    titles: {
      karaoke: (s) => `${s.title} - ${s.artist} (${karaokeWord})`,
      karaoke2: (s) => `${s.title} - ${s.artist} (Instrumental)`,
      lyrics: (s) => `${s.title} - ${s.artist} (${lyricsWord})`,
      official: (s) => `${s.artist} - ${s.title} (${officialWord})`,
      other: (s) => `${s.title} - live`,
    },
  };
}

export interface FixtureVideo extends RawVideo {
  /** Extra text the sample search matches on (aliases), as a real provider matches other spellings. */
  searchText: string;
  /** Country of the sample channel. */
  country: string;
  /** The variant this entry was generated as (the classifier still decides the kind from the title). */
  variant: Variant | 'special';
  /** Listed in its channel's uploads but never returned by a search, as real search leaves many karaoke videos out. */
  uploadsOnly?: boolean;
}

/** FNV-1a hash → 9 base-36 characters (deterministic sample ids and view counts). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const char of new TextEncoder().encode(text)) {
    h ^= char;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Sample ids look like real ones: 11 characters. */
export function fixtureVideoId(seed: string): string {
  const a = hash(seed).toString(36);
  const b = hash(`${seed}#`).toString(36);
  return `fx${(a + b).padEnd(9, '0').slice(0, 9)}`;
}

const VARIANT_OFFSET: Record<Variant, number> = { karaoke: 4, karaoke2: 9, lyrics: 0, official: 12, other: 31 };

function buildCatalog(): FixtureVideo[] {
  const videos: FixtureVideo[] = [];
  for (const song of FIXTURE_SONGS) {
    const style = STYLES[song.style];
    // Traditional songs have no "official video"; invented performers do.
    const invented = !/^(민요|日本古謡|唱歌|Traditional|民歌|Tradicional|Traditionnel|Volkslied|Tradizionale|Народная|Lagu Daerah|Dân ca|เพลงไทยเดิม|تراث|पारंपरिक)$/.test(song.artist);
    const variants: Variant[] = invented ? ['karaoke', 'karaoke2', 'lyrics', 'official', 'other'] : ['karaoke', 'karaoke2', 'lyrics', 'other'];
    for (const variant of variants) {
      const seed = `${song.title}|${song.artist}|${variant}`;
      const channelTitle = variant === 'official' ? official(song) : style.channels[variant];
      videos.push({
        videoId: fixtureVideoId(seed),
        title: style.titles[variant](song),
        channelId: `UCfx${hash(channelTitle).toString(36).padStart(8, '0')}`,
        channelTitle,
        durationSec: song.durationSec + VARIANT_OFFSET[variant],
        embeddable: true,
        blockedIn: null,
        allowedIn: null,
        viewCount: 1000 + (hash(seed) % 900_000),
        live: false,
        searchText: song.aliases.join(' '),
        country: style.country,
        variant,
      });
    }
  }
  return videos;
}

const special = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}): FixtureVideo => ({
  videoId,
  title,
  channelId: 'UCfxplayertest',
  channelTitle: 'Player Test Lab [sample]',
  durationSec: 60,
  embeddable: true,
  blockedIn: null,
  allowedIn: null,
  viewCount: 10,
  live: false,
  searchText: 'player test 플레이어 테스트',
  country: 'US',
  variant: 'special',
  ...extra,
});

const lantern = (videoId: string, title: string, channelTitle: string, extra: Partial<RawVideo> = {}): FixtureVideo =>
  special(videoId, title, {
    channelId: `UCfx${hash(channelTitle).toString(36).padStart(8, '0')}`,
    channelTitle,
    durationSec: 205,
    viewCount: 5000,
    searchText: 'quartz harbor mossfield',
    ...extra,
  });

const REFUSED_SONG: readonly FixtureVideo[] = [
  lantern('ERR150lantn', 'Mossfield - Quartz Harbor (Karaoke Version)', 'Closed Door Karaoke [sample]', { viewCount: 900_000 }),
  lantern('ERR101lantn', 'Mossfield - Quartz Harbor (Karaoke Version) | Key +2', 'Closed Door Karaoke [sample]', { viewCount: 800_000 }),
  lantern('fxlanternk1', 'Quartz Harbor - Mossfield | Instrumental with Lyrics', 'Sing Along Lab [sample]'),
  lantern('fxlanternl1', 'Mossfield - Quartz Harbor (Lyrics)', 'Lyric Lantern [sample]'),
  lantern('fxlanternm1', 'Mossfield - Quartz Harbor (Official Video)', 'Mossfield Official'),
];

/** One made-up song published in several versions by one channel, as karaoke companies do. */
const version = (videoId: string, title: string): FixtureVideo =>
  special(videoId, title, { channelId: 'UCfxversionlab', channelTitle: 'Version Lab Karaoke [sample]', durationSec: 214, viewCount: 3000, searchText: 'cobalt meadow lumen' });

const VERSIONED_SONG: readonly FixtureVideo[] = [
  version('fxversion02', '[멜로디제거] Cobalt Meadow - Lumen (VL.90002) / Version Lab Karaoke'),
  version('fxversion01', 'Cobalt Meadow - Lumen (VL.10001) / Version Lab Karaoke'),
  version('fxversion03', '[코러스] Cobalt Meadow - Lumen (VL.10001) / Version Lab Karaoke'),
  version('fxversion04', '[남자키] Cobalt Meadow - Lumen (VL.10001) / Version Lab Karaoke'),
];

/**
 * A made-up singer: their karaoke songs are found in the channel's uploads only, while a search
 * for the name returns videos about them — as with real singers (see D-086).
 */
const singer = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}): FixtureVideo =>
  special(videoId, title, { channelId: 'UCfxsingerlab', channelTitle: 'Singer Lab Karaoke [sample]', durationSec: 230, viewCount: 2000, searchText: 'velvet orbit', country: 'KR', ...extra });

const SINGER_SONGS: readonly FixtureVideo[] = [
  singer('fxsinger001', 'Amber Comet - Velvet Orbit (SL.70001) / Singer Lab Karaoke', { uploadsOnly: true }),
  singer('fxsinger002', 'Paper Moon - Velvet Orbit (SL.70002) / Singer Lab Karaoke', { uploadsOnly: true }),
  singer('fxsingerNw1', 'Velvet Orbit spotted at the airport', { channelId: 'UCfxgossipdsk', channelTitle: 'Gossip Desk [sample]', durationSec: 300, viewCount: 90_000 }),
  singer('fxsingerNw2', 'Velvet Orbit: the week in pictures', { channelId: 'UCfxgossipdsk', channelTitle: 'Gossip Desk [sample]', durationSec: 320, viewCount: 80_000 }),
  // Lyrics videos that write the singer in Hangul and Latin letters (names in other scripts, D-087).
  singer('fxsingerLy1', '벨벳 오빗(Velvet Orbit) - Amber Comet [가사]', { channelId: 'UCfxlyricrm1', channelTitle: 'Lyric Room [sample]', durationSec: 232, viewCount: 5000, searchText: '벨벳 오빗 velvet orbit' }),
  singer('fxsingerLy2', 'Velvet Orbit (벨벳 오빗) - Paper Moon [Lyrics]', { channelId: 'UCfxlyricrm1', channelTitle: 'Lyric Room [sample]', durationSec: 231, viewCount: 4000, searchText: '벨벳 오빗 velvet orbit' }),
];

/** A karaoke channel that posts an announcement beside its song (D-185). */
const notice = (videoId: string, title: string): FixtureVideo =>
  special(videoId, title, { channelId: 'UCfxnoticelab', channelTitle: 'Notice Lab Karaoke [sample]', durationSec: 200, viewCount: 3000, searchText: 'maple harvest tidewell' });

const NOTICE_CHANNEL: readonly FixtureVideo[] = [
  notice('fxnotice001', 'Maple Harvest - Tidewell (NL.80001) / Notice Lab Karaoke'),
  notice('fxnotice002', '[노래방 이벤트] Maple Harvest 당첨자 발표'),
];

/**
 * A made-up song with dance practice videos, for the dance coach's choreography video (D-095).
 * The most viewed one is refused by the player, so the next one has to be tried.
 */
const dance = (videoId: string, title: string, extra: Partial<FixtureVideo> = {}): FixtureVideo =>
  special(videoId, title, { channelId: 'UCfxneoncomet', channelTitle: 'Neon Comet Official [sample]', durationSec: 214, viewCount: 4000, searchText: 'starlit steps neon comet', ...extra });

const DANCE_VIDEO_SONG: readonly FixtureVideo[] = [
  dance('fxdancekar1', 'Starlit Steps - Neon Comet (Karaoke Version)', { channelId: 'UCfxsamplekar', channelTitle: 'Sample Karaoke Studio', durationSec: 208, viewCount: 9000 }),
  dance('ERR150dance', 'Neon Comet - Starlit Steps Dance Practice', { viewCount: 90_000 }),
  dance('fxdancepr01', 'Neon Comet - Starlit Steps Dance Practice (Fix ver.)', { viewCount: 60_000 }),
  dance('fxdancetut1', 'Starlit Steps Dance Tutorial (Slow Mirrored)', { channelId: 'UCfxdanceclas', channelTitle: 'Dance Class [sample]', durationSec: 600, viewCount: 30_000 }),
  // D-107: one person dancing the song (found by the second search), and a mirrored one (as good, D-233).
  dance('fxdancecov1', 'Neon Comet - Starlit Steps Dance Cover by Mina', { channelId: 'UCfxminadance', channelTitle: 'Mina Dance [sample]', durationSec: 216, viewCount: 20_000 }),
  dance('fxdancemir1', 'Neon Comet - Starlit Steps Dance Cover (Mirrored)', { channelId: 'UCfxminadance', channelTitle: 'Mina Dance [sample]', durationSec: 216, viewCount: 25_000 }),
  // D-139: its music video.
  dance('fxdancemv01', 'Neon Comet - Starlit Steps Official MV', { durationSec: 211, viewCount: 80_000 }),
  // D-113: more of the one-dancer channel: a song not in any noraebang channel, and a short.
  dance('fxminaoth01', 'Quiet Harbor - Paper Lantern Dance Cover by Mina', { channelId: 'UCfxminadance', channelTitle: 'Mina Dance [sample]', durationSec: 201, viewCount: 8000, searchText: 'paper lantern quiet harbor' }),
  dance('fxminashrt1', 'Starlit Steps challenge #shorts', { channelId: 'UCfxminadance', channelTitle: 'Mina Dance [sample]', durationSec: 30, viewCount: 50_000, searchText: 'starlit steps challenge' }),
];

/**
 * Entries for exercising failure handling. The ids starting with ERR / BLOCKED are understood by
 * the test double of the YouTube player (tests/support/fake-youtube.ts).
 */
export const FIXTURE_SPECIAL_VIDEOS: readonly FixtureVideo[] = [
  special('ERR100notfd', 'Player Test - removed video (Karaoke)'),
  special('ERR101embed', 'Player Test - playback on other sites disabled (Karaoke)'),
  special('ERR150embed', 'Player Test - playback on other sites disabled 150 (Karaoke)'),
  special('ERR005html5', 'Player Test - HTML5 player error (Karaoke)'),
  special('BLOCKEDauto', 'Player Test - autoplay blocked (Karaoke)'),
  special('fxnoembed01', 'Player Test - not embeddable (Karaoke)', { embeddable: false }),
  special('fxregionKR1', 'Player Test - blocked in Korea (Karaoke)', { blockedIn: ['KR'] }),
  special('fxonlyJP001', 'Player Test - only in Japan (Karaoke)', { allowedIn: ['JP'] }),
  special('fxlivenow01', 'Player Test - live broadcast (Karaoke)', { live: true, durationSec: null }),
  special('fxlongloop1', 'Player Test - three hour loop (Karaoke)', { durationSec: 10_800 }),
  special('fxreaction1', 'Player Test - karaoke reaction video'),
  special('fxnolength1', 'Player Test - unknown length (Karaoke)', { durationSec: null }),
  // One made-up song whose best-ranked backing videos are refused by the player ("the owner does
  // not allow playback on other websites") although the provider reports them as embeddable —
  // the situation found with the official channels of karaoke companies. The other videos play.
  ...REFUSED_SONG,
  ...VERSIONED_SONG,
  ...SINGER_SONGS,
  ...NOTICE_CHANNEL,
  ...DANCE_VIDEO_SONG,
];

export const FIXTURE_VIDEOS: readonly FixtureVideo[] = [...buildCatalog(), ...FIXTURE_SPECIAL_VIDEOS];
