import type { z } from 'zod';
import { defineSetting, loadWith, parseWith, type LoadedSetting, type ParseResult } from './registry';
import { KeywordProfilesSchema, SearchRulesSchema } from '@gk/search/schemas';
import { FeatureFlagsSchema } from './schemas/features';
import { ThemesConfigSchema } from './schemas/themes';
import { LyricsConfigSchema, PronunciationConfigSchema } from './schemas/pronunciation';
import { RoomsConfigSchema } from './schemas/rooms';
import { AdsConfigSchema } from './schemas/ads';
import { MicrophoneConfigSchema } from './schemas/microphone';
import { DanceConfigSchema } from './schemas/dance';
import { ReviewConfigSchema } from './schemas/review';
import { DanceLearnConfigSchema } from './schemas/dance-learn';

export * from './registry';
export * from './schemas/features';
export * from './schemas/themes';
export * from './schemas/pronunciation';
export * from './schemas/rooms';
export * from './schemas/ads';
export * from './schemas/microphone';
export * from './schemas/dance';
export * from './schemas/review';
export * from './schemas/dance-learn';
export * from './public';

/**
 * All operator-editable settings. Module-specific schemas live in their own packages and are
 * registered here, so the admin dashboard and the server share one source of truth.
 */
export const SETTINGS = {
  features: defineSetting({
    key: 'features',
    module: 'M14',
    title: 'Feature switches',
    titleKo: '기능 활성화·비활성화',
    description: 'Turn individual features on or off without redeploying.',
    descriptionKo: '다시 배포하지 않고 기능을 하나씩 켜거나 끕니다.',
    schema: FeatureFlagsSchema,
  }),
  'themes.config': defineSetting({
    key: 'themes.config',
    module: 'M11',
    title: 'Design skins',
    titleKo: '디자인 스킨',
    description: 'Enabled skins, default skin and color overrides (contrast is validated).',
    descriptionKo: '제공할 스킨, 기본 스킨, 색상 조정을 관리합니다 (글자 대비를 자동 검사합니다).',
    schema: ThemesConfigSchema,
  }),
  'search.rules': defineSetting({
    key: 'search.rules',
    module: 'M02',
    title: 'Search ranking and exclusion rules',
    titleKo: '검색 우선순위·제외 규칙',
    description: 'Weights per video type, trusted noraebang sources, excluded words and channels, cache time and the daily quota budget.',
    descriptionKo: '영상 유형별 가중치, 신뢰 채널, 제외 단어·채널, 캐시 시간, 하루 API 사용 한도를 관리합니다.',
    schema: SearchRulesSchema,
  }),
  'search.keywordProfiles': defineSetting({
    key: 'search.keywordProfiles',
    module: 'M02',
    title: 'Search keyword profiles per country',
    titleKo: '국가별 검색 키워드 프로필',
    description: 'Noraebang keywords, brand keywords and quick searches per country. Brand names are search keywords only.',
    descriptionKo: '국가별 노래방 키워드, 브랜드 키워드, 빠른 검색어를 관리합니다. 브랜드명은 검색 키워드로만 쓰입니다.',
    schema: KeywordProfilesSchema,
  }),
  'lyrics.config': defineSetting({
    key: 'lyrics.config',
    module: 'M05',
    title: 'Lyrics sources',
    titleKo: '가사 제공 설정',
    description: 'The built-in lyrics of public-domain traditional songs and the licensed lyrics provider (when one is connected) can be switched off. Lyrics you registered yourself are always used.',
    descriptionKo: '저작권이 소멸한 전통곡의 내장 가사와, 연결된 가사 제공 업체(있을 때)를 끌 수 있습니다. 직접 등록한 가사는 항상 사용됩니다.',
    schema: LyricsConfigSchema,
  }),
  'pronunciation.config': defineSetting({
    key: 'pronunciation.config',
    module: 'M06',
    title: 'Pronunciation lyrics',
    titleKo: '발음 가사 설정',
    description: 'Converters that are offered, and the script each app language gets by default.',
    descriptionKo: '제공할 변환기와, 앱 표시 언어별로 기본으로 보여 줄 문자를 정합니다.',
    schema: PronunciationConfigSchema,
  }),
  'rooms.config': defineSetting({
    key: 'rooms.config',
    module: 'M08',
    title: 'Rooms (TV link and remotes)',
    titleKo: '룸 설정 (TV 연결·리모컨)',
    description: 'How many people fit in a room, how many rooms the server keeps, when an unused room is removed, and what guests may do in a new room.',
    descriptionKo: '한 룸의 최대 인원, 서버가 유지할 룸 수, 쓰지 않는 룸을 지우는 시간, 새 룸에서 손님에게 허용할 조작을 정합니다.',
    schema: RoomsConfigSchema,
  }),
  'dance.config': defineSetting({
    key: 'dance.config',
    module: 'M12',
    title: 'Dance Coach and characters',
    titleKo: '댄스 코치·캐릭터 설정',
    description: 'Characters on offer and the default character, practice moves for songs without registered choreography, the default tempo, the 3D view, and where the pose model for camera analysis is loaded from.',
    descriptionKo: '제공할 캐릭터와 기본 캐릭터, 안무가 등록되지 않은 곡의 기본 연습 동작 제공 여부, 기본 템포, 3D 화면 사용 여부, 카메라 분석용 자세 인식 모델을 불러올 위치를 정합니다.',
    schema: DanceConfigSchema,
  }),
  'dance.learn': defineSetting({
    key: 'dance.learn',
    module: 'M12',
    title: 'Choreography learning: singers first',
    titleKo: '안무 익히기: 먼저 익힐 가수',
    description: 'Singers whose songs automatic learning takes first (matched in the titles of noraebang videos; give the Korean and the Latin spelling).',
    descriptionKo: '자동 익히기가 먼저 익힐 가수입니다. 노래방 영상 제목에서 찾으므로 한글과 영문 표기를 모두 적어 주세요.',
    schema: DanceLearnConfigSchema,
  }),
  'ads.config': defineSetting({
    key: 'ads.config',
    module: 'M15',
    title: 'Ad spaces and house promotions',
    titleKo: '광고 영역·자체 홍보',
    description: 'Which ad spaces are shown, the built-in notes about the service, your own promotions, and the external ad provider (none is connected unless one is named here and built in).',
    descriptionKo: '보여 줄 광고 영역, 서비스 자체 안내, 직접 쓴 홍보 문구, 외부 광고 제공자(여기에 지정하고 앱에 포함된 경우에만 연결됨)를 관리합니다.',
    schema: AdsConfigSchema,
  }),
  'review.config': defineSetting({
    key: 'review.config',
    module: 'M14',
    title: 'Review queue pace',
    titleKo: '검수 속도',
    description: 'How many videos the review queue may play within 24 hours and the pause between two videos.',
    descriptionKo: '검수함이 24시간 동안 틀어 볼 수 있는 곡 수와 곡 사이 쉬는 시간을 정합니다.',
    schema: ReviewConfigSchema,
  }),
  'microphone.config': defineSetting({
    key: 'microphone.config',
    module: 'M09',
    title: 'Phone microphone (experimental)',
    titleKo: '휴대폰 마이크 (실험 기능)',
    description: 'STUN servers the browsers may ask for their public address, and how many microphones a screen plays at once. Without a STUN server the microphone works between devices on the same network only; a relay (TURN) server is not configured here.',
    descriptionKo: '브라우저가 공인 주소를 알아낼 때 쓰는 STUN 서버와, 화면 한 대가 동시에 재생하는 마이크 수입니다. STUN 서버가 없으면 같은 네트워크 안의 기기끼리만 연결됩니다. 중계(TURN) 서버는 여기서 설정하지 않습니다.',
    schema: MicrophoneConfigSchema,
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]['schema']>;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export function isSettingKey(key: unknown): key is SettingKey {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(SETTINGS, key);
}

export function defaultSetting<K extends SettingKey>(key: K): SettingValue<K> {
  return SETTINGS[key].schema.parse({}) as SettingValue<K>;
}

export function parseSetting<K extends SettingKey>(key: K, raw: unknown): ParseResult<SettingValue<K>> {
  return parseWith(SETTINGS[key].schema, raw) as ParseResult<SettingValue<K>>;
}

export function loadSetting<K extends SettingKey>(key: K, raw: unknown): LoadedSetting<SettingValue<K>> {
  return loadWith(SETTINGS[key].schema, raw) as LoadedSetting<SettingValue<K>>;
}
