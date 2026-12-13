/** M09 operator settings. Plain data for the browser; the server validates the same shape with its schema. */
export interface MicrophoneConfig {
  /**
   * STUN servers the browsers may ask for their public address (for example
   * "stun:stun.example.com:3478"). Empty: none is contacted, and the microphone works between
   * devices on the same network only.
   */
  stunUrls: string[];
  /** Microphones a screen plays at once. */
  maxSenders: number;
}

export const MIC_SENDER_RANGE = [1, 4] as const;
export const MIC_STUN_LIMIT = 4;
/** "stun:host" or "stun:host:port". TURN (a relay with an account) is not configured here. */
export const STUN_URL_PATTERN = /^stuns?:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/i;

export const defaultMicrophoneConfig = (): MicrophoneConfig => ({ stunUrls: [], maxSenders: 2 });

/** Forgiving reader for the browser: anything unexpected falls back to the defaults. */
export function sanitizeMicrophoneConfig(raw: unknown): MicrophoneConfig {
  const fallback = defaultMicrophoneConfig();
  if (typeof raw !== 'object' || raw === null) return fallback;
  const source = raw as Record<string, unknown>;
  const urls = Array.isArray(source.stunUrls) ? [...new Set(source.stunUrls.filter((url): url is string => typeof url === 'string' && STUN_URL_PATTERN.test(url)))].slice(0, MIC_STUN_LIMIT) : fallback.stunUrls;
  const max = source.maxSenders;
  return {
    stunUrls: urls,
    maxSenders: typeof max === 'number' && Number.isInteger(max) && max >= MIC_SENDER_RANGE[0] && max <= MIC_SENDER_RANGE[1] ? max : fallback.maxSenders,
  };
}
