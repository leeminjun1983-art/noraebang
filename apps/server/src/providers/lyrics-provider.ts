import type { LicensedLyricsProvider } from '@gk/lyrics';
import type { Env } from '../env';

/**
 * M05 — the licensed lyrics provider of this server (work order §7.3).
 *
 * None is connected, and none can be until there is a contract with a lyrics provider
 * (docs/KNOWN_ISSUES.md, X-M05-01): the adapter has to be written against that provider's API
 * and the terms of the contract (credit line, what may be stored, which countries).
 *
 * To connect one:
 *  1. implement `LicensedLyricsProvider` (`@gk/lyrics`) in this folder — `find()` answers
 *     `ProviderLyrics` with the provider's own id of the lyrics, the right ("licensed") and the
 *     credit line the contract requires, or null when it has nothing;
 *  2. read its key from an environment variable declared in `env.ts` (never from the settings
 *     or the code) and return the adapter here when the key is set;
 *  3. cover it in `tests/integration/lyrics.test.ts` the way the stand-in provider is covered.
 *
 * The rest is in place and tested with a stand-in: the lookup order (operator's lyrics →
 * provider → built-in songs), the check of every answer, time-outs and failures that never
 * reach the singer, the operator's on/off switch, and nothing of a provider's lyrics being
 * written to the database.
 */
export function connectLyricsProvider(_env: Env): LicensedLyricsProvider | null {
  return null;
}
