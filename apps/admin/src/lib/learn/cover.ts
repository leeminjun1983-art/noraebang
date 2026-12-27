import { sectionOffset, type TimeSection } from '@gk/dance-coach';

/** Up to this share of the karaoke video it is taken for the first verse only; from `whole` on for the whole song (its last seconds are an ending). */
const SHARE = { verse: 0.6, whole: 0.9 } as const;

/**
 * D-190 — how much of the song a dance video has, told from its length and its start (`offsetSec`:
 * dance time = karaoke time + offsetSec): an estimate, nobody has seen its end.
 *  whole  to the end of the song
 *  part   ends before the song does, at `untilSec` of the karaoke video
 *  verse  the first verse only, as it seems
 * Null: a length is not known.
 */
export function songCover(songSec: number | null, danceSec: number | null, offsetSec = 0): { kind: 'whole' | 'part' | 'verse'; untilSec: number } | null {
  if (!songSec || !danceSec) return null;
  const untilSec = Math.max(0, Math.min(songSec, danceSec - offsetSec));
  const share = untilSec / songSec;
  return { kind: share >= SHARE.whole ? 'whole' : share > SHARE.verse ? 'part' : 'verse', untilSec };
}

/** The moment of the karaoke video at which the dance is at `danceSec`; null when it is outside the song (an opening, an ending). */
export function songMoment(danceSec: number, songSec: number, offsetSec: number, sections: readonly TimeSection[] = []): number | null {
  for (const shift of [...new Set([0, ...sections.map((section) => section.offsetSec)])]) {
    const at = danceSec - offsetSec - shift;
    if (at >= 0 && at <= songSec && sectionOffset(sections, at) === shift) return at;
  }
  return null;
}

/** "1:23.4" */
export const clockTenths = (seconds: number): string => {
  const tenths = Math.max(0, Math.round(seconds * 10));
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
};
