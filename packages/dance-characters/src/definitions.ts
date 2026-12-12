import { DEFAULT_PROPORTIONS, type Proportions } from '@gk/dance-coach';

/**
 * M13 — what a dance character looks like (work order §15). Plain data: body lengths, colors,
 * shapes and extras. A character never contains motion — every character is drawn from the joint
 * positions of the common rig, so every character can dance every move, and a new character is
 * one more entry in this file.
 *
 * All five characters are original designs made of simple shapes. None of them shows a real
 * person (work order §15 "실제 유명인의 얼굴이나 모습을 허가 없이 복제하지 않는다").
 */

export interface CharacterColors {
  /** Body where no clothes cover it. */
  skin: string;
  hair: string;
  top: string;
  bottom: string;
  shoes: string;
  /** Details: bands, lights, inner ears. */
  accent: string;
  eye: string;
}

export interface CharacterBuild {
  /** Radius of the upper arm (the forearm is a little thinner). */
  arm: number;
  /** Radius of the thigh. */
  leg: number;
  /** Radius of the torso (round) or half its width at the chest (block). */
  torso: number;
  /** Half the depth of a block torso. */
  depth: number;
  neck: number;
  hand: number;
  foot: number;
}

/**
 * Extras are drawn from the same joints and frames as the body:
 *   ears       round ears on top of the head            tail       a short tail behind the pelvis
 *   belly      a light patch on the front of the torso  snout      a muzzle with a nose
 *   antenna    a rod with a light on the head           visor      a light bar instead of eyes
 *   chestLight a light on the chest                     headphones a band over the head with two cups
 *   headband   a band round the head with two tails     mask       cloth over the lower face
 *   scarf      cloth round the neck with a tail         buns       two hair buns
 *   bangs      hair over the forehead and the back of the head
 *   skirt      a flared band round the hips
 */
export const CHARACTER_EXTRAS = ['ears', 'tail', 'belly', 'snout', 'antenna', 'visor', 'chestLight', 'headphones', 'headband', 'mask', 'scarf', 'buns', 'bangs', 'skirt'] as const;
export type CharacterExtra = (typeof CHARACTER_EXTRAS)[number];

export interface CharacterSpec {
  id: string;
  proportions: Proportions;
  colors: CharacterColors;
  build: CharacterBuild;
  /** Round shapes or boxes for head and torso (limbs are always round). */
  head: 'round' | 'block';
  torso: 'round' | 'block';
  /** How far the top covers the arms, and the bottom the legs. */
  sleeves: 'long' | 'short' | 'none';
  trousers: 'long' | 'short' | 'none';
  eyes: 'dots' | 'big' | 'none';
  extras: readonly CharacterExtra[];
}

const DEFAULT_BUILD: CharacterBuild = { arm: 0.033, leg: 0.045, torso: 0.085, depth: 0.06, neck: 0.026, hand: 0.036, foot: 0.036 };

/** The basic dancer: a friendly practice figure. Also what is shown when another character cannot be used (§15). */
const BASIC: CharacterSpec = {
  id: 'basic',
  proportions: DEFAULT_PROPORTIONS,
  colors: { skin: '#d7d2f4', hair: '#3b3f6b', top: '#5468ff', bottom: '#2a2f52', shoes: '#f5f6fa', accent: '#ffd24a', eye: '#23264a' },
  build: DEFAULT_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'short',
  trousers: 'long',
  eyes: 'dots',
  extras: ['headphones'],
};

/** A stage performer in a bright outfit: hair buns, a flared skirt, boots. */
const IDOL: CharacterSpec = {
  id: 'idol',
  proportions: { ...DEFAULT_PROPORTIONS, legUpper: 0.245, legLower: 0.245, torso: 0.28, shoulderWidth: 0.27, hipWidth: 0.14, head: 0.09 },
  colors: { skin: '#ffdcc8', hair: '#ff6fae', top: '#fff0b8', bottom: '#7a5cff', shoes: '#ffffff', accent: '#ffc531', eye: '#4a2d5c' },
  build: { ...DEFAULT_BUILD, arm: 0.029, leg: 0.04, torso: 0.076, hand: 0.033 },
  head: 'round',
  torso: 'round',
  sleeves: 'short',
  trousers: 'short',
  eyes: 'big',
  extras: ['bangs', 'buns', 'skirt'],
};

/** A toy robot: boxes, a light bar for eyes, an antenna. */
const ROBOT: CharacterSpec = {
  id: 'robot',
  proportions: { ...DEFAULT_PROPORTIONS, shoulderWidth: 0.34, hipWidth: 0.16, torso: 0.29, neck: 0.03, head: 0.088, armUpper: 0.16, armLower: 0.15 },
  colors: { skin: '#b9c6da', hair: '#56627a', top: '#8fa1bd', bottom: '#56627a', shoes: '#3a4458', accent: '#49e3ff', eye: '#49e3ff' },
  build: { ...DEFAULT_BUILD, arm: 0.03, leg: 0.04, torso: 0.1, depth: 0.07, neck: 0.022, hand: 0.04, foot: 0.04 },
  head: 'block',
  torso: 'block',
  sleeves: 'none',
  trousers: 'none',
  eyes: 'none',
  extras: ['visor', 'antenna', 'chestLight'],
};

