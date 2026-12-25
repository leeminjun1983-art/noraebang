import { parseSongInfo } from '@gk/search';
import { normalizeText } from '@gk/shared-types';
import type { Db } from '../db';

export interface SongName {
  songTitle: string;
  artist: string;
}
interface Named {
  title: string;
  channelTitle: string;
  /** Its key in the review catalogue: says nothing about itself. */
  songKey: string | null;
}

/**
 * A karaoke video's song and singer from its title. Karaoke titles in Korean name the song first,
 * also on a channel whose name says nothing of karaoke ("퇴사할게여 - 소연(SOYEON)").
 */
export const readKaraokeName = (title: string, channelTitle: string): SongName => parseSongInfo(title, /\p{Script=Hangul}/u.test(title) ? `${channelTitle} 노래방` : channelTitle);

/** "소연(SOYEON)(Narr.기안84)" → "소연soyeonnarr기안84", "소연soyeon", "소연", as in the catalogue's keys. */
export function nameForms(side: string): string[] {
  const forms: string[] = [];
  for (let rest = side.trim(); rest; ) {
    forms.push(normalizeText(rest).replace(/\s+/g, ''));
    const shorter = rest.replace(/\s*[([（［][^()[\]（）［］]*[)\]）］]\s*$/u, '').trim();
    if (shorter === rest) break;
    rest = shorter;
  }
  return [...new Set(forms.filter(Boolean))];
}

/**
 * D-171 — which side of a title is the singer cannot be told from the title alone: some karaoke
 * channels put the song first, others the singer. The other songs of the review catalogue tell:
 * the two are turned when more of them have the sides the other way round.
 */
export async function karaokeNames(db: Db, videos: readonly Named[]): Promise<SongName[]> {
  const read = videos.map((video) => {
    const name = readKaraokeName(video.title, video.channelTitle);
    return { name, first: nameForms(name.songTitle), second: nameForms(name.artist), own: video.songKey };
  });
  const forms = [...new Set(read.flatMap((one) => (one.second.length > 0 ? [...one.first, ...one.second] : [])))];
  if (forms.length === 0) return read.map((one) => one.name);
  const keys = (
    await db.query<{ song_key: string }>("SELECT DISTINCT song_key FROM review_videos WHERE song_key <> '' AND (split_part(song_key, '|', 2) = ANY($1::text[]) OR split_part(song_key, '|', 3) = ANY($1::text[])) LIMIT 20000", [forms])
  ).map((row) => ({ key: row.song_key, song: row.song_key.split('|')[1] ?? '', singer: row.song_key.split('|')[2] ?? '' }));
  return read.map(({ name, first, second, own }) => {
    if (second.length === 0) return name;
    let turned = 0;
    for (const entry of keys) {
      if (entry.key === own) continue;
      turned += Number(first.includes(entry.singer)) + Number(second.includes(entry.song)) - Number(first.includes(entry.song)) - Number(second.includes(entry.singer));
    }
    return turned > 0 ? { songTitle: name.artist, artist: name.songTitle } : name;
  });
}
