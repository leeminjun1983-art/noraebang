import { parseSongInfo } from '@gk/search';
import { normalizeText } from '@gk/shared-types';
import type { Db } from '../db';

export interface SongName {
  songTitle: string;
  artist: string;
}
interface Named {
  videoId: string;
  title: string;
  channelTitle: string;
  /** Its key in the review catalogue: says nothing about itself. */
  songKey: string | null;
}

/**
 * A karaoke video's song and singer from its title. Karaoke titles in Korean name the song first,
 * also on a channel whose name says nothing of karaoke ("퇴사할게여 - 소연(SOYEON)"). One way of
 * writing them has the singer first, and is known by its end: "소연(SOYEON) - 퇴사할게여 / 노래방 / 가사 / MR"
 * (the same channel's other titles, "[은성 반주기] 안동역에서 - 진성", have the song first).
 */
export function readKaraokeName(title: string, channelTitle: string): SongName {
  const name = parseSongInfo(title, /\p{Script=Hangul}/u.test(title) ? `${channelTitle} 노래방` : channelTitle);
  return name.artist && /^[^[【].*\/\s*노래방\s*\/\s*가사\s*\/\s*MR\s*$/iu.test(title.trim()) ? turn(name) : name;
}
const turn = (name: SongName): SongName => ({ songTitle: name.artist, artist: name.songTitle });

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

/** Also what is in the brackets: "소연(SOYEON)" goes by "soyeon" too. */
const anyForms = (side: string): string[] => [...nameForms(side), ...[...side.matchAll(/[([（［]([^()[\]（）［］]+)[)\]）］]/gu)].flatMap((inside) => nameForms(inside[1]!))];

/**
 * D-171 — which side of a title is the singer cannot be told from the title alone: some karaoke
 * channels put the song first, others the singer. The other songs of the review catalogue tell:
 * the two are turned when more of them have the sides the other way round. When the catalogue knows
 * neither, the titles of the song's dance and music videos do: those name the singer first.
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
  const filmed = await db.query<{ song: string; title: string }>(
    `SELECT song_video_id AS song, title FROM dance_finds WHERE song_video_id = ANY($1::text[]) AND verdict <> 'drop' AND title <> ''
     UNION SELECT k.song_video_id, l.title FROM learned_song_links k JOIN learned_choreography l ON l.dance_video_id = k.dance_video_id WHERE k.song_video_id = ANY($1::text[]) AND l.title <> ''`,
    [videos.map((video) => video.videoId)],
  );
  const has = (forms: readonly string[], side: string) => Number(anyForms(side).some((form) => forms.includes(form)));
  return read.map(({ name, first, second, own }, index) => {
    if (second.length === 0) return name;
    let turned = 0;
    for (const entry of keys) {
      if (entry.key === own) continue;
      turned += Number(first.includes(entry.singer)) + Number(second.includes(entry.song)) - Number(first.includes(entry.song)) - Number(second.includes(entry.singer));
    }
    if (turned === 0) {
      const [title, singer] = [anyForms(name.songTitle), anyForms(name.artist)];
      for (const row of filmed) {
        if (row.song !== videos[index]!.videoId) continue;
        const video = parseSongInfo(row.title);
        if (video.artist) turned += has(title, video.artist) + has(singer, video.songTitle) - has(title, video.songTitle) - has(singer, video.artist);
      }
    }
    return turned > 0 ? turn(name) : name;
  });
}
