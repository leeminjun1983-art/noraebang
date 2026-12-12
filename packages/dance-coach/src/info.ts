import { coverageOf, parseChoreography, type Choreography } from './choreography';
import { isDanceSupport, type DanceSupport } from './practice';

/**
 * M12 — what the server answers for one song (`GET /api/dance?videoId=`): what the song supports
 * (work order §14.4) and, when the operator registered choreography for it, that choreography.
 */
export interface DanceInfo {
  support: DanceSupport;
  choreography: { id: string; title: string; artist: string; document: Choreography } | null;
}

/** What every song gets when the server cannot be asked: the practice routine. */
export const BASIC_DANCE_INFO: DanceInfo = Object.freeze({ support: 'basic', choreography: null });

/** Read an answer from the network. Choreography that does not validate is dropped (the practice routine remains). */
export function sanitizeDanceInfo(raw: unknown): DanceInfo {
  if (typeof raw !== 'object' || raw === null) return BASIC_DANCE_INFO;
  const source = raw as { support?: unknown; choreography?: unknown };
  const support = isDanceSupport(source.support) ? source.support : 'basic';
  if (support === 'none') return { support, choreography: null };
  const given = (typeof source.choreography === 'object' && source.choreography !== null ? source.choreography : null) as { id?: unknown; title?: unknown; artist?: unknown; document?: unknown } | null;
  const parsed = given ? parseChoreography(given.document) : null;
  if (!given || !parsed || !parsed.ok) return { support: 'basic', choreography: null };
  return {
    support: coverageOf(parsed.value),
    choreography: { id: typeof given.id === 'string' ? given.id.slice(0, 40) : '', title: typeof given.title === 'string' ? given.title.slice(0, 200) : '', artist: typeof given.artist === 'string' ? given.artist.slice(0, 200) : '', document: parsed.value },
  };
}
