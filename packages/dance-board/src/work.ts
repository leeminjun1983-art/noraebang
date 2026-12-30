/** Same shapes as the server's song work service (apps/server/src/services/song-work.ts), D-144. */
export interface WorkItem {
  id: number;
  songVideoId: string;
  name: string;
  sourceVideoId: string;
  priority: 1 | 2 | 3;
  status: 'waiting' | 'doing' | 'motion' | 'held';
  reason: '' | 'pick_song' | 'no_karaoke' | 'no_dance' | 'no_solo' | 'no_moves' | 'operator';
  searched: boolean;
  /** D-165: the moves of one of its dances were read. */
  scanned: boolean;
  done: boolean;
  /** D-238: the operator gave a dance video for it that was not taken up yet. */
  asked?: boolean;
}
export interface WorkBoard {
  items: WorkItem[];
  later: Array<{ songVideoId: string; title: string; videos: number }>;
  /** D-222: songs (karaoke video, or '#' and the row while that is not known) that other windows are at now. */
  elsewhere?: string[];
}
