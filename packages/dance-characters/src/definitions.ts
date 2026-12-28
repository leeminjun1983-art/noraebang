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
  /** The other one of a pair (D-204): dances beside this character when two dance. */
  partner?: string;
}

const DEFAULT_BUILD: CharacterBuild = { arm: 0.033, leg: 0.045, torso: 0.085, depth: 0.06, neck: 0.026, hand: 0.036, foot: 0.036 };

/**
 * The ten performers (D-166), each with a face, hair and clothes of their own. The five ids
 * of D-092 are storage keys (saved choices, rooms and the operator's list keep working); the names
 * shown are the performers' names. Each has a rigged 3D model (model3d.ts); these entries are the
 * matching 2D figures, used when 3D is not available.
 */
const SLIM: Proportions = { ...DEFAULT_PROPORTIONS, legUpper: 0.245, legLower: 0.245, torso: 0.29, shoulderWidth: 0.28, hipWidth: 0.145, head: 0.082 };
const BROAD: Proportions = { ...DEFAULT_PROPORTIONS, legUpper: 0.245, legLower: 0.245, torso: 0.3, shoulderWidth: 0.32, hipWidth: 0.15, head: 0.082 };
const SLIM_BUILD: CharacterBuild = { ...DEFAULT_BUILD, arm: 0.029, leg: 0.04, torso: 0.076, hand: 0.032 };
const BROAD_BUILD: CharacterBuild = { ...DEFAULT_BUILD, arm: 0.033, leg: 0.044, torso: 0.088, hand: 0.035 };

