/**
 * D-166 — which programs work right now, in the windows of the operator. Each window says so again
 * and again; one that is silent is forgotten, so nothing is shown as running that is not. In memory
 * only: after a restart the windows say it again.
 */
export const RUNNING_STEPS = ['review', 'dance', 'timing', 'scan', 'mv', 'pack'] as const;
/**
 * D-198, why a run ended. finished: nothing more could be done. stopped: a person stopped it here.
 * elsewhere: the power was switched off in another window. sharing: the tab was no longer shared.
 * left: its screen was left. error: it could not go on. renewed: the window takes up a new version of
 * the program and goes on (D-219).
 */
export const RUN_ENDS = ['finished', 'stopped', 'elsewhere', 'sharing', 'left', 'error', 'renewed'] as const;

export interface RunningWork {
  step: (typeof RUNNING_STEPS)[number];
  name: string;
  /** D-201: the page of this window was opened before the program was last changed: it still works by the rules of then. */
  old?: boolean;
  /** D-219: that window takes up the new version by itself, after the song it is at. */
  renews?: boolean;
}

/** A window in the background may speak only once a minute (browsers slow its timers). */
const SILENT_MS = 75_000;
const MAX_STRETCHES = 20;

export class RunningWorkService {
  private readonly stretches = new Map<string, RunningWork & { window: string; at: number }>();

  /** D-193: windows that are to stop, asked for on the live board. */
  private readonly stops = new Map<string, number>();

  /** `build`: what the server runs now ('' when not known: then no window is old). */
  constructor(
    private readonly now: () => number,
    private readonly build = '',
  ) {}

  /** `id` names one stretch of work in one window (`window`); null: it has ended. True: the window is to stop, said once. */
  say(id: string, work: RunningWork | null, window = id, build = '', renews = false): boolean {
    this.stretches.delete(id);
    if (!work) return false;
    this.stretches.set(id, { ...work, ...(this.build !== '' && build !== this.build ? { old: true, ...(renews ? { renews } : {}) } : {}), window, at: this.now() });
    for (const oldest of this.stretches.keys()) {
      if (this.stretches.size <= MAX_STRETCHES) break;
      this.stretches.delete(oldest);
    }
    const asked = this.stops.get(window);
    this.stops.delete(window);
    return asked !== undefined && this.now() - asked <= SILENT_MS;
  }

  /** Every window that works now stops when it speaks next, or only the one named (D-223). Returns how many. */
  stopAll(only?: string): number {
    this.list();
    const windows = new Set([...this.stretches.values()].map((one) => one.window).filter((window) => only === undefined || window === only));
    if (only === undefined) this.stops.clear();
    for (const window of windows) this.stops.set(window, this.now());
    return windows.size;
  }

  list(): RunningWork[] {
    for (const [id, { at }] of this.stretches) if (this.now() - at > SILENT_MS) this.stretches.delete(id);
    return [...this.stretches.values()].map(({ step, name, old, renews }) => ({ step, name, ...(old ? { old } : {}), ...(renews ? { renews } : {}) }));
  }
}
