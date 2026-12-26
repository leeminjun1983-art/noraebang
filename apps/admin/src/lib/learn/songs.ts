import { learnedOutdated } from '@gk/dance-coach';
import type { DanceFind } from './finds';
import type { MotionItem } from './motion';
import type { DanceProblem, ProblemBoard } from './problems';
import type { LearnedSummary, SongLinkView } from './types';

/** Same shapes as the server's dance songs service (apps/server/src/services/dance-songs.ts), D-158. */
export interface DoneSong {
  key: string;
  title: string;
  artist: string;
  songVideoIds: string[];
  tags: string[];
}
export interface AgainSong {
  songVideoId: string;
  title: string;
  channelTitle: string;
  key: string;
}
export interface DoneSongs {
  songs: DoneSong[];
  again: AgainSong[];
}

/** Dance videos of a song from which on most of them can tell what is right (D-157). */
export const ENOUGH_VIDEOS = 3;

/**
 * What would make a song's moves better, the most telling first:
 *  rescan   scanned an earlier way
 *  problem  something is wrong in it
 *  vote     its videos could put it right
 *  start    the sound only guessed where it starts, nobody heard it (D-181)
 *  videos   too few of the same dance to compare
 *  none     nothing
 */
export type Upgrade = 'rescan' | 'problem' | 'vote' | 'start' | 'videos' | 'none';
export interface SongRow {
  song: DoneSong;
  /** The dance visitors get (the best, when there are several; one to be looked at first). */
  item: MotionItem;
  /** Its dance videos scanned, merged ones too; `alike`: how many of them show the same dance. */
  videos: number;
  alike: number;
  scans: number;
  upgrade: Upgrade;
  problem: DanceProblem | null;
  /** D-181: finished by the program, and not looked at yet. */
  toReview: boolean;
  /** Its karaoke videos that this dance is shown with. */
  shownWith: string[];
}

export function songRows(songs: readonly DoneSong[], items: readonly MotionItem[], learned: readonly LearnedSummary[], links: Readonly<Record<string, readonly SongLinkView[]>>, board: ProblemBoard | null): SongRow[] {
  return songs.flatMap((song) => {
    const shown = items.filter((item) => item.state === 'shown' && song.songVideoIds.includes(item.song.songVideoId)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    // One to be looked at goes before a better one that was.
    const item = shown.find((entry) => entry.link?.review === 'wait') ?? shown[0];
    if (!item?.learned) return [];
    const own = learned.filter((entry) => (links[entry.danceVideoId] ?? []).some((link) => song.songVideoIds.includes(link.songVideoId)));
    // What was compared counts, linked to this song itself or not.
    const videos = Math.max(1, own.length, item.learned.votes?.scanned ?? 0);
    const alike = item.learned.votes?.videos ?? 1;
    const problem = board?.open.find((one) => shown.some((entry) => entry.find.danceVideoId === one.danceVideoId))?.problem ?? null;
    const upgrade: Upgrade = learnedOutdated(item.learned.quality) ? 'rescan' : problem ? 'problem' : item.learned.votes?.pending ? 'vote' : item.find.byProgram && item.find.sound === 'guess' ? 'start' : alike < ENOUGH_VIDEOS ? 'videos' : 'none';
    return [{ song, item, videos, alike, scans: item.learned.scans ?? 1, upgrade, problem, toReview: item.link?.review === 'wait', shownWith: shown.filter((entry) => entry.find.danceVideoId === item.find.danceVideoId).map((entry) => entry.song.songVideoId) }];
  });
}

export interface SongFilter {
  text: string;
  /** Only those to be looked at, only those that can get better, only those that cannot, or all. */
  show: 'all' | 'review' | 'upgrade' | 'latest';
  /** '' : every group; null: those in none. */
  tag: string | null;
}
export function filterRows(rows: readonly SongRow[], { text, show, tag }: SongFilter): SongRow[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const said = (find: DanceFind, song: DoneSong) => `${song.title} ${song.artist} ${find.title}`.toLowerCase();
  return rows.filter(
    (row) =>
      (show === 'all' || (show === 'review' ? row.toReview : (show === 'latest') === (row.upgrade === 'none'))) &&
      (tag === '' || (tag === null ? row.song.tags.length === 0 : row.song.tags.includes(tag))) &&
      words.every((word) => said(row.item.find, row.song).includes(word)),
  );
}
export const allTags = (rows: readonly SongRow[]): string[] => [...new Set(rows.flatMap((row) => row.song.tags))].sort((a, b) => a.localeCompare(b));
