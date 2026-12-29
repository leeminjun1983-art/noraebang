import { Session, type Profiler } from 'node:inspector/promises';
import { PerformanceObserver } from 'node:perf_hooks';

/**
 * D-234 — which work keeps the server from answering, measured on the server itself. Two repairs
 * were made from guesses and copies of the site, and the stops stayed: here the real one is
 * watched for a minute, only when it is asked for (REPORT_KEY).
 */
export interface Stop {
  /** Seconds after the watching began. */
  atSec: number;
  ms: number;
  /** What the process computed in it. Far less than `ms`: the host gave it no time. */
  cpuMs: number;
  /** Of it, clearing memory. */
  gcMs: number;
  /** The program's own functions that were under way, with those they called, longest first. */
  within: Array<{ name: string; ms: number }>;
  /** Where the time itself went. */
  self: Array<{ name: string; ms: number }>;
}
export interface StopReport {
  seconds: number;
  cpuMs: number;
  memoryMb: number;
  heapMb: number;
  stops: Stop[];
  /** The same for the whole time, stops or not. */
  all: Pick<Stop, 'within' | 'self'>;
}

const TICK_MS = 50;
const SAMPLE_US = 5_000;
const STOPS_MAX = 20;
const micros = (): number => Number(process.hrtime.bigint() / 1000n);

/** Reads what ran between two moments out of a profile. */
export function workIn(profile: Profiler.Profile, from: number, to: number): Pick<Stop, 'within' | 'self'> {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const above = new Map(profile.nodes.flatMap((node) => (node.children ?? []).map((child) => [child, node.id] as const)));
  const nameOf = ({ callFrame: { functionName, url, lineNumber } }: Profiler.ProfileNode) => `${functionName || '?'} ${url.split('/').pop()}:${lineNumber + 1}`;
  const own = new Map<number, number>();
  let at = profile.startTime;
  (profile.samples ?? []).forEach((id, i) => {
    const before = at;
    at += profile.timeDeltas?.[i] ?? 0;
    const inside = Math.min(at, to) - Math.max(before, from);
    if (inside > 0) own.set(id, (own.get(id) ?? 0) + inside / 1000);
  });
  const self = new Map<string, number>();
  const within = new Map<string, number>();
  for (const [id, ms] of own) {
    const name = nameOf(nodes.get(id)!);
    self.set(name, (self.get(name) ?? 0) + ms);
    const seen = new Set<string>();
    for (let one: number | undefined = id; one !== undefined; one = above.get(one)) {
      const node = nodes.get(one)!;
      const { url, functionName } = node.callFrame;
      const key = nameOf(node);
      if (url === '' || url.startsWith('node:') || functionName === '' || seen.has(key)) continue;
      seen.add(key);
      within.set(key, (within.get(key) ?? 0) + ms);
    }
  }
  const top = (list: Map<string, number>, count: number) => [...list].sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, ms]) => ({ name, ms: Math.round(ms) }));
  return { within: top(within, 20), self: top(self, 8) };
}

let watching = false;

/** Null: somebody watches already. */
export async function watchStops(seconds: number, atLeastMs = 300): Promise<StopReport | null> {
  if (watching) return null;
  watching = true;
  const session = new Session();
  const found: Array<{ from: number; to: number; cpuMs: number }> = [];
  const cleared: Array<{ from: number; ms: number }> = [];
  const observer = new PerformanceObserver((list) => {
    // On the clock of `performance.now()`.
    const zero = micros() - performance.now() * 1000;
    for (const entry of list.getEntries()) cleared.push({ from: zero + entry.startTime * 1000, ms: entry.duration });
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: SAMPLE_US });
    await session.post('Profiler.start');
    observer.observe({ entryTypes: ['gc'] });
    const began = micros();
    const cpu = process.cpuUsage();
    let last = began;
    let used = cpu;
    timer = setInterval(() => {
      const now = micros();
      const usage = process.cpuUsage();
      if (now - last > (atLeastMs + TICK_MS) * 1000) found.push({ from: last, to: now, cpuMs: (usage.user + usage.system - used.user - used.system) / 1000 });
      last = now;
      used = usage;
    }, TICK_MS);
    await new Promise((done) => setTimeout(done, seconds * 1000));
    clearInterval(timer);
    const total = process.cpuUsage(cpu);
    const ended = micros();
    const { profile } = await session.post('Profiler.stop');
    const memory = process.memoryUsage();
    return {
      seconds: Math.round((ended - began) / 1e6),
      cpuMs: Math.round((total.user + total.system) / 1000),
      memoryMb: Math.round(memory.rss / 1e6),
      heapMb: Math.round(memory.heapUsed / 1e6),
      stops: found.sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, STOPS_MAX).map(({ from, to, cpuMs }) => ({
        atSec: Math.round((from - began) / 1e5) / 10,
        ms: Math.round((to - from) / 1000),
        cpuMs: Math.round(cpuMs),
        gcMs: Math.round(cleared.filter((one) => one.from >= from && one.from < to).reduce((sum, one) => sum + one.ms, 0)),
        ...workIn(profile, from, to),
      })),
      all: workIn(profile, began, ended),
    };
  } finally {
    clearInterval(timer);
    observer.disconnect();
    session.disconnect();
    watching = false;
  }
}
