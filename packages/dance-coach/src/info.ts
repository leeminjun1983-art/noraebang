import { coverageOf, parseChoreography, type Choreography } from './choreography';
import { isDanceSupport, type DanceSupport } from './practice';

/**
 * M12 — what the server answers for one song (`GET /api/dance?videoId=`): what the song supports
 * (work order §14.4) and, when the operator registered choreography for it, that choreography.
 */
export interface DanceInfo {
  support: DanceSupport;
  choreography: { id: string; title: string; artist: string; document: Choreography } | null;
  /**
   * D-104: choreography was learned from the song's dance video (`GET /api/dance/learned`). The
   * coach then dances that, and nothing else.
   */
  learned: boolean;
  /** Where the learned moves start against this song's video, in seconds (set by the operator; a visitor's own shift is added). */
  learnedOffsetSec?: number;
  /** D-202: the dance video it was learned from shows a dance for two. */
  duet?: boolean;
}

/** What a song gets when the coach has nothing to dance for it. */
export const NO_DANCE_INFO: DanceInfo = Object.freeze({ support: 'none', choreography: null, learned: false });

/** What every song gets when the server cannot be asked: the practice routine. */
export const BASIC_DANCE_INFO: DanceInfo = Object.freeze({ support: 'basic', choreography: null, learned: false });

/** Read an answer from the network. Choreography that does not validate is dropped (the practice routine remains). */
export function sanitizeDanceInfo(raw: unknown): DanceInfo {
  if (typeof raw !== 'object' || raw === null) return BASIC_DANCE_INFO;
  const source = raw as { support?: unknown; choreography?: unknown; learned?: unknown; learnedOffsetSec?: unknown; duet?: unknown };
  const support = isDanceSupport(source.support) ? source.support : 'basic';
  if (support === 'none') return NO_DANCE_INFO;
  if (source.learned === true) {
    const offset = typeof source.learnedOffsetSec === 'number' && Number.isFinite(source.learnedOffsetSec) ? Math.max(-120, Math.min(120, source.learnedOffsetSec)) : 0;
    return { support: 'full', choreography: null, learned: true, learnedOffsetSec: offset, ...(source.duet === true ? { duet: true } : {}) };
  }
  const given = (typeof source.choreography === 'object' && source.choreography !== null ? source.choreography : null) as { id?: unknown; title?: unknown; artist?: unknown; document?: unknown } | null;
  const parsed = given ? parseChoreography(given.document) : null;
  if (!given || !parsed || !parsed.ok) return BASIC_DANCE_INFO;
  return {
    support: coverageOf(parsed.value),
    learned: false,
    choreography: { id: typeof given.id === 'string' ? given.id.slice(0, 40) : '', title: typeof given.title === 'string' ? given.title.slice(0, 200) : '', artist: typeof given.artist === 'string' ? given.artist.slice(0, 200) : '', document: parsed.value },
  };
}
