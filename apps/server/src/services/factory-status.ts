import { factoryLine, factorySummary, type BoardSources, type FactorySummary } from '@gk/dance-board';
import type { ServerContext } from '../context';

type Parts = Omit<BoardSources, 'running'>;
type Services = Pick<ServerContext, 'songWork' | 'danceFinds' | 'learned' | 'learnQueue' | 'danceRepair' | 'danceProblems'>;

/** What the live board counts, each part read by itself: the dashboard and the status read the same. */
export const boardParts = (ctx: Services) => ({
  work: () => ctx.songWork.board(),
  finds: () => ctx.danceFinds.list(),
  learned: () => ctx.learned.learnedList(),
  links: () => ctx.learned.songLinks(),
  attempts: () => ctx.learnQueue.learnAttempts(),
  repairs: () => ctx.danceRepair.states(),
  problems: async () => (await ctx.danceProblems.board()).open,
});

/** However often it is asked: the database is read once in this time, */
const COUNT_MS = 30_000;
/** or, when another song or step is worked at (or the last reading failed), after this. */
const CHANGED_MS = 5_000;

/**
 * D-195 — the live board for a screen outside. Who works is always as of now; the counts are read
 * from the database seldom, and once for all who ask at the same time.
 */
export class FactoryStatusService {
  private last: { at: number; working: string; parts: Promise<Parts>; failed: boolean } | null = null;

  constructor(private readonly deps: Services & Pick<ServerContext, 'running' | 'now'>) {}

  async read(): Promise<FactorySummary & { now: string; countedAt: string }> {
    const { running, now } = this.deps;
    const at = now();
    const works = running.list();
    const working = JSON.stringify(works);
    const age = this.last ? at - this.last.at : Number.POSITIVE_INFINITY;
    if (!this.last || age >= COUNT_MS || (age >= CHANGED_MS && (this.last.failed || this.last.working !== working))) {
      const reading = { at, working, parts: this.count(), failed: false };
      reading.parts.catch(() => {
        reading.failed = true;
      });
      this.last = reading;
    }
    const { parts, at: countedAt } = this.last;
    const line = factoryLine({ ...(await parts), running: works });
    if (!line) throw new Error('The live board could not be counted');
    return { now: new Date(at).toISOString(), countedAt: new Date(countedAt).toISOString(), ...factorySummary(line, works) };
  }

  /** All of it or nothing: with a part missing the numbers would be others than on the board. */
  private async count(): Promise<Parts> {
    const read = boardParts(this.deps);
    const [work, finds, learned, links, attempts, repairs, problems] = await Promise.all([read.work(), read.finds(), read.learned(), read.links(), read.attempts(), read.repairs(), read.problems()]);
    return { work, finds, learned, links, attempts, repairs, problems };
  }
}
