import { faultCounts, type FactoryLine, type Running, type StepId } from './board';

/** D-195 — the live board in numbers, for a screen outside this site. Titles are in Korean, as on the board. */
export interface FactorySummary {
  /** A window of the operator works right now. */
  running: boolean;
  /** What is worked at right now; `step` may also be `review` (karaoke videos played one after another) or `pack`. */
  working: Array<{ step: Running['step']; song: string }>;
  songs: { total: number; waiting: number; products: number; review: number };
  stations: Array<{ id: StepId; title: string; state: 'running' | 'queued' | 'stopped' | 'idle' | 'unread'; passed: number; waiting: number; song: string; reason: string }>;
  /** Why songs are in the review store, the most frequent first. One song may have several. */
  reviewReasons: Array<{ text: string; songs: number }>;
}

export function factorySummary(line: FactoryLine, running: readonly Running[]): FactorySummary {
  const stations = line.stations.map(({ id, title, state, passed, held, now, sign }) => ({ id, title: title[0], state, passed, waiting: held.length, song: now, reason: sign?.[0].join(' ').trim() ?? '' }));
  return {
    running: running.length > 0,
    working: running.map(({ step, name }) => ({ step, song: name })),
    songs: { total: line.total, waiting: stations.reduce((sum, station) => sum + station.waiting, 0), products: line.products.length, review: line.review.length },
    stations,
    reviewReasons: faultCounts(line.review).map(({ text, songs }) => ({ text: text[0], songs })),
  };
}
