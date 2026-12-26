import type { ApiUsageService } from './api-usage';

/** A free server falls asleep after 15 minutes without a visit. */
export const AWAKE_EVERY_MS = 10 * 60_000;
/**
 * A free account has 750 server hours a month; when they are used up the site is off until the next
 * month. The server visits itself for at most 500 of them, the rest is for visitors and restarts.
 */
export const AWAKE_VISITS_PER_MONTH = (500 * 3_600_000) / AWAKE_EVERY_MS;
const TRIES = 3;
const TRY_AGAIN_MS = 60_000;
const TIMEOUT_MS = 30_000;
const PROVIDER = 'render';
const ENDPOINT = 'keep-awake';

/** D-175 — while the server still has songs to put right, it visits its own public address so that it does not fall asleep. */
export class KeepAwakeService {
  private running = false;

  constructor(
    private readonly deps: {
      /** The server's public address: only a visit from outside counts. Without one nothing is done. */
      url: string | undefined;
      needed: () => Promise<boolean>;
      apiUsage: ApiUsageService;
      fetch?: typeof fetch;
      wait?: (ms: number) => Promise<void>;
    },
  ) {}

  /** Whether the server was visited. */
  async visit(): Promise<boolean> {
    const { url, apiUsage } = this.deps;
    if (!url || this.running) return false;
    this.running = true;
    try {
      if ((await apiUsage.callsThisMonth(PROVIDER, ENDPOINT)) >= AWAKE_VISITS_PER_MONTH || !(await this.deps.needed())) return false;
      for (let left = TRIES; left > 0; left -= 1) {
        const ok = await this.request(new URL('/api/health', url));
        await apiUsage.record(PROVIDER, ENDPOINT, 0, ok);
        if (ok) return true;
        if (left > 1) await (this.deps.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref())))(TRY_AGAIN_MS);
      }
      return false;
    } finally {
      this.running = false;
    }
  }

  private async request(url: URL): Promise<boolean> {
    try {
      const response = await (this.deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }

  startMaintenance(onError?: (error: unknown) => void): () => void {
    if (!this.deps.url) return () => undefined;
    const timer = setInterval(() => void this.visit().catch((error: unknown) => onError?.(error)), AWAKE_EVERY_MS);
    timer.unref();
    return () => clearInterval(timer);
  }
}
