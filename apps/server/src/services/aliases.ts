import { namePairs, normalizeName, type NamePair } from '@gk/search';
import type { Db } from '../db';

/**
 * Names of one singer in other scripts ("크러쉬" = "Crush", "米津玄師" = "Kenshi Yonezu"), read
 * from video titles that carry both (see `namePairs`, D-087). A pair counts once two different
 * videos show it: one title whose singer and song are read the wrong way round cannot link a song
 * title to a singer. Pairs come from the reviewed channels' lists (read again every few minutes)
 * and from search results (kept in the database once confirmed). Nothing about visitors is kept.
 */

/** Different videos that must show a pair before it is used. */
export const ALIAS_CONFIRM_VIDEOS = 2;
/** Pairs seen once in search results, waiting for a second video (oldest dropped first). */
const SIGHTINGS_MAX = 50_000;
/** Confirmed pairs from search results kept at most. */
const LEARNED_MAX = 20_000;
/** The reviewed lists are read again for pairs after this long. */
const REVIEW_REREAD_MS = 10 * 60_000;
/** Other spellings of one search tried at most. */
const VARIANTS_MAX = 4;

export interface TitledVideo {
  videoId: string;
  title: string;
  channelTitle?: string | undefined;
}

export interface AliasServiceDeps {
  db: Db;
  now: () => number;
  /** The titles of the reviewed channels' videos. */
  reviewTitles?: () => Iterable<TitledVideo>;
  onError?: (error: unknown) => void;
}

const keyOf = (pair: NamePair): string => [normalizeName(pair[0]), normalizeName(pair[1])].sort().join('\u0000');

export class AliasService {
  private readonly learned = new Map<string, NamePair>();
  private readonly sightings = new Map<string, Set<string>>();
  private fromReview = new Map<string, NamePair>();
  private reviewReadAt = Number.NEGATIVE_INFINITY;
  /** First word of a name → the names starting with it and their other spelling (normalized). */
  private index: Map<string, Array<{ words: string[]; other: string }>> | null = null;

  constructor(private readonly deps: AliasServiceDeps) {}

  /** Reads the pairs confirmed earlier. */
  async load(): Promise<void> {
    const rows = await this.deps.db.query<{ name_a: string; name_b: string }>('SELECT name_a, name_b FROM artist_aliases ORDER BY learned_at DESC LIMIT $1', [LEARNED_MAX]);
    for (const row of rows) this.learned.set(keyOf([row.name_a, row.name_b]), [row.name_a, row.name_b]);
    this.index = null;
  }

  /** Reads the name pairs of videos a search returned. */
  learn(videos: readonly TitledVideo[]): void {
    for (const video of videos) {
      for (const pair of namePairs(video.title, video.channelTitle ?? '')) {
        const key = keyOf(pair);
        if (this.learned.has(key)) continue;
        const seen = this.sightings.get(key) ?? new Set<string>();
        seen.add(video.videoId);
        this.sightings.delete(key);
        if (seen.size < ALIAS_CONFIRM_VIDEOS) {
          this.sightings.set(key, seen);
          if (this.sightings.size > SIGHTINGS_MAX) this.sightings.delete(this.sightings.keys().next().value!);
          continue;
        }
        if (this.learned.size >= LEARNED_MAX) continue;
        this.learned.set(key, pair);
        this.index = null;
        const [a, b] = [...pair].sort((x, y) => normalizeName(x).localeCompare(normalizeName(y)));
        this.deps.db
          .query('INSERT INTO artist_aliases (name_a, name_b, learned_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [a, b, new Date(this.deps.now())])
          .catch((error: unknown) => this.deps.onError?.(error));
      }
    }
  }

  private readReview(): void {
    if (!this.deps.reviewTitles || this.deps.now() - this.reviewReadAt < REVIEW_REREAD_MS) return;
    this.reviewReadAt = this.deps.now();
    const seen = new Map<string, { pair: NamePair; videos: Set<string> }>();
    for (const video of this.deps.reviewTitles()) {
      for (const pair of namePairs(video.title, video.channelTitle ?? '')) {
        const key = keyOf(pair);
        const entry = seen.get(key) ?? { pair, videos: new Set<string>() };
        entry.videos.add(video.videoId);
        seen.set(key, entry);
      }
    }
    this.fromReview = new Map([...seen].filter(([, entry]) => entry.videos.size >= ALIAS_CONFIRM_VIDEOS).map(([key, entry]) => [key, entry.pair]));
    this.index = null;
  }

  private names(): Map<string, Array<{ words: string[]; other: string }>> {
    if (this.index) return this.index;
    const index = new Map<string, Array<{ words: string[]; other: string }>>();
    const add = (name: string, other: string) => {
      const words = normalizeName(name).split(' ');
      const list = index.get(words[0]!) ?? [];
      list.push({ words, other: normalizeName(other) });
      index.set(words[0]!, list);
    };
    for (const [a, b] of [...this.fromReview.values(), ...this.learned.values()]) {
      add(a, b);
      add(b, a);
    }
    this.index = index;
    return index;
  }

  /** The search with a singer's name written in their other known scripts ("크러쉬 sofa" → "crush sofa"). */
  variants(query: string): string[] {
    this.readReview();
    const words = normalizeName(query).split(' ').filter(Boolean);
    const index = this.names();
    const variants: string[] = [];
    for (let start = 0; start < words.length && variants.length < VARIANTS_MAX; start += 1) {
      for (const name of index.get(words[start]!) ?? []) {
        if (name.words.some((word, offset) => words[start + offset] !== word)) continue;
        // One syllable among other words is most often no name ("비 오는 날").
        if (name.words.length === 1 && name.words[0]!.length === 1 && words.length > 1) continue;
        const variant = [...words.slice(0, start), name.other, ...words.slice(start + name.words.length)].join(' ');
        if (!variants.includes(variant)) variants.push(variant);
        if (variants.length >= VARIANTS_MAX) break;
      }
    }
    return variants;
  }

  /** For the operator and tests: confirmed pairs (from the lists and from searches). */
  count(): number {
    this.readReview();
    return new Set([...this.fromReview.keys(), ...this.learned.keys()]).size;
  }
}