/** A ninja in dark cloth with a red band and scarf. (Not black: the figure has to stand out on a dark stage.) */
const NINJA: CharacterSpec = {
  id: 'ninja',
  proportions: { ...DEFAULT_PROPORTIONS, shoulderWidth: 0.29, head: 0.086 },
  colors: { skin: '#f1cba7', hair: '#343a4c', top: '#454d66', bottom: '#343a4c', shoes: '#262b3a', accent: '#e5484d', eye: '#1c1f28' },
  build: { ...DEFAULT_BUILD, arm: 0.031, leg: 0.043, torso: 0.08 },
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'dots',
  extras: ['mask', 'headband', 'scarf'],
};

/** A round little bear: big head, short limbs, round ears. */
const ANIMAL: CharacterSpec = {
  id: 'animal',
  proportions: { ...DEFAULT_PROPORTIONS, legUpper: 0.165, legLower: 0.165, foot: 0.045, footLength: 0.1, hipWidth: 0.17, torso: 0.3, shoulderWidth: 0.3, neck: 0.012, head: 0.135, armUpper: 0.145, armLower: 0.135, hand: 0.05 },
  colors: { skin: '#f0a04b', hair: '#f0a04b', top: '#f0a04b', bottom: '#f0a04b', shoes: '#c97a2b', accent: '#fff1d6', eye: '#3a2412' },
  build: { arm: 0.046, leg: 0.06, torso: 0.125, depth: 0.1, neck: 0.04, hand: 0.05, foot: 0.052 },
  head: 'round',
  torso: 'round',
  sleeves: 'none',
  trousers: 'none',
  eyes: 'big',
  extras: ['ears', 'snout', 'belly', 'tail'],
};

export const BASIC_CHARACTER_ID = 'basic';
/** In the order they are offered (work order §15: 아이돌 스타일, 로봇, 닌자, 귀여운 동물, 기본 댄서). */
export const CHARACTERS: readonly CharacterSpec[] = Object.freeze([BASIC, IDOL, ROBOT, NINJA, ANIMAL]);
export const CHARACTER_IDS: readonly string[] = CHARACTERS.map((character) => character.id);
export const BASIC_CHARACTER: CharacterSpec = BASIC;

export const isCharacterId = (value: unknown): value is string => typeof value === 'string' && CHARACTER_IDS.includes(value);

export function getCharacter(id: string): CharacterSpec | null {
  return CHARACTERS.find((character) => character.id === id) ?? null;
}

/** Which characters the operator offers (work order §17 "캐릭터 관리"). */
export interface CharacterCatalog {
  enabled: string[];
  defaultId: string;
}

export function defaultCharacterCatalog(): CharacterCatalog {
  return { enabled: [...CHARACTER_IDS], defaultId: BASIC_CHARACTER_ID };
}

/** Read a catalog from the network or a cache. The basic dancer is always there: it is the fallback. */
export function sanitizeCharacterCatalog(raw: unknown): CharacterCatalog {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as { enabled?: unknown; defaultId?: unknown };
  const listed = Array.isArray(source.enabled) ? source.enabled.filter(isCharacterId) : [...CHARACTER_IDS];
  const enabled = CHARACTER_IDS.filter((id) => id === BASIC_CHARACTER_ID || listed.includes(id));
  const defaultId = isCharacterId(source.defaultId) && enabled.includes(source.defaultId) ? source.defaultId : BASIC_CHARACTER_ID;
  return { enabled, defaultId };
}

export interface ResolvedCharacter {
  spec: CharacterSpec;
  /**
   * Why the character on screen is not the chosen one:
   *   unavailable  the chosen character is not offered (any more)
   * Null when the choice (or, without a choice, the operator's default) is shown.
   */
  fallback: 'unavailable' | null;
}

/**
 * The character to show for a saved choice (work order §15): the choice when it is offered, the
 * operator's default when nothing was chosen, and the default (or the basic dancer) when the
 * chosen one cannot be used.
 */
export function resolveCharacter(chosenId: string | null, catalog: CharacterCatalog): ResolvedCharacter {
  const offered = (id: string | null): CharacterSpec | null => (id && catalog.enabled.includes(id) ? getCharacter(id) : null);
  const standard = offered(catalog.defaultId) ?? BASIC_CHARACTER;
  if (chosenId === null) return { spec: standard, fallback: null };
  const chosen = offered(chosenId);
  return chosen ? { spec: chosen, fallback: null } : { spec: standard, fallback: 'unavailable' };
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Problems of a character definition (empty = fine). Used by the tests of the built-in characters. */
export function validateCharacter(spec: CharacterSpec): string[] {
  const problems: string[] = [];
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(spec.id)) problems.push('id');
  for (const [name, value] of Object.entries(spec.proportions)) if (!(typeof value === 'number' && value > 0 && value < 1)) problems.push(`proportions.${name}`);
  for (const [name, value] of Object.entries(spec.build)) if (!(typeof value === 'number' && value > 0 && value < 0.5)) problems.push(`build.${name}`);
  for (const [name, value] of Object.entries(spec.colors)) if (!HEX.test(value)) problems.push(`colors.${name}`);
  for (const extra of spec.extras) if (!(CHARACTER_EXTRAS as readonly string[]).includes(extra)) problems.push(`extras.${extra}`);
  return problems;
}
