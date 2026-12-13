/**
 * Delay between singing into the phone and hearing it from the screen — an estimate from what
 * the connection reports. It leaves out what cannot be measured from a web page: the speakers,
 * a television's sound processing, Bluetooth. The real delay is this or more.
 */
export interface LatencyParts {
  /** Round trip of the audio connection in ms (`currentRoundTripTime` of the active path). */
  roundTripMs: number | null;
  /** How long the screen holds sound back to smooth the network, in ms. */
  jitterBufferMs: number | null;
}

/** Capturing, encoding (20 ms frames), decoding and playing on ordinary devices: about this much, never measured. */
export const DEVICE_DELAY_MS = 60;

/** Null until both ends have reported something. */
export function estimateLatencyMs(parts: LatencyParts): number | null {
  if (parts.roundTripMs === null || !Number.isFinite(parts.roundTripMs) || parts.roundTripMs < 0) return null;
  const buffer = parts.jitterBufferMs !== null && Number.isFinite(parts.jitterBufferMs) && parts.jitterBufferMs >= 0 ? parts.jitterBufferMs : 0;
  return Math.round(parts.roundTripMs / 2 + buffer + DEVICE_DELAY_MS);
}

export type LatencyGrade = 'good' | 'fair' | 'poor';
/** Up to `good` singers hardly notice; from `poor` on singing in time is not realistic. */
export const LATENCY_LIMITS = { goodMs: 100, poorMs: 250 } as const;

export function latencyGrade(ms: number): LatencyGrade {
  if (ms <= LATENCY_LIMITS.goodMs) return 'good';
  if (ms < LATENCY_LIMITS.poorMs) return 'fair';
  return 'poor';
}

/** Keeps the last few estimates and reports their middle value, so the number on screen does not jump. */
export function createLatencyMeter(size = 5): { add(ms: number): number; value(): number | null; reset(): void } {
  let samples: number[] = [];
  const middle = () => {
    if (samples.length === 0) return null;
    const sorted = [...samples].sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) / 2)] ?? null;
  };
  return {
    add(ms) {
      samples = [...samples, ms].slice(-size);
      return middle() ?? ms;
    },
    value: middle,
    reset() {
      samples = [];
    },
  };
}