/** Seya: violet twin tails with black bows, a wink and a grin, white hooded jacket. Also what is shown when another character cannot be used (§15). */
const BASIC: CharacterSpec = {
  id: 'basic',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#a67cbc', top: '#fcfbfd', bottom: '#dedbe8', shoes: '#a87ad0', accent: '#8a5cb8', eye: '#7a3fc0' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Veyr: layered navy hair with two pins, cool eyes, denim jacket. */
const IDOL: CharacterSpec = {
  id: 'idol',
  proportions: BROAD,
  colors: { skin: '#fee6d3', hair: '#364258', top: '#6388ac', bottom: '#3a3d48', shoes: '#f4f4f6', accent: '#fbfbfd', eye: '#4a78a4' },
  build: BROAD_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Haru: straight black hair cut level, red kimono top with a sash. */
const HARU: CharacterSpec = {
  id: 'haru',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#34302f', top: '#c83038', bottom: '#4a2430', shoes: '#f4efe8', accent: '#3a2a4c', eye: '#4a2a1e' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs', 'scarf'],
};

/** Onel: curly light brown bob, big round eyes, laughing, yellow knit. */
const NINJA: CharacterSpec = {
  id: 'ninja',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#c4925c', top: '#f8d468', bottom: '#86a3c4', shoes: '#f7f5f2', accent: '#dcae3c', eye: '#a0561c' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Nyra: long silver hair with a braid, calm half-closed eyes, black zip jacket. */
const ANIMAL: CharacterSpec = {
  id: 'animal',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#d6d4da', top: '#3a3a42', bottom: '#4a4b56', shoes: '#33343c', accent: '#b9bac4', eye: '#8682ba' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Bella: blond waves tied up with a red ribbon, sharp golden eyes, red leather jacket. */
const BELLA: CharacterSpec = {
  id: 'bella',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#ecd08e', top: '#bc2832', bottom: '#34323a', shoes: '#8e1c26', accent: '#2f2b33', eye: '#b0761a' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Tavi: short tousled red-brown hair, tanned, a wide grin, orange running vest. */
const ROBOT: CharacterSpec = {
  id: 'robot',
  proportions: SLIM,
  colors: { skin: '#dc9f76', hair: '#a04c30', top: '#fa8b3c', bottom: '#3c4966', shoes: '#fa9a50', accent: '#2f3c5c', eye: '#8f5220' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'none',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Mori: dark green hair tied over one shoulder, round glasses, green cardigan. */
const MORI: CharacterSpec = {
  id: 'mori',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#2a4c48', top: '#3a7a58', bottom: '#d8c8ae', shoes: '#7a5238', accent: '#fdfaf4', eye: '#3a7a42' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/** Cherry: pink bob with two braids and bows, large eyes, wide collar and pink dress. */
const CHERRY: CharacterSpec = {
  id: 'cherry',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#f2a4b8', top: '#f4b0c0', bottom: '#fbf4f6', shoes: '#d8748c', accent: '#e294a8', eye: '#c04a72' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs', 'skirt'],
};

/** Rena: long auburn waves parted at the side, earrings, beige coat over a black shirt. */
const RENA: CharacterSpec = {
  id: 'rena',
  proportions: SLIM,
  colors: { skin: '#fee6d3', hair: '#70403a', top: '#e6d8bf', bottom: '#3c3a44', shoes: '#5c2f28', accent: '#6a4a34', eye: '#702a24' },
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
};

/**
 * Smaller and larger bodies (D-204): the figure on the stage is as tall as its proportions add up
 * to. What a taller body adds is taken off the arms, so that hands held up stay in the usual view.
 */
const sized = (base: Proportions, k: number): Proportions => {
  const added = Math.max(0, (k - 1) * (base.legUpper + base.legLower + base.torso)) / 2;
  return {
    ...base,
    legUpper: base.legUpper * k,
    legLower: base.legLower * k,
    torso: base.torso * k,
    shoulderWidth: base.shoulderWidth * k,
    hipWidth: base.hipWidth * k,
    armUpper: base.armUpper - added,
    armLower: base.armLower - added,
  };
};
const TALL = sized(BROAD, 1.05);
const STURDY: Proportions = { ...sized(BROAD, 1.02), shoulderWidth: 0.35, hipWidth: 0.165 };
const SMALL = sized(SLIM, 0.86);
const TINY = sized(SLIM, 0.72);
const STURDY_BUILD: CharacterBuild = { ...DEFAULT_BUILD, arm: 0.04, leg: 0.052, torso: 0.1, hand: 0.038 };

/** What most of the second ten share; each entry below says what is different. */
const performer = (id: string, colors: CharacterColors, more: Partial<CharacterSpec> = {}): CharacterSpec => ({
  id,
  proportions: SLIM,
  colors,
  build: SLIM_BUILD,
  head: 'round',
  torso: 'round',
  sleeves: 'long',
  trousers: 'long',
  eyes: 'big',
  extras: ['bangs'],
  ...more,
});

/**
 * The second ten (D-204, "캐릭터 좀더 다양하게 애니풍으로 만들어줘"): different in height, build,
 * skin and kind, not only in face, hair and clothes.
 */
/** Luna: a small girl with cat ears and a tail, plum bob, hooded top and skirt. */
const LUNA = performer('luna', { skin: '#fee6d3', hair: '#4a3560', top: '#3a3448', bottom: '#8a5cb8', shoes: '#2c2838', accent: '#f4b0c8', eye: '#d89a20' }, { proportions: SMALL, extras: ['bangs', 'ears', 'tail', 'skirt'] });
/** Kai: tall, dark skin, swept-back silver hair, long slate coat. */
const KAI = performer('kai', { skin: '#8f5d40', hair: '#e4e4ea', top: '#4f5368', bottom: '#3f4252', shoes: '#34363f', accent: '#d8b25a', eye: '#d09a28' }, { proportions: TALL, build: BROAD_BUILD });
/** Teo: sturdy, red hair standing up over a white headband, sleeveless top. */
const TEO = performer('teo', { skin: '#e8b48c', hair: '#c8322c', top: '#26304a', bottom: '#8a8f9c', shoes: '#c8322c', accent: '#fbfbfd', eye: '#7a3a20' }, { proportions: STURDY, build: STURDY_BUILD, sleeves: 'none', extras: ['bangs', 'headband'] });
/** Ming: ginger hair in two buns, teal dress with a high collar and gold edges. */
const MING = performer('ming', { skin: '#fee6d3', hair: '#e08848', top: '#1f8a88', bottom: '#1f8a88', shoes: '#c89a3c', accent: '#e8bc58', eye: '#2a8a78' }, { proportions: sized(SLIM, 0.94), trousers: 'none', extras: ['bangs', 'buns', 'skirt'] });
/** Elia: an elf with long ears, very long pale green hair and a circlet, white and green dress. */
const ELIA = performer('elia', { skin: '#fff0e4', hair: '#cfe6d2', top: '#f6f8f2', bottom: '#8cc0a0', shoes: '#b99a5c', accent: '#d8b868', eye: '#3a9a68' }, { proportions: sized(SLIM, 1.03), extras: ['bangs', 'skirt'] });
/** Leo: a boy with blond curls and freckles, blue eyes, college jacket. */
const LEO = performer('leo', { skin: '#fbdcc4', hair: '#e8bc5c', top: '#28407a', bottom: '#c8b48c', shoes: '#f4f4f6', accent: '#f4efe2', eye: '#2f7ac0' }, { proportions: sized(BROAD, 0.93) });
/** Zara: dark skin, long braids with magenta ends tied up high, short jacket, shorts. */
const ZARA = performer('zara', { skin: '#7c4c34', hair: '#2a2024', top: '#e8488c', bottom: '#30303c', shoes: '#f4f4f6', accent: '#f0d050', eye: '#6a3c1c' }, { trousers: 'short' });
/** Momo: tiny, with long rabbit ears, white and pink hair, a big sky blue pullover. */
const MOMO = performer('momo', { skin: '#fee6d3', hair: '#fbf0f2', top: '#9cd0ec', bottom: '#fbfbfd', shoes: '#f4a4bc', accent: '#f8b8cc', eye: '#d84878' }, { proportions: TINY, extras: ['bangs', 'ears', 'tail'] });
/** Neo: hair half cyan, half pink, headphones, black and lime track top. */
const NEO = performer('neo', { skin: '#fee6d3', hair: '#48c0d8', top: '#26262e', bottom: '#26262e', shoes: '#b8e838', accent: '#b8e838', eye: '#c03a90' }, { extras: ['bangs', 'headphones'] });
/** Hangyeol: a boy in a pale blue hanbok, black hair in a topknot. */
const HANGYEOL = performer('hangyeol', { skin: '#fbdcc4', hair: '#26242a', top: '#a8c8e4', bottom: '#f4f1ea', shoes: '#3a3a44', accent: '#28407a', eye: '#3a2a24' }, { proportions: sized(BROAD, 0.97), build: BROAD_BUILD, extras: ['bangs', 'headband'] });

/**
 * A pair (D-204) for dances made for two, in the street clothes of the early nineties. Drawn for
 * this project: neither shows a real person.
 */
/**
 * A pair (D-204) for dances made for two, in the stage clothes of the early nineties. Drawn for
 * this project: no face, name, brand or lettering of real people or makers is copied.
 */
/** Roy: short black hair brushed up, narrow sunglasses, black high collar, racing shirt with stars and stripes, thick black gloves. */
const ROY = performer('roy', { skin: '#f2c6a2', hair: '#2e2a30', top: '#d8262e', bottom: '#2a2a32', shoes: '#24242a', accent: '#fbfaf8', eye: '#4a3020' }, { proportions: sized(BROAD, 1.02), build: BROAD_BUILD, partner: 'jet' });
/** Jet: goggles above parted black hair, denim jacket and wide jeans, white high collar, a big red rucksack. */
const JET = performer('jet', { skin: '#fbd8ba', hair: '#38302e', top: '#5580b8', bottom: '#6690c4', shoes: '#fbf9f6', accent: '#d8262e', eye: '#48291a' }, { build: BROAD_BUILD, proportions: BROAD, extras: ['bangs', 'headband'], partner: 'roy' });

export const BASIC_CHARACTER_ID = 'basic';
/** In the order they are offered, which is the order of the picture they follow (D-166), then the second ten and the pair (D-204). */
export const CHARACTERS: readonly CharacterSpec[] = Object.freeze([BASIC, IDOL, HARU, NINJA, ANIMAL, BELLA, ROBOT, MORI, CHERRY, RENA, LUNA, KAI, TEO, MING, ELIA, LEO, ZARA, MOMO, NEO, HANGYEOL, ROY, JET]);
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
 * The coach's partner comes first when it is offered (D-204).
 */
export function crewCharacters(coachId: string, catalog: CharacterCatalog, count: number): CharacterSpec[] {
  const partner = getCharacter(coachId)?.partner;
  const others = catalog.enabled
    .filter((id) => id !== coachId)
    .map(getCharacter)
    .filter((spec): spec is CharacterSpec => spec !== null)
    .sort((a, b) => Number(b.id === partner) - Number(a.id === partner));
  const pool = others.length > 0 ? others : [getCharacter(coachId) ?? BASIC_CHARACTER];
  return Array.from({ length: Math.max(0, count - 1) }, (_, index) => pool[index % pool.length]!);
}

/** D-204: this character is one of a pair and the other one is offered too. */
export function hasPartner(id: string, catalog: CharacterCatalog): boolean {
  const partner = getCharacter(id)?.partner;
  return partner !== undefined && catalog.enabled.includes(partner);
}

/** D-204: the offered pair for a dance made for two (the first of the two leads), or null when either is not offered. */
export function offeredPair(catalog: CharacterCatalog): string | null {
  return catalog.enabled.find((id) => hasPartner(id, catalog)) ?? null;
}
