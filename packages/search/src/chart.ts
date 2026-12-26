import { squashText } from '@gk/shared-types';
import { nameVariants } from './song-match';
import { scriptsOf } from './text';

/** D-177 — one place of a popularity chart: only the rank, the song's name and its singer. */
export interface ChartSong {
  rank: number;
  title: string;
  artist: string;
}

const BRACKETED = /[([{（［【〈《<][^)\]}）］】〉》>]*[)\]}）］】〉》>]/gu;

/**
 * What two spellings of one song name have in common: "응급실(쾌걸춘향OST)" and "응급실" are the
 * same song. A name that is only a bracketed remark is kept whole.
 */
export function chartTitleKey(title: string): string {
  return squashText(title.replace(BRACKETED, ' ')) || squashText(title);
}

/** "WOODZ(조승연)" → "woodz", "조승연"; "존박·곽진언" → each of them. */
function singerForms(name: string): Set<string> {
  return new Set(nameVariants(name.replace(/[·ㆍ・+]|\bfeat\.?|\bwith\b/giu, ',')).map((words) => words.join('')).filter((form) => form.length > 1));
}

/** Whether two singers' names share a spelling. `other` gives a name's known spellings in other scripts. */
export function sameSinger(a: string, b: string, other: (name: string) => readonly string[] = () => []): boolean {
  const known = singerForms(a);
  const match = [...singerForms(b), squashText(b)].some((form) => form !== '' && (known.has(form) || form === squashText(a)));
  return match || other(a).some((name) => sameSinger(name, b));
}

/**
 * The videos of a chart song among `candidates` (which carry the song's name already). The singer
 * must be the same: many songs share a name. Only when the two names are written in different
 * scripts ("izi" / "이지") and cannot be compared does the song's name alone decide — and then
 * only a longer name that a single singer has.
 */
export function chartMatches<T extends { artist: string }>(song: ChartSong, candidates: readonly T[], other?: (name: string) => readonly string[]): T[] {
  const same = candidates.filter((video) => sameSinger(song.artist, video.artist, other));
  if (same.length > 0) return same;
  const singers = new Set(candidates.map((video) => squashText(video.artist)));
  if (singers.size !== 1 || singers.has('') || chartTitleKey(song.title).length < 5) return [];
  const here = scriptsOf(song.artist);
  const there = scriptsOf(candidates[0]!.artist);
  return here.length > 0 && there.length > 0 && !here.some((script) => there.includes(script)) ? [...candidates] : [];
}
