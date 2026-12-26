import type { ChartSong } from '@gk/search';

/**
 * D-177 — the noraebang chart of Korea: what is sung most in TJ noraebang, as TJ Media publishes
 * it on its website (TOP 100). The page's own public request is used, once an hour at most; only
 * the rank, the song's name and the singer are read. This is no partnership and no licence — the
 * screens name the source and say so.
 */
const TJ_CHART_URL = 'https://www.tjmedia.com/legacy/api/topAndHot100';
/** The site takes up to ten seconds to answer. */
const TIMEOUT_MS = 45_000;
const DAY = 86_400_000;
const SONGS_MAX = 100;
/** Fewer than this is a broken answer, not a chart. */
const SONGS_MIN = 10;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** The site's names carry invisible characters. */
const clean = (value: unknown): string => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 200) : '');
const seoulDay = (at: number): string => new Date(at + 9 * 3_600_000).toISOString().slice(0, 10);

/** The songs of an answer, by rank; throws when it is not a chart. */
export function parseTjChart(body: unknown): ChartSong[] {
  const data = isObject(body) && body.resultCode === '99' && isObject(body.resultData) ? body.resultData : null;
  const songs = new Map<number, ChartSong>();
  for (const item of Array.isArray(data?.items) ? (data.items as unknown[]) : []) {
    if (!isObject(item)) continue;
    const rank = Number(item.rank);
    const song = { rank, title: clean(item.indexTitle), artist: clean(item.indexSong) };
    if (Number.isInteger(rank) && rank >= 1 && rank <= SONGS_MAX && song.title && song.artist && !songs.has(rank)) songs.set(rank, song);
  }
  if (songs.size < SONGS_MIN) throw new Error('The TJ chart answer holds no chart');
  return [...songs.values()].sort((a, b) => a.rank - b.rank);
}

/**
 * The newest chart: yesterday's and today's singing. The current day alone is refused until the
 * site has counted it, so the day before is always asked for as well.
 */
export async function fetchTjChart(now: number, fetchImpl: typeof fetch): Promise<ChartSong[]> {
  const response = await fetchImpl(TJ_CHART_URL, {
    method: 'POST',
    body: new URLSearchParams({ chartType: 'TOP', searchStartDate: seoulDay(now - DAY), searchEndDate: seoulDay(now), strType: '' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The TJ chart answered ${response.status}`);
  return parseTjChart(await response.json());
}
