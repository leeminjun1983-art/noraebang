import { squashText } from '@gk/shared-types';
import { nameVariants } from './song-match';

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
 * Whether one part of a video's title is the singer's name and nothing else: "애상 / COOL(쿨) / JW Karaoke"
 * is by "쿨". The whole part must be the name, so that a name of one letter is not found inside a word.
 */
export function titleNamesSinger(title: string, singer: string, other: (name: string) => readonly string[] = () => []): boolean {
  const names = new Set([singer, ...other(singer)].flatMap((name) => [squashText(name), ...singerForms(name)]).filter((name) => name !== ''));
  return title
    .normalize('NFKC')
    .split(/[()[\]{}【】「」『』〈〉《》<>|/]|\s[-–—~]\s/u)
    .some((part) => names.has(squashText(part)));
}

/**
 * The videos of a chart song among `candidates` (which carry the song's name already). The singer
 * must be the same: many songs share a name ("One Love", "Last Christmas"). A singer whose two
 * names cannot be compared gives no match: no video is better than another singer's song.
 */
export function chartMatches<T extends { artist: string }>(song: ChartSong, candidates: readonly T[], other?: (name: string) => readonly string[]): T[] {
  return candidates.filter((video) => sameSinger(song.artist, video.artist, other));
}
