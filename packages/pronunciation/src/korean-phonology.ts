import { decomposeSyllable } from './hangul';

/**
 * How written Korean is pronounced (표준 발음법), as far as rules can tell without knowing the
 * words: liaison, ㅎ merging, palatalisation, nasalisation, liquid assimilation and the seven
 * possible syllable-final sounds. The result is the base of both the romanisation and the
 * katakana transcription.
 *
 * Known limits (no dictionary of words is used): sound changes that depend on the word itself —
 * ㄴ-insertion (알약 → [알략]), tensing after ㄴ/ㅁ verb stems (신고 → [신꼬]), compound-word
 * boundaries (겉옷 → [거돋]) and the reading of 의 as [에]/[이] — are not applied, apart from a
 * few very common words listed below.
 */
export interface Sound {
  /** Initial consonant ('ㅇ' = none). */
  initial: string;
  medial: string;
  /** One of the seven final sounds ㄱ ㄴ ㄷ ㄹ ㅁ ㅂ ㅇ, or ''. */
  final: string;
  /** The initial is pronounced tense after a stop (학교 → [학꾜]); spelled plain. */
  tensed: boolean;
}

/** The sound a final consonant has at the end of a word or before another consonant. */
const FINAL_SOUND: Record<string, string> = {
  '': '',
  ㄱ: 'ㄱ', ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㄳ: 'ㄱ', ㄺ: 'ㄱ',
  ㄴ: 'ㄴ', ㄵ: 'ㄴ', ㄶ: 'ㄴ',
  ㄷ: 'ㄷ', ㅅ: 'ㄷ', ㅆ: 'ㄷ', ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: 'ㄷ',
  ㄹ: 'ㄹ', ㄼ: 'ㄹ', ㄽ: 'ㄹ', ㄾ: 'ㄹ', ㅀ: 'ㄹ',
  ㅁ: 'ㅁ', ㄻ: 'ㅁ',
  ㅂ: 'ㅂ', ㅍ: 'ㅂ', ㅄ: 'ㅂ', ㄿ: 'ㅂ',
  ㅇ: 'ㅇ',
};

/** Double finals before a vowel: the first part stays, the second starts the next syllable. */
const SPLIT_FINAL: Record<string, [string, string]> = {
  ㄳ: ['ㄱ', 'ㅅ'], ㄵ: ['ㄴ', 'ㅈ'], ㄺ: ['ㄹ', 'ㄱ'], ㄻ: ['ㄹ', 'ㅁ'], ㄼ: ['ㄹ', 'ㅂ'],
  ㄽ: ['ㄹ', 'ㅅ'], ㄾ: ['ㄹ', 'ㅌ'], ㄿ: ['ㄹ', 'ㅍ'], ㅄ: ['ㅂ', 'ㅅ'],
};

/** Finals that contain ㅎ and what is left of them once ㅎ has merged or dropped. */
const H_FINAL: Record<string, string> = { ㅎ: '', ㄶ: 'ㄴ', ㅀ: 'ㄹ' };

