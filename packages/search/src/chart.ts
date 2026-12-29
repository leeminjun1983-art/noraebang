import { squashText } from '@gk/shared-types';

/** D-177 — one place of a popularity chart: only the rank, the song's name and its singer. */
export interface ChartSong {
  rank: number;
  title: string;
  artist: string;
}

const BRACKETED = /[([{（［【〈《<][^)\]}）］】〉》>]*[)\]}）］】〉》>]/gu;

/**
 * A chart song's own mark in what is stored of it, the remark in brackets left out: "응급실(쾌걸춘향OST)"
 * and "응급실" are one entry. Whether a video is of the song is `sameSong`'s to say.
 */
export function chartTitleKey(title: string): string {
  return squashText(title.replace(BRACKETED, ' ')) || squashText(title);
}
