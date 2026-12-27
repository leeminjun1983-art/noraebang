import { isOrdinaryTrack, parseSongInfo, songKey } from '@gk/search';
import { AppError } from '@gk/shared-types';
import type { Db } from '../db';
import type { DanceFindsService } from './dance-finds';
import { karaokeNames } from './song-names';

/**
 * D-158 — the songs whose dance is finished (visitors have it), one entry a song whatever karaoke
 * videos and channels it came with; the operator's own groups of them; and songs that came in once
 * more with another karaoke video, to be put together with the finished one.
 */
export interface DoneSong {
  /** The song without its channel ("title|singer"), or "video:<id>" when it cannot be told. */
  key: string;
  title: string;
  artist: string;
  /** Its karaoke videos with a finished dance, the first finished first. */
  songVideoIds: string[];
  tags: string[];
}
export interface AgainSong {
  songVideoId: string;
  title: string;
  channelTitle: string;
  /** The finished song it seems to be. */
  key: string;
}
export interface DoneSongs {
  songs: DoneSong[];
  again: AgainSong[];
}

export const TAG_MAX = 30;
export const TAGS_PER_SONG = 10;

type Row = {
  id: string;
  title: string;
  channel_title: string;
  song_key: string | null;
};
const TITLES = `COALESCE(NULLIF(f.title, ''), r.title, '') AS title, COALESCE(NULLIF(f.channel_title, ''), c.title, '') AS channel_title, r.song_key`;
const JOINS = `LEFT JOIN dance_find_songs f ON f.song_video_id = s.id LEFT JOIN review_videos r ON r.video_id = s.id LEFT JOIN review_channels c ON c.channel_id = r.channel_id`;

const keyOf = (row: Row): string => {
  const own = row.song_key ? row.song_key.split('|').slice(1).join('|') : songKey({ channelId: '-', ...parseSongInfo(row.title, row.channel_title) }).slice(2);
  // A title alone may be the name of several songs.
  return own && own.split('|')[1] ? own : `video:${row.id}`;
};
/** "song|singer" and "singer|song": titles put them either way round. */
const turned = (key: string): string => (key.startsWith('video:') ? key : key.split('|').reverse().join('|'));

export class DanceSongsService {
  constructor(
    private readonly db: Db,
    private readonly finds: DanceFindsService,
  ) {}

  /** `other`: collects the songs finished with another version only (D-194), whose ordinary one is still to come. */
  private async done(other: Set<string> = new Set()): Promise<Map<string, DoneSong>> {
    const rows = await this.db.query<Row>(
      `SELECT s.id, ${TITLES} FROM (SELECT song_video_id AS id, min(linked_at) AS at FROM learned_song_links WHERE timing_confirmed GROUP BY 1) s ${JOINS} ORDER BY s.at, s.id`,
    );
    const names = await karaokeNames(this.db, rows.map((row) => ({ videoId: row.id, title: row.title, channelTitle: row.channel_title, songKey: row.song_key })));
    const songs = new Map<string, DoneSong>();
    for (const [index, row] of rows.entries()) {
      const own = keyOf(row);
      const key = songs.has(own) ? own : songs.has(turned(own)) ? turned(own) : own;
      const known = songs.get(key);
      if (isOrdinaryTrack(row.title)) other.delete(key);
      else if (!known) other.add(key);
      if (known) known.songVideoIds.push(row.id);
      else {
        // The key stays as it was read: the operator's groups go by it.
        const info = names[index]!;
        songs.set(key, { key, title: info.songTitle || row.title || row.id, artist: info.artist, songVideoIds: [row.id], tags: [] });
      }
    }
    return songs;
  }

  async list(): Promise<DoneSongs> {
    const other = new Set<string>();
    const songs = await this.done(other);
    for (const row of await this.db.query<{ song_key: string; tag: string }>('SELECT song_key, tag FROM dance_song_tags ORDER BY tag')) songs.get(row.song_key)?.tags.push(row.tag);
    // On a list to be worked on, though the song has its dance already.
    const open = await this.db.query<Row>(
      `SELECT s.id, ${TITLES} FROM (
         SELECT song_video_id AS id FROM dance_find_songs WHERE NOT hidden
         UNION SELECT song_video_id FROM song_work WHERE song_video_id <> ''
         UNION SELECT song_video_id FROM learned_song_links) s ${JOINS}
        WHERE NOT EXISTS (SELECT 1 FROM learned_song_links l WHERE l.song_video_id = s.id AND l.timing_confirmed)
          AND NOT EXISTS (SELECT 1 FROM dance_songs_apart a WHERE a.song_video_id = s.id)
        ORDER BY s.id`,
    );
    const again = open.flatMap((row) => {
      const own = keyOf(row);
      const song = own.startsWith('video:') ? undefined : (songs.get(own) ?? songs.get(turned(own)));
      return song && !(other.has(song.key) && isOrdinaryTrack(row.title)) ? [{ songVideoId: row.id, title: row.title, channelTitle: row.channel_title, key: song.key }] : [];
    });
    return { songs: [...songs.values()], again };
  }

  /** What was put in for these karaoke videos is a song that is finished already: their titles. */
  async againOf(songVideoIds: readonly string[]): Promise<string[]> {
    if (songVideoIds.length === 0) return [];
    return (await this.list()).again.filter((one) => songVideoIds.includes(one.songVideoId)).map((one) => one.title);
  }

  /** The same song: its dance videos go to the finished one (to be timed there), and it leaves the lists. */
  async merge(songVideoId: string): Promise<string> {
    const { songs, again } = await this.list();
    const one = again.find((entry) => entry.songVideoId === songVideoId);
    const into = one && songs.find((song) => song.key === one.key)?.songVideoIds[0];
    if (!into) throw new AppError('NOT_FOUND', 'This song is not among the finished ones', { status: 404, module: 'M12' });
    await this.finds.mergeSong(songVideoId, into);
    return into;
  }

  /** Another song after all: not asked again. */
  async apart(songVideoId: string): Promise<void> {
    await this.db.query('INSERT INTO dance_songs_apart (song_video_id) VALUES ($1) ON CONFLICT DO NOTHING', [songVideoId]);
  }

  /** Puts songs into a group of the operator's, or takes them out. */
  async tag(keys: readonly string[], tag: string, on: boolean): Promise<void> {
    if (!on) {
      await this.db.query('DELETE FROM dance_song_tags WHERE tag = $2 AND song_key = ANY($1::text[])', [keys, tag]);
      return;
    }
    const known = await this.done();
    await this.db.query(
      `INSERT INTO dance_song_tags (song_key, tag)
       SELECT k, $2 FROM unnest($1::text[]) AS v(k) WHERE (SELECT count(*) FROM dance_song_tags t WHERE t.song_key = k) < ${TAGS_PER_SONG} ON CONFLICT DO NOTHING`,
      [keys.filter((key) => known.has(key)), tag],
    );
  }
}
