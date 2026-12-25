import { DEFAULT_PROPORTIONS, type Proportions } from '@gk/dance-coach';

/**
 * M13 — what a dance character looks like (work order §15). Plain data: body lengths, colors,
 * shapes and extras. A character never contains motion — every character is drawn from the joint
 * positions of the common rig, so every character can dance every move, and a new character is
 * one more entry in this file.
 *
 * None of the characters shows a real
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

/**
 * The Vesper cast (D-092, drawn as in an animation since D-166): five adult stage performers. The ids are the storage keys of the five
 * character slots (saved choices, rooms and the operator's list keep working); the names shown
 * are the performers' names. Each slot has a rigged 3D model (model3d.ts); these entries are the
 * matching 2D figures, used when 3D is not available.
 */
const SLIM: Proportions = { ...DEFAULT_PROPORTIONS, legUpper: 0.245, legLower: 0.245, torso: 0.29, shoulderWidth: 0.28, hipWidth: 0.145, head: 0.082 };
const BROAD: Proportions = { ...DEFAULT_PROPORTIONS, legUpper: 0.245, legLower: 0.245, torso: 0.3, shoulderWidth: 0.32, hipWidth: 0.15, head: 0.082 };
const SLIM_BUILD: CharacterBuild = { ...DEFAULT_BUILD, arm: 0.029, leg: 0.04, torso: 0.076, hand: 0.032 };
const BROAD_BUILD: CharacterBuild = { ...DEFAULT_BUILD, arm: 0.033, leg: 0.044, torso: 0.088, hand: 0.035 };

/** Seya, centre vocal: violet twin tails, pearl bolero, amethyst flares, gold trim. Also what is shown when another character cannot be used (§15). */
const BASIC: CharacterSpec = {
  id: 'basic',
  proportions: SLIM,
  colors: { skin: '#efbcaa', hair: '#63428c', top: '#fff6f1', bottom: '#7955b3', shoes: '#e7ccfa', accent: '#e6b75c', eye: '#6a3bb0' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Veyr, leader: sapphire coat with frost-blue lapels, ivory trousers. */
const IDOL: CharacterSpec = {
  id: 'idol',
  proportions: BROAD,
  colors: { skin: '#e6af93', hair: '#303d66', top: '#386cc4', bottom: '#f3dfbd', shoes: '#465271', accent: '#6889c8', eye: '#3a8fd0' },
  build: BROAD_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs', 'scarf'],
};

/** Tavi, street dance: sleeveless tangerine racing vest, graphite trousers, copper ponytail. */
const ROBOT: CharacterSpec = {
  id: 'robot',
  proportions: SLIM,
  colors: { skin: '#ca8968', hair: '#8f442d', top: '#f88434', bottom: '#525965', shoes: '#ff9b4a', accent: '#d8e6ed', eye: '#7a4a20' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'none',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs', 'headband'],
};

/** Onel, main dance: seafoam denim jacket over a white knit, indigo denim, honey curls. */
const NINJA: CharacterSpec = {
  id: 'ninja',
  proportions: BROAD,
  colors: { skin: '#eab993', hair: '#b97c36', top: '#65c9af', bottom: '#466f9f', shoes: '#dce8e1', accent: '#a4b7c5', eye: '#6a4a2a' },
  build: BROAD_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Nyra, rap: short cherry jacket, black pleated skirt over tights, silver bob with a red strand. */
const ANIMAL: CharacterSpec = {
  id: 'animal',
  proportions: SLIM,
  colors: { skin: '#f0c0b5', hair: '#c9c9db', top: '#c83d50', bottom: '#454253', shoes: '#9e3c50', accent: '#d04458', eye: '#b03050' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs', 'skirt'],
};

/** Haru (D-166): short black bob, white knit, light blue jeans. */
const HARU: CharacterSpec = {
  id: 'haru',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#2e2d31', top: '#fbfaf8', bottom: '#86a3c4', shoes: '#f7f5f2', accent: '#dfdfe9', eye: '#8c4f2c' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Rena (D-166): long brown hair, cream jacket over a black shirt, dark jeans. */
const RENA: CharacterSpec = {
  id: 'rena',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#4b3029', top: '#f0e9dc', bottom: '#4c566e', shoes: '#f7f5f2', accent: '#3a3842', eye: '#8c4f2c' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

export const BASIC_CHARACTER_ID = 'basic';
/** In the order they are offered: Seya, Veyr, Tavi, Onel, Nyra (D-092), Haru, Rena (D-166). */
export const CHARACTERS: readonly CharacterSpec[] = Object.freeze([BASIC, IDOL, ROBOT, NINJA, ANIMAL, HARU, RENA]);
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

/**
 * D-108 — the characters dancing beside the coach: the other offered characters in catalog order
 * (repeated when there are too few), `count` in all with the coach, so `count - 1` of them.
 */
export function crewCharacters(coachId: string, catalog: CharacterCatalog, count: number): CharacterSpec[] {
  const others = catalog.enabled.filter((id) => id !== coachId).map(getCharacter).filter((spec): spec is CharacterSpec => spec !== null);
  const pool = others.length > 0 ? others : [getCharacter(coachId) ?? BASIC_CHARACTER];
  return Array.from({ length: Math.max(0, count - 1) }, (_, index) => pool[index % pool.length]!);
}