const ASPIRATED: Record<string, string> = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅈ: 'ㅊ', ㅂ: 'ㅍ' };
const NASAL_OF: Record<string, string> = { ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ' };
const TENSABLE = new Set(['ㄱ', 'ㄷ', 'ㅂ', 'ㅅ', 'ㅈ']);
const STOPS = new Set(['ㄱ', 'ㄷ', 'ㅂ']);
/** Vowels before which ㄷ/ㅌ become ㅈ/ㅊ (같이 → [가치], 붙여 → [부쳐]). */
const PALATAL_VOWELS = new Set(['ㅣ', 'ㅕ']);
/** Nouns whose ㄺ stays [ㄱ] before ㄱ (닭고기); verb stems give [ㄹ] there (읽고 → [일꼬]). */
const RG_NOUNS = new Set(['닭', '흙', '칡', '삵', '슭']);

/**
 * Very common words whose pronunciation no rule predicts, respelled as they sound.
 * Matched at the start of a word; the respelling is then processed like any other text.
 */
const RESPELL: ReadonlyArray<[string, string]> = [
  ['맛없', '마덦'],
  ['멋없', '머덦'],
  ['꽃잎', '꼰닙'],
  ['깻잎', '깬닙'],
  ['나뭇잎', '나문닙'],
  ['겉옷', '거돋'],
  ['헛웃', '허둣'],
];

/**
 * 못 (cannot) and 첫 (first) keep their end sound [ㄷ] before a word that starts with a vowel:
 * 못 잊어 → [모디저], 첫인상 → [처딘상]. Before a particle the written ㅅ is heard instead
 * (못이 → [모시]), so the usual particles are left alone.
 */
const D_PREFIXES = new Set(['못', '첫']);
const PARTICLE_STARTS = new Set(['이', '을', '은', '에', '의', '으']);

function respell(word: string): string {
  for (const [written, spoken] of RESPELL) {
    if (word.startsWith(written)) return spoken + word.slice(written.length);
  }
  return word;
}

/** True when the word starts with 못 / 첫 followed by a vowel that does not start a particle. */
function startsWithDPrefix(syllables: readonly string[]): boolean {
  const [first, second] = syllables;
  return first !== undefined && second !== undefined && D_PREFIXES.has(first) && !PARTICLE_STARTS.has(second) && decomposeSyllable(second)?.initial === 'ㅇ';
}

/**
 * Pronunciation of one run of Hangul syllables (a word without spaces). Characters that are not
 * Hangul syllables must be split off by the caller.
 */
export function pronounceKorean(word: string): Sound[] {
  const syllables = Array.from(respell(word));
  const jamo = syllables.map((char) => decomposeSyllable(char));
  if (jamo.some((entry) => entry === null)) throw new Error('pronounceKorean expects Hangul syllables only');
  const sounds: Sound[] = jamo.map((entry) => ({ initial: entry!.initial, medial: entry!.medial, final: entry!.final, tensed: false }));
  // 못 잊어 → [모디저]: the prefix keeps its end sound, and that ㄷ is not palatalised.
  const wordBoundaryAfterFirst = startsWithDPrefix(syllables);
  if (wordBoundaryAfterFirst) sounds[0]!.final = 'ㄷ';

  for (let k = 0; k < sounds.length; k += 1) {
    const current = sounds[k]!;
    const next = sounds[k + 1];
    if (!next) {
      current.final = FINAL_SOUND[current.final] ?? '';
      break;
    }
    const written = current.final;
    const syllable = syllables[k]!;

    if (next.initial === 'ㅇ') {
      // ---- the next syllable starts with a vowel: the final consonant moves over (연음) ----
      if (written === '' || written === 'ㅇ') continue;
      if (written in H_FINAL) {
        // ㅎ is silent between vowels: 좋아 → [조아], 많아 → [마나], 싫어 → [시러].
        const rest = H_FINAL[written]!;
        current.final = '';
        if (rest) next.initial = rest;
        continue;
      }
      if (PALATAL_VOWELS.has(next.medial) && (written === 'ㄷ' || written === 'ㅌ' || written === 'ㄾ') && !(k === 0 && wordBoundaryAfterFirst)) {
        current.final = written === 'ㄾ' ? 'ㄹ' : '';
        next.initial = written === 'ㄷ' ? 'ㅈ' : 'ㅊ';
        continue;
      }
      const split = SPLIT_FINAL[written];
      if (split) {
        current.final = split[0];
        next.initial = split[1];
        // 값이 → [갑씨], 넋이 → [넉씨]: ㅅ after a stop is tense.
        if (split[1] === 'ㅅ' && STOPS.has(split[0])) next.tensed = true;
        continue;
      }
      current.final = '';
      next.initial = written;
      continue;
    }

    // ---- the next syllable starts with a consonant ----
    let final = written;
    if (final in H_FINAL) {
      const rest = H_FINAL[final]!;
      if (next.initial in ASPIRATED && next.initial !== 'ㅂ') {
        // 좋다 → [조타], 많고 → [만코], 싫지 → [실치]
        next.initial = ASPIRATED[next.initial]!;
        current.final = rest;
        continue;
      }
      if (next.initial === 'ㅅ') {
        // 좋소 → [조쏘]
        next.initial = 'ㅆ';
        current.final = rest;
        continue;
      }
      if (next.initial === 'ㄴ') {
        // 놓는 → [논는], 않는 → [안는], 뚫는 → [뚤른]
        final = rest || 'ㄴ';
      } else if (rest) {
        final = rest;
      }
    } else if (next.initial === 'ㅎ') {
      // 축하 → [추카], 못하다 → [모타다], 맞히다 → [마치다], 앉히다 → [안치다], 읽히다 → [일키다]
      const split = SPLIT_FINAL[final];
      const last = split ? split[1] : final;
      const sound = last === 'ㅈ' ? 'ㅈ' : FINAL_SOUND[last];
      if (sound && sound in ASPIRATED) {
        // 닫히다 → [다치다], 굳혀 → [구쳐]: ㄷ + 히 is palatalised as well.
        const palatal = (final === 'ㄷ' || final === 'ㅌ') && PALATAL_VOWELS.has(next.medial);
        next.initial = palatal ? 'ㅊ' : ASPIRATED[sound]!;
        current.final = split ? split[0] : '';
        continue;
      }
    }

    let sound = FINAL_SOUND[final] ?? '';
    if (final === 'ㄺ' && next.initial === 'ㄱ' && !RG_NOUNS.has(syllable)) sound = 'ㄹ';
    if (final === 'ㄼ' && syllable === '밟') sound = 'ㅂ';

    if (STOPS.has(sound)) {
      if (next.initial === 'ㄴ' || next.initial === 'ㅁ') {
        // 국물 → [궁물], 닫는 → [단는], 밥물 → [밤물]
        sound = NASAL_OF[sound]!;
      } else if (next.initial === 'ㄹ') {
        // 독립 → [동닙], 협력 → [혐녁]
        sound = NASAL_OF[sound]!;
        next.initial = 'ㄴ';
      } else if (TENSABLE.has(next.initial)) {
        // 학교 → [학꾜], 국밥 → [국빱]
        next.tensed = true;
      }
    } else if ((sound === 'ㅁ' || sound === 'ㅇ') && next.initial === 'ㄹ') {
      // 종로 → [종노], 담력 → [담녁]
      next.initial = 'ㄴ';
    } else if (sound === 'ㄴ' && next.initial === 'ㄹ') {
      // 신라 → [실라]
      sound = 'ㄹ';
    } else if (sound === 'ㄹ' && next.initial === 'ㄴ') {
      // 설날 → [설랄]
      next.initial = 'ㄹ';
    } else if (final in SPLIT_FINAL && TENSABLE.has(next.initial)) {
      // 넓다 → [널따], 읽고 → [일꼬], 앉다 → [안따], 젊다 → [점따]: tense after a reduced double final.
      next.tensed = true;
    }
    current.final = sound;
  }
  return sounds;
}
