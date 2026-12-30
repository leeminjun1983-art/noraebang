import { coverTitle, danceInboxSkip, danceLengthFit, groupTitle, isDanceTitle, ownSteps, partialTitle, soloTitle, type RawVideo } from '@gk/search';
import type { Db } from '../db';
import type { DanceFindsService, FindIntake } from './dance-finds';
import type { DanceInboxService } from './dance-inbox';
import type { DanceVideoService } from './dance-video';
import type { SearchService } from './search';
import { SongClaims } from './song-claims';

/** 1: a link the operator pasted, 2: a song of the operator's list, 3: found on the channel of a pasted dancer. */
export type WorkPriority = 1 | 2 | 3;
/**
 * waiting → doing (one in each window that works, D-222) → motion (its dances of one person wait for, or have, their
 * moves read) or held (what is missing is in `reason`; it can be taken up again).
 */
export const WORK_STATUSES = ['waiting', 'doing', 'motion', 'held'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
export type WorkReason = '' | 'pick_song' | 'no_karaoke' | 'no_dance' | 'no_solo' | 'no_moves' | 'operator';
export interface WorkItem {
  id: number;
  songVideoId: string;
  name: string;
  sourceVideoId: string;
  priority: WorkPriority;
  status: WorkStatus;
  reason: WorkReason;
  /** Its karaoke video and dance videos were looked for. */
  searched: boolean;
  /** D-165: the moves of one of its dances were read. */
  scanned: boolean;
  /** Its moves are with the visitors. */
  done: boolean;
}
export interface WorkBoard {
  items: WorkItem[];
  /** Songs with a dance on a registered channel that nobody put on the list: their turn comes last. */
  later: Array<{ songVideoId: string; title: string; videos: number }>;
  /** D-222: songs (`songKey`) that other windows are at now. */
  elsewhere?: string[];
}
export interface WorkIntake {
  songs: number;
  /** Already on the list: moved up or opened again. */
  again: number;
  /** Their song could not be told. */
  unknown: number;
  /** Tutorials, reactions, shorts, not playable, gone. */
  unusable: number;
  /** Channels whose other dances now wait at the end. */
  channels: string[];
}
export interface WorkStep extends FindIntake {
  item: WorkItem | null;
  /** ready: the videos are there, to be timed on the operator's screen; busy: the day's searches are used up. */
  state: 'ready' | 'held' | 'busy' | 'empty';
  /** D-222: 'busy' because another window is at the song. A window of before that rule reads 'busy' alone and tries it later. */
  elsewhere?: true;
}
/** What a song of the list is known by: its karaoke video, or its row while that is not known yet. */
const songKey = (item: Pick<WorkItem, 'id' | 'songVideoId'>): string => item.songVideoId || `#${item.id}`;
type Refusal = 'budget' | 'not_configured' | 'paused';

export const WORK_LINES_MAX = 100;
const LINKS_MAX = 50;
const VIDEOS_AT_ONCE = 50;
/** A dance this long is a whole song, when the length of the karaoke video is not known. */
const WHOLE_SONG_SEC = 120;
const none = (): FindIntake => ({ added: 0, known: 0, unfit: 0, unplayable: 0 });

/** Somebody who uploads covers has more of them; a singer's own channel is not one person's covers. */
const showsCovers = (video: RawVideo): boolean => !!video.channelId && (coverTitle(video.title) || soloTitle(video.title));

/** D-144 — one song after another: from a link or a name to dances that are timed and sent to the motion review. */
export class SongWorkService {
  constructor(
    private readonly db: Db,
    private readonly search: SearchService,
    private readonly inbox: DanceInboxService,
    private readonly finds: DanceFindsService,
    private readonly danceVideo: DanceVideoService,
    private readonly autoSongsPerDay: number,
    private readonly now: () => number = () => Date.now(),
    readonly claims: SongClaims = new SongClaims(now),
  ) {}

  private at(): string {
    return new Date(this.now()).toISOString();
  }

  async board(): Promise<WorkBoard> {
    const rows = await this.db.query<{ id: string | number; song_video_id: string; name: string; source_video_id: string; priority: number; status: string; reason: string; searched: boolean; scanned: boolean; done: boolean; asked: boolean }>(
      `SELECT w.id, w.song_video_id, w.source_video_id, w.priority, w.status, w.reason, w.searched_at IS NOT NULL AS searched,
              COALESCE(NULLIF(w.name, ''), NULLIF(s.title, ''), NULLIF(r.title, ''), NULLIF(i.title, ''), '') AS name,
              w.song_video_id <> '' AND EXISTS (SELECT 1 FROM learned_song_links l WHERE l.song_video_id = w.song_video_id) AS scanned,
              w.song_video_id <> '' AND EXISTS (SELECT 1 FROM learned_song_links l WHERE l.song_video_id = w.song_video_id AND l.timing_confirmed) AS done,
              w.song_video_id <> '' AND EXISTS (SELECT 1 FROM dance_inbox g WHERE g.song_video_id = w.song_video_id AND g.source <> 'channel' AND g.status = 'ready' AND g.taken_at IS NULL) AS asked
         FROM song_work w LEFT JOIN dance_find_songs s ON s.song_video_id = w.song_video_id
              LEFT JOIN review_videos r ON r.video_id = w.song_video_id
              LEFT JOIN dance_inbox i ON i.dance_video_id = w.source_video_id
        ORDER BY (w.status = 'doing') DESC, w.priority, w.id`,
    );
    const later = await this.db.query<{ song_video_id: string; title: string; n: string | number }>(
      `SELECT i.song_video_id, COALESCE(NULLIF(MAX(r.title), ''), MAX(i.song_label), '') AS title, COUNT(*) AS n
         FROM dance_inbox i LEFT JOIN review_videos r ON r.video_id = i.song_video_id
        WHERE i.status = 'ready' AND i.source = 'channel' AND i.song_video_id <> '' AND i.taken_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM song_work w WHERE w.song_video_id = i.song_video_id)
        GROUP BY i.song_video_id ORDER BY MIN(i.added_at), i.song_video_id LIMIT 300`,
    );
    return {
      items: rows.map((row) => ({
        id: Number(row.id),
        songVideoId: row.song_video_id,
        name: row.name,
        sourceVideoId: row.source_video_id,
        priority: (row.priority === 1 || row.priority === 2 ? row.priority : 3) as WorkPriority,
        status: (WORK_STATUSES as readonly string[]).includes(row.status) ? (row.status as WorkStatus) : 'waiting',
        reason: row.reason as WorkReason,
        searched: row.searched,
        scanned: row.scanned,
        done: row.done,
        asked: row.asked,
      })),
      later: later.map((row) => ({ songVideoId: row.song_video_id, title: row.title, videos: Number(row.n) })),
    };
  }

  /** Puts a song on the list, or moves up / opens again the one that is there. True when it is new. */
  private async enqueue(entry: { song?: string; name?: string; source?: string; priority: WorkPriority; reason?: WorkReason }): Promise<boolean> {
    const { song = '', name = '', source = '', priority, reason = '' } = entry;
    const known = await this.db.query<{ id: string | number }>(
      "SELECT id FROM song_work WHERE ($1 <> '' AND song_video_id = $1) OR ($2 <> '' AND lower(name) = lower($2)) OR ($3 <> '' AND source_video_id = $3) ORDER BY id LIMIT 1",
      [song, name, source],
    );
    const status = reason ? 'held' : 'waiting';
    if (known[0]) {
      // A new link opens a finished or held song again, so that its moves get better (searched anew only when nothing was found).
      await this.db.query(
        `UPDATE song_work SET priority = LEAST(priority, $2::int), status = CASE WHEN status = 'doing' THEN status WHEN $3 = 1 OR status = 'waiting' THEN $4::text ELSE status END,
                reason = CASE WHEN $3 = 1 OR status = 'waiting' THEN $5::text ELSE reason END, song_video_id = CASE WHEN song_video_id = '' THEN $6::text ELSE song_video_id END, updated_at = $7 WHERE id = $1`,
        [known[0].id, priority, priority, status, reason, song, this.at()],
      );
      return false;
    }
    await this.db.query('INSERT INTO song_work (song_video_id, name, source_video_id, priority, status, reason, added_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)', [song, name, source, priority, status, reason, this.at()]);
    return true;
  }

  /**
   * What the operator put in, a line each: links of karaoke or dance videos (done first), or names
   * ("singer - song", done next in that order). The channel of a dancer's video is registered: its
   * other dances wait at the end.
   */
  async add(text: string): Promise<WorkIntake | Refusal> {
    const intake: WorkIntake = { songs: 0, again: 0, unknown: 0, unusable: 0, channels: [] };
    const count = (fresh: boolean) => (fresh ? (intake.songs += 1) : (intake.again += 1));
    const links: string[] = [];
    const names: string[] = [];
    for (const line of text.split(/\r?\n/).map((part) => part.trim()).filter(Boolean).slice(0, WORK_LINES_MAX)) {
      const ids = this.inbox.idsOf(line);
      if (ids.length > 0) links.push(...ids);
      // "12. singer - song" and "• singer - song" of a pasted list.
      else names.push(line.replace(/^\s*(?:\d{1,3}\s*[.)]|[-*•·])\s*/, '').slice(0, 150));
    }
    const wanted = [...new Set(links)].slice(0, LINKS_MAX);
    if (wanted.length > 0) {
      const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos(wanted));
      if (!answer.ok) return answer.reason;
      intake.unusable += wanted.length - answer.value.videos.length;
      const channels = new Map<string, string>();
      for (const id of wanted) {
        const raw = answer.value.videos.find((video) => video.videoId === id);
        if (!raw) continue;
        const kind = await this.search.kindOf(raw);
        if (kind === 'karaoke') {
          count(await this.enqueue({ song: id, priority: 1 }));
          continue;
        }
        // A music video names the song; it is found again with the song's other videos, as a music video.
        if (kind === 'official_mv' && !isDanceTitle(raw.title)) {
          const song = await this.inbox.songOf(raw.title);
          if (song && song !== 'busy') count(await this.enqueue({ song, priority: 1 }));
          else intake.unknown += 1;
          continue;
        }
        if (danceInboxSkip(raw) !== null || partialTitle(raw.title)) {
          intake.unusable += 1;
          continue;
        }
        const taken = await this.inbox.addVideos([id]);
        if (typeof taken === 'string') return taken;
        const row = (await this.db.query<{ song_video_id: string }>("SELECT song_video_id FROM dance_inbox WHERE dance_video_id = $1 AND status = 'ready'", [id]))[0];
        const song = row?.song_video_id || (await this.inbox.songOf(raw.title));
        if (song === 'busy' || !song) intake.unknown += 1;
        count(await this.enqueue({ song: song && song !== 'busy' ? song : '', source: id, priority: 1, ...(song && song !== 'busy' ? {} : { reason: 'pick_song' as const }) }));
        if (showsCovers(raw)) channels.set(raw.channelId, raw.channelTitle);
      }
      intake.channels.push(...(await this.register(channels)));
    }
    for (const name of names) if (name) count(await this.enqueue({ name, priority: 2 }));
    return intake;
  }

  /** The channels that are not registered yet are, and their dances wait at the end of the list. The names of the new ones. */
  private async register(channels: ReadonlyMap<string, string>): Promise<string[]> {
    const names: string[] = [];
    for (const [channelId, title] of channels) {
      const known = (await this.db.query('SELECT 1 FROM dance_channels WHERE channel_id = $1', [channelId])).length > 0;
      if (known) continue;
      const read = await this.inbox.addChannel(channelId, { search: false });
      // Not now (quota): the pasted song is on the list all the same.
      if (typeof read !== 'string') names.push(title || read.channel.title);
    }
    return names;
  }

  /** D-225: the channels of dances the operator found for one song, as when they are put on the list. */
  async channelsOf(videoIds: readonly string[]): Promise<string[]> {
    const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos([...videoIds]));
    if (!answer.ok) return [];
    const channels = new Map<string, string>();
    for (const raw of answer.value.videos) if (videoIds.includes(raw.videoId) && showsCovers(raw) && (await this.search.kindOf(raw)) !== 'karaoke') channels.set(raw.channelId, raw.channelTitle);
    return this.register(channels);
  }

  /** A song that is on the list of 안무영상검수 already. */
  async addSong(songVideoId: string): Promise<WorkIntake> {
    const id = this.inbox.idsOf(songVideoId)[0];
    const fresh = id ? await this.enqueue({ song: id, priority: 1 }) : false;
    return { songs: fresh ? 1 : 0, again: id && !fresh ? 1 : 0, unknown: 0, unusable: id ? 0 : 1, channels: [] };
  }

  /**
   * D-168 — a song of the list taken up by the program itself, after those the operator put in and
   * with what was found for it: no search. Null for one put off by the operator, or not listed.
   */
  async takeUp(songVideoId: string, window?: string): Promise<number | null> {
    // D-222: it is being worked on: not opened anew under the hands of that window.
    if (window !== undefined && this.claims.elsewhere(window).includes(songVideoId)) return null;
    const listed = await this.db.query('SELECT 1 FROM dance_find_songs WHERE song_video_id = $1 AND NOT hidden', [songVideoId]);
    const row = (await this.db.query<{ id: string | number; reason: string }>('SELECT id, reason FROM song_work WHERE song_video_id = $1 ORDER BY id LIMIT 1', [songVideoId]))[0];
    if (listed.length === 0 || row?.reason === 'operator') return null;
    if (!row) await this.enqueue({ song: songVideoId, priority: 3 });
    const rows = await this.db.query<{ id: string | number }>("UPDATE song_work SET status = 'waiting', reason = '', searched_at = COALESCE(searched_at, $2), updated_at = $2 WHERE song_video_id = $1 RETURNING id", [songVideoId, this.at()]);
    return rows[0] ? Number(rows[0].id) : null;
  }

  /**
   * D-217 — a song nobody put in, from a registered channel, taken up when the songs of the list
   * leave the laptop nothing to do: one with a dance as long as the song that is not a group's by its
   * title, so that it can become a whole set. It costs no search. Null: there is none.
   */
  async takeFromChannel(): Promise<number | null> {
    // Not a song that is listed or was taken off the list, in another karaoke video either.
    const rows = await this.db.query<{ id: string; song: string; title: string; name: string; seconds: number | null; song_seconds: number | null }>(
      `SELECT i.dance_video_id AS id, i.song_video_id AS song, i.title, i.duration_sec AS seconds, r.duration_sec AS song_seconds, COALESCE(NULLIF(r.title, ''), i.song_label, '') AS name
         FROM dance_inbox i LEFT JOIN review_videos r ON r.video_id = i.song_video_id
        WHERE i.status = 'ready' AND i.source = 'channel' AND i.song_video_id <> '' AND i.taken_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM learned_choreography l WHERE l.dance_video_id = i.dance_video_id)
          AND NOT EXISTS (SELECT 1 FROM learn_attempts a WHERE a.dance_video_id = i.dance_video_id)
          AND NOT EXISTS (SELECT 1 FROM song_work w LEFT JOIN review_videos o ON o.video_id = w.song_video_id
                           WHERE w.song_video_id = i.song_video_id OR (r.song_key <> '' AND substr(o.song_key, strpos(o.song_key, '|') + 1) = substr(r.song_key, strpos(r.song_key, '|') + 1)))
          AND NOT EXISTS (SELECT 1 FROM dance_find_songs s LEFT JOIN review_videos o ON o.video_id = s.song_video_id
                           WHERE s.song_video_id = i.song_video_id OR (r.song_key <> '' AND substr(o.song_key, strpos(o.song_key, '|') + 1) = substr(r.song_key, strpos(r.song_key, '|') + 1)))
        ORDER BY i.mirrored, i.added_at, i.dance_video_id LIMIT 1000`,
    );
    const open = rows.filter((row) => !groupTitle(row.title) && !partialTitle(row.title, row.name) && !ownSteps(row.title, row.name));
    // Those put in before their length was kept: read now, 50 for one unit.
    const unread = open.filter((row) => row.seconds === null).map((row) => row.id);
    for (let from = 0; from < unread.length; from += VIDEOS_AT_ONCE) {
      const ids = unread.slice(from, from + VIDEOS_AT_ONCE);
      const answer = await this.search.direct(this.search.providerInfo.videosCost, (provider) => provider.videos(ids));
      if (!answer.ok) break;
      const lengths = new Map(answer.value.videos.map((video) => [video.videoId, video.durationSec]));
      for (const row of open) {
        if (!ids.includes(row.id)) continue;
        // Gone or not told: 0 is no length, and it is not asked for again.
        row.seconds = lengths.get(row.id) ?? 0;
        await this.db.query('UPDATE dance_inbox SET duration_sec = $2 WHERE dance_video_id = $1', [row.id, row.seconds]);
      }
    }
    const whole = open.find((row) => {
      const fit = danceLengthFit(row.seconds, row.song_seconds);
      return fit === 'fits' || (fit === 'unknown' && row.seconds !== null && row.seconds >= WHOLE_SONG_SEC);
    });
    if (!whole) return null;
    // The dance goes with it, should its karaoke video have to be changed.
    await this.enqueue({ song: whole.song, source: whole.id, priority: 3 });
    const taken = await this.db.query<{ id: string | number }>('UPDATE song_work SET from_channel = true, searched_at = COALESCE(searched_at, $2), updated_at = $2 WHERE song_video_id = $1 RETURNING id', [whole.song, this.at()]);
    return taken[0] ? Number(taken[0].id) : null;
  }

  private async item(id: number): Promise<WorkItem | null> {
    return (await this.board()).items.find((entry) => entry.id === id) ?? null;
  }

  private async set(id: number, status: WorkStatus, reason: WorkReason = '', others: readonly string[] = []): Promise<void> {
    // What a window that is gone left half done waits again; what other windows are at goes on (D-222).
    if (status === 'doing') await this.db.query("UPDATE song_work SET status = 'waiting' WHERE status = 'doing' AND id <> $1 AND NOT (COALESCE(NULLIF(song_video_id, ''), '#' || id) = ANY($2::text[]))", [id, others]);
    await this.db.query('UPDATE song_work SET status = $2, reason = $3, updated_at = $4 WHERE id = $1', [id, status, reason, this.at()]);
  }

  private async nextItem(others: readonly string[]): Promise<WorkItem | null> {
    const board = await this.board();
    const items = board.items.filter((entry) => !others.includes(songKey(entry)));
    const later = board.later.filter((entry) => !others.includes(entry.songVideoId));
    const next = items.find((entry) => entry.status === 'doing') ?? items.find((entry) => entry.status === 'waiting');
    if (next) return next;
    if (!later[0]) return null;
    await this.enqueue({ song: later[0].songVideoId, priority: 3 });
    return (await this.board()).items.find((entry) => entry.songVideoId === later[0]!.songVideoId) ?? null;
  }

  /**
   * Takes up the given song, or the next one: its karaoke video that plays here, then its dance and
   * music videos (those waiting from links and channels, then a search). What follows (timing, the
   * look for one person) needs the player on the operator's screen.
   */
  async step(id?: number, window = ''): Promise<WorkStep> {
    const others = this.claims.elsewhere(window);
    const item = id === undefined ? await this.nextItem(others) : await this.item(id);
    if (!item) return { ...none(), item: null, state: 'empty' };
    if (!this.claims.take(window, songKey(item))) return { ...none(), item, state: 'busy', elsewhere: true };
    await this.set(item.id, 'doing', '', others);
    const answer = async (state: WorkStep['state'], intake: FindIntake = none()): Promise<WorkStep> => ({ ...intake, item: await this.item(item.id), state });
    const hold = async (reason: WorkReason) => {
      await this.set(item.id, 'held', reason);
      return answer('held');
    };
    let song = item.songVideoId;
    if (!song) {
      const title = item.name;
      if (!title) return hold('pick_song');
      const found = await this.inbox.songOf(title);
      if (found === 'busy') return answer('busy');
      if (!found) return hold(item.sourceVideoId ? 'pick_song' : 'no_karaoke');
      song = await this.setSong(item.id, found);
    }
    // Named by hand, and it is the song another window is at.
    if (!this.claims.take(window, song, songKey(item))) return { ...(await answer('busy')), elsewhere: true };
    await this.finds.addSong(song);
    // D-153: the ordinary backing track before anything is timed against another version.
    const standard = await this.finds.toStandard(song);
    if (standard) {
      song = await this.setSong(item.id, standard);
      this.claims.take(window, song, songKey(item));
    }
    if (!(await this.finds.plays(song))) {
      const other = await this.finds.swap(song);
      if (other === 'busy') return answer('busy');
      if (!other) return hold('no_karaoke');
      song = await this.setSong(item.id, other);
      this.claims.take(window, song, songKey(item));
    }
    const waiting = (await this.db.query<{ id: string }>("SELECT dance_video_id AS id FROM dance_inbox WHERE song_video_id = $1 AND status = 'ready' AND taken_at IS NULL ORDER BY added_at, dance_video_id LIMIT 50", [song])).map((row) => row.id);
    const given = [...new Set([...(item.sourceVideoId ? [item.sourceVideoId] : []), ...waiting])];
    const total = none();
    const join = (part: FindIntake) => {
      total.added += part.added;
      total.known += part.known;
      total.unfit += part.unfit;
      total.unplayable += part.unplayable;
    };
    if (given.length > 0) {
      const taken = await this.finds.paste(song, given);
      if (typeof taken === 'string') return answer('busy');
      join(taken);
      await this.db.query('UPDATE dance_inbox SET taken_at = $2 WHERE dance_video_id = ANY($1::text[])', [given, this.at()]);
    }
    if (!item.searched) {
      // The operator's own links are always looked up; the rest keeps to the day's number of songs.
      if (item.priority !== 1 && !(await this.danceVideo.admitAutoSong(this.autoSongsPerDay))) return answer('busy', total);
      const { busy, ...found } = await this.finds.find(song);
      join(found);
      if (busy) return answer('busy', total);
      await this.db.query('UPDATE song_work SET searched_at = $2 WHERE id = $1', [item.id, this.at()]);
    }
    return answer('ready', total);
  }

  /** The row now stands for this karaoke video; another row of the same song is joined to it. */
  private async setSong(id: number, songVideoId: string): Promise<string> {
    await this.db.query('DELETE FROM song_work WHERE song_video_id = $2 AND id <> $1', [id, songVideoId]);
    await this.db.query('UPDATE song_work SET song_video_id = $2 WHERE id = $1', [id, songVideoId]);
    return songVideoId;
  }

  /** The operator says which song it is: a karaoke link or "singer - song". */
  async name(id: number, text: string): Promise<boolean> {
    if (!(await this.item(id))) return false;
    const link = this.inbox.idsOf(text)[0];
    if (link) await this.setSong(id, link);
    else await this.db.query("UPDATE song_work SET song_video_id = '', name = $2 WHERE id = $1", [id, text.trim().slice(0, 150)]);
    await this.db.query("UPDATE song_work SET searched_at = NULL, status = 'waiting', reason = '', updated_at = $2 WHERE id = $1", [id, this.at()]);
    return true;
  }

  /**
   * Done with the song for now: on to the motion review with its dances of one person, or held for
   * want of one. `noMoves` (D-165): its dances were scanned, but nothing good enough came out.
   */
  async finish(id: number, noMoves = false): Promise<WorkItem | null> {
    const item = await this.item(id);
    if (!item) return null;
    const count = (await this.db.query<{ shown: string | number; solo: string | number; found: string | number; read: string | number }>(
      `SELECT COUNT(*) FILTER (WHERE verdict = 'use') AS shown, COUNT(*) FILTER (WHERE solo AND verdict = 'use') AS solo, COUNT(*) FILTER (WHERE verdict <> 'drop') AS found,
              COUNT(*) FILTER (WHERE solo AND verdict = '' AND sound = 'guess' AND EXISTS (SELECT 1 FROM learned_song_links l WHERE l.song_video_id = f.song_video_id AND l.dance_video_id = f.dance_video_id)) AS read
         FROM dance_finds f WHERE song_video_id = $1 AND song_video_id <> '' AND kind = 'dance'`,
      [item.songVideoId],
    ))[0]!;
    if (noMoves) await this.set(id, 'held', 'no_moves');
    // D-167: scanned with a start the sound only guessed: heard and confirmed there, together with the moves.
    else if (Number(count.solo) > 0 || Number(count.read) > 0) await this.set(id, 'motion');
    // D-187: what there is does not do (several people, another song, off the beat). Nobody is asked
    // to hear it: the server looks for another video, and what it does not find is on "찾아 줄 곡".
    else await this.set(id, 'held', Number(count.found) > 0 ? 'no_solo' : 'no_dance');
    return this.item(id);
  }

  async change(id: number, status: 'waiting' | 'held'): Promise<boolean> {
    if (!(await this.item(id))) return false;
    await this.set(id, status, status === 'held' ? 'operator' : '');
    // Taken up again: looked for anew, as new videos may be there (the searches are kept a month).
    if (status === 'waiting') await this.db.query('UPDATE song_work SET searched_at = NULL WHERE id = $1', [id]);
    return true;
  }

  /** D-183: a song nobody dances to leaves the work list. */
  async removeSong(songVideoId: string): Promise<void> {
    await this.db.query('DELETE FROM song_work WHERE song_video_id = $1', [songVideoId]);
  }

  async remove(id: number): Promise<boolean> {
    return (await this.db.query('DELETE FROM song_work WHERE id = $1 RETURNING id', [id])).length > 0;
  }
}
