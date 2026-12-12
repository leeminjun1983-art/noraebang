/** The converters themselves (no dictionaries inside; they are passed in as resources). */
export { createPronunciationEngine, type EngineOptions, type PronunciationEngine, type PronunciationResources } from './engine';
export { koreanToLatin } from './korean-latin';
export { koreanToKatakana } from './korean-katakana';
export { pronounceKorean } from './korean-phonology';
export { kanaToHangul, kanaToRomaji } from './japanese-kana';
export { japaneseToHangul, japaneseToRomaji, type JapaneseToken, type JapaneseTokenizer } from './japanese';
export { arpabetToHangul } from './english-arpabet';
export { englishWordToHangul, normalizeEnglishWord, type EnglishLookup } from './english';
export { chineseToPinyin, type PinyinReader } from './chinese';
export { splitRuns, normalizeWidth } from './scripts';
