import { hexToRgb, isHexColor, SKIN_COLOR_KEYS } from './contrast';
import { DEFAULT_SKIN_ID, getSkin, SKINS } from './skins';
import type { SkinColorOverrides, SkinColors, SkinDefinition } from './types';

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Flatten a skin into CSS custom properties.
 * Colors are emitted as space-separated RGB channels so Tailwind can apply alpha:
 * `rgb(var(--gk-color-primary) / 0.5)`.
 */
export function skinToCssVars(skin: SkinDefinition): Record<string, string> {
  const t = skin.tokens;
  const vars: Record<string, string> = {};
  for (const [key, value] of Object.entries(t.colors)) {
    vars[`--gk-color-${kebab(key)}`] = hexToRgb(value).join(' ');
  }
  vars['--gk-font-sans'] = t.font.sans;
  vars['--gk-font-display'] = t.font.display;
  vars['--gk-font-mono'] = t.font.mono;
  for (const [key, value] of Object.entries(t.radius)) vars[`--gk-radius-${key}`] = value;
  for (const [key, value] of Object.entries(t.shadow)) vars[`--gk-shadow-${key}`] = value;
  vars['--gk-motion-fast'] = t.motion.fast;
  vars['--gk-motion-normal'] = t.motion.normal;
  vars['--gk-motion-slow'] = t.motion.slow;
  vars['--gk-motion-ease'] = t.motion.easing;
  vars['--gk-motion-decorative'] = t.motion.decorative ? '1' : '0';
  vars['--gk-space-gap'] = t.spacing.gap;
  vars['--gk-space-pad'] = t.spacing.pad;
  vars['--gk-space-pad-lg'] = t.spacing.padLg;
  return vars;
}

function block(selector: string, skin: SkinDefinition): string {
  const body = Object.entries(skinToCssVars(skin))
    .map(([k, v]) => `${k}:${v};`)
    .join('');
  return `${selector}{color-scheme:${skin.scheme};${body}}`;
}

/**
 * CSS for all skins. The default skin is applied to `:root`, every skin to `:root[data-skin="<id>"]`.
 * Inlined into the document head at build time, so there is no flash when the saved skin is applied.
 */
export function skinsToCss(skins: readonly SkinDefinition[] = SKINS, defaultId: string = DEFAULT_SKIN_ID): string {
  const fallback = skins.find((s) => s.id === defaultId) ?? skins[0];
  if (!fallback) return '';
  return [block(':root', fallback), ...skins.map((s) => block(`:root[data-skin="${s.id}"]`, s))].join('\n');
}

/** Apply admin color overrides to a built-in skin. Unknown keys and invalid colors are ignored. */
export function applyColorOverrides(skin: SkinDefinition, overrides: SkinColorOverrides | undefined | null): SkinDefinition {
  if (!overrides) return skin;
  const colors: SkinColors = { ...skin.tokens.colors };
  for (const key of SKIN_COLOR_KEYS) {
    const value = overrides[key];
    if (isHexColor(value)) colors[key] = value;
  }
  return { ...skin, tokens: { ...skin.tokens, colors } };
}

export interface ThemeRuntimeConfig {
  enabled: readonly string[];
  defaultSkin: string;
  overrides: Readonly<Record<string, SkinColorOverrides>>;
}

/** Resolve the skins that are actually offered, given the operator's configuration. */
export function resolveSkins(config: ThemeRuntimeConfig | null | undefined): { skins: SkinDefinition[]; defaultId: string } {
  const enabledIds = config?.enabled?.length ? config.enabled : SKINS.map((s) => s.id);
  let skins = SKINS.filter((s) => enabledIds.includes(s.id)).map((s) => applyColorOverrides(s, config?.overrides?.[s.id]));
  if (skins.length === 0) skins = [getSkin(DEFAULT_SKIN_ID)];
  const defaultId = skins.some((s) => s.id === config?.defaultSkin) ? config!.defaultSkin : skins[0]!.id;
  return { skins, defaultId };
}
