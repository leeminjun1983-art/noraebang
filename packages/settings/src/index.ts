import type { z } from 'zod';
import { defineSetting, loadWith, parseWith, type LoadedSetting, type ParseResult } from './registry';
import { FeatureFlagsSchema } from './schemas/features';
import { ThemesConfigSchema } from './schemas/themes';

export * from './registry';
export * from './schemas/features';
export * from './schemas/themes';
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
