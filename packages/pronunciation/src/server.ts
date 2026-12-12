import { createRequire } from 'node:module';
import path from 'node:path';
import type { PinyinReader } from './chinese';
import type { PronunciationResources } from './engine';
import type { EnglishLookup } from './english';
import type { JapaneseToken, JapaneseTokenizer } from './japanese';

/**
 * Node-only: loads the three dictionaries the converters need, each on first use.
 *  - Japanese: kuromoji with the IPADIC dictionary (about 1.7 s and 350 MB of memory to load)
 *  - English:  CMU Pronouncing Dictionary (about 135,000 words)
 *  - Chinese:  pinyin-pro
 * A dictionary that fails to load is tried again on the next request.
 */
const require = createRequire(import.meta.url);

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null;
      throw error;
    });
    return pending;
  };
}

interface KuromojiTokenizer {
  tokenize(text: string): JapaneseToken[];
}
interface KuromojiModule {
  builder(options: { dicPath: string }): { build(callback: (error: Error | null, tokenizer: KuromojiTokenizer) => void): void };
}

async function loadJapanese(): Promise<JapaneseTokenizer> {
  const kuromoji = require('kuromoji') as KuromojiModule;
  const dicPath = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
  const tokenizer = await new Promise<KuromojiTokenizer>((resolve, reject) => {
    kuromoji.builder({ dicPath }).build((error, built) => (error ? reject(error) : resolve(built)));
  });
  return (text) => tokenizer.tokenize(text);
}

async function loadEnglish(): Promise<EnglishLookup> {
  const { dictionary } = (await import('cmu-pronouncing-dictionary')) as { dictionary: Record<string, string> };
  return (word) => (Object.prototype.hasOwnProperty.call(dictionary, word) ? dictionary[word] : undefined);
}

async function loadChinese(): Promise<PinyinReader> {
  const { pinyin } = await import('pinyin-pro');
  return (text) => pinyin(text, { toneType: 'symbol', type: 'array' });
}

export function createNodeResources(): PronunciationResources {
  return { japanese: once(loadJapanese), english: once(loadEnglish), chinese: once(loadChinese) };
}
