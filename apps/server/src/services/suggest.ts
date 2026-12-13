import { rankSuggestions, suggestKey, type SuggestCandidate } from '@gk/search';
import type { Db } from '../db';

/**
 * Search suggestions while typing (M02). Sources, none of which costs provider quota per keystroke:
 *  - searches that people ran before and that found something (kept as text + counter only;
 *    offered to others once the same text was searched at least twice, so that a one-off
 *    personal text is never shown to anyone else);
 *  - the popular chart and quick searches the start screen already shows for the country.
 * The visitor's own recent searches and favorites are added in the browser.
 */
export interface SuggestServiceDeps {
  db: Db;
  now: () => number;
  /** Titles the start screen shows for a country (already cached by the search service). */
  startScreenTitles: (country: string | null) => Promise<string[]>;
}

const DAY = 86_400_000;
const TERM_TTL_MS = 90 * DAY;
const MAX_TERMS = 20_000;
const MAX_TERM_LENGTH = 60;
/** A stored search is offered to other visitors only after it was searched this often. */
export const SUGGEST_MIN_COUNT = 2;
const START_SCREEN_MEMO_MS = 10 * 60_000;
const PRUNE_INTERVAL_MS = 12 * 3_600_000;

export class SuggestService {
  private readonly terms = new Map<string, { text: string; count: number }>();
  private readonly startScreen = new Map<string, { at: number; titles: string[] }>();
  private loaded = false;
  load(): Promise<void> {
    return this.serial(() => this.loadNow());
  }
  /** Remember a search that found something. Addresses and very long texts are not song names. */
  record(query: string): Promise<void> {
    return this.serial(() => this.recordNow(query));
  }
  /** Forget every remembered search. Returns how many were removed. */
  clear(): Promise<number> {
    return this.serial(() => this.clearNow());
  }
  prune(): Promise<void> {
    return this.serial(() => this.pruneNow());
  }

  /**
   * Reads and writes run one after another: a reload (start-up, clean-up timer) that overlapped a
   * write could otherwise replace the memory copy with a snapshot taken before that write.
   */
  private tail: Promise<unknown> = Promise.resolve();
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  constructor(private readonly deps: SuggestServiceDeps) {}

  private async loadNow(): Promise<void> {
    const rows = await this.deps.db.query<{ key: string; display: string; count: number }>('SELECT key, display, count FROM search_terms WHERE last_at > $1 ORDER BY count DESC LIMIT $2', [
      new Date(this.deps.now() - TERM_TTL_MS),
      MAX_TERMS,
    ]);
    this.terms.clear();
    for (const row of rows) this.terms.set(row.key, { text: row.display, count: Number(row.count) || 0 });
    this.loaded = true;
  }

  /** Remember a search that found something. Addresses and very long texts are not song names. */
  private async recordNow(query: string): Promise<void> {
    const text = query.trim().replace(/\s+/g, ' ');
    const key = suggestKey(text);
    if (key.length < 2 || text.length > MAX_TERM_LENGTH || /https?:|www\.|\.com\b|@/i.test(text)) return;
    if (!this.loaded) await this.loadNow();
    const known = this.terms.get(key);
    if (!known && this.terms.size >= MAX_TERMS) return;
    this.terms.set(key, { text, count: (known?.count ?? 0) + 1 });
    await this.deps.db.query(
      `INSERT INTO search_terms (key, display, count, last_at) VALUES ($1, $2, 1, $3)
       ON CONFLICT (key) DO UPDATE SET display = EXCLUDED.display, count = search_terms.count + 1, last_at = EXCLUDED.last_at`,
      [key, text, new Date(this.deps.now())],
    );
  }

  private async startScreenTitles(country: string | null): Promise<string[]> {
    const key = country ?? '';
    const memo = this.startScreen.get(key);
    if (memo && this.deps.now() - memo.at < START_SCREEN_MEMO_MS) return memo.titles;
    let titles: string[] = [];
    try {
      titles = await this.deps.startScreenTitles(country);
    } catch {
      titles = memo?.titles ?? [];
    }
    this.startScreen.set(key, { at: this.deps.now(), titles });
    return titles;
  }

  async suggest(input: string, country: string | null, limit = 8): Promise<string[]> {
    if (!suggestKey(input)) return [];
    if (!this.loaded) await this.load();
    const candidates: SuggestCandidate[] = [];
    for (const term of this.terms.values()) if (term.count >= SUGGEST_MIN_COUNT) candidates.push({ text: term.text, weight: term.count });
    for (const title of await this.startScreenTitles(country)) candidates.push({ text: title, weight: 1 });
    return rankSuggestions(input, candidates, limit);
  }

  /** What the operator sees: how many searches are remembered and the most frequent ones. */
  async adminView(limit = 50): Promise<{ total: number; minCount: number; ttlDays: number; terms: Array<{ text: string; count: number; offered: boolean }> }> {
    if (!this.loaded) await this.load();
    const terms = [...this.terms.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
      .map((term) => ({ text: term.text, count: term.count, offered: term.count >= SUGGEST_MIN_COUNT }));
    return { total: this.terms.size, minCount: SUGGEST_MIN_COUNT, ttlDays: TERM_TTL_MS / DAY, terms };
  }

  /** Forget every remembered search. Returns how many were removed. */
  private async clearNow(): Promise<number> {
    const removed = await this.deps.db.query<{ key: string }>('DELETE FROM search_terms RETURNING key');
    await this.loadNow();
    return removed.length;
  }

  private async pruneNow(): Promise<void> {
    await this.deps.db.query('DELETE FROM search_terms WHERE last_at <= $1', [new Date(this.deps.now() - TERM_TTL_MS)]);
    await this.loadNow();
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    const run = (): void => {
      this.prune().catch((error: unknown) => onError?.(error));
    };
    run();
    const timer = setInterval(run, PRUNE_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  }
}
