'use client';

import { ALIGN_LIMITS, ALIGN_RANGE_SEC, PUBLISH_SCORE, alignSections, alignTracks, alignWhole, credibleStart, toTrack, type AlignResult, type AudioTrack, sectionOffset, type TimeSection } from '@gk/dance-coach';
import { adminApi } from '../api';
import type { LearnSession } from './session';

/** D-120: seconds of the dance video listened to. */
export const DANCE_LISTEN_SEC = 20;
/** D-139: seconds listened to again late in the song, to see that the two do not drift apart. */
export const LATER_LISTEN_SEC = 12;
/** ... and how far the start found there may differ, in seconds. */
export const DRIFT_SEC = 0.3;

export type TimingOutcome =
  /** Found and saved; `published`: sure and good enough, so the start was checked and visitors get it. */
  | { kind: 'found'; offsetSec: number; sure: boolean; published: boolean; result: AlignResult }
  /** The two did not match clearly enough to say; nothing was saved. */
  | { kind: 'unclear' }
  /** The shared tab has no sound (the operator unticked "share tab audio"). */
  | { kind: 'no_sound' }
  /** `song`: the noraebang video it was, with the player's code when it was refused. */
  | { kind: 'unplayable'; song?: { code: string | null } }
  | { kind: 'stopped' };

/** Where in the dance video to listen: a third of the way in, where the music surely plays. */
export function danceListenFrom(danceSeconds: number): number {
  const from = Math.round(danceSeconds * 0.35);
  return Math.max(5, Math.min(from, Math.max(5, Math.floor(danceSeconds) - DANCE_LISTEN_SEC - 5)));
}

/** Seconds as stored: to 0.05 s. */
export const roundOffset = (seconds: number): number => Math.round(seconds * 20) / 20;

/** D-139 — the start found again late in the song: the same (sure), clearly another (drifts), or not to be told. */
export function laterVerdict(first: Pick<AlignResult, 'offsetSec'>, later: AlignResult | null): { sure: boolean; drifts: boolean } {
  if (!later || later.match < ALIGN_LIMITS.minMatch) return { sure: false, drifts: false };
  if (Math.abs(later.offsetSec - first.offsetSec) <= DRIFT_SEC) return { sure: true, drifts: false };
  return { sure: false, drifts: later.margin >= ALIGN_LIMITS.minMargin };
}

export type HeardTiming = Exclude<TimingOutcome, { kind: 'found' }> | { kind: 'found'; offsetSec: number; sure: boolean; /** Another start later in the song: cut or lengthened in between. */ drifts: boolean; result: AlignResult };

/** D-147: both videos are heard as a whole at this speed; the delay of the shared sound is the same for both and cancels out. */
export const SECTION_RATE = 2;

/** D-216: how far a video's start may be from the karaoke video's: a story before the song makes a music video longer, seldom shorter. */
export const WHOLE_RANGE = { dance: { min: -ALIGN_RANGE_SEC, max: ALIGN_RANGE_SEC }, mv: { min: -ALIGN_RANGE_SEC, max: 120 } } as const;

/** Seconds of the noraebang video listened to late in the song: the dance's stretch and 3 s on both sides. */
const LATER_SONG_SEC = LATER_LISTEN_SEC + 6;

/**
 * D-141 — what was heard of one noraebang video, so that its other dance videos do not make it play
 * again. Features only, in memory, for as long as the song is worked on.
 */
export class SongSound {
  private all: AudioTrack | null | undefined;
  private readonly others = new Map<string, SongSound>();
  private readonly heard: Array<{ from: number; seconds: number; track: AudioTrack | null }> = [];
  constructor(
    private readonly session: LearnSession,
    readonly songVideoId: string,
  ) {}

  /** D-216: what was heard of another video of the song, a dance or its music video, kept as long. */
  other(videoId: string): SongSound {
    const known = this.others.get(videoId) ?? new SongSound(this.session, videoId);
    this.others.set(videoId, known);
    return known;
  }

  /** D-147: the whole video at double speed, heard once. */
  async whole(seconds: number): Promise<AudioTrack | null | 'no_sound' | 'unplayable' | 'stopped'> {
    if (this.all !== undefined) return this.all;
    const heard = await this.session.listen(this.songVideoId, 0, Math.max(30, seconds - 1), SECTION_RATE);
    if (typeof heard === 'string') return heard;
    return (this.all = toTrack(heard));
  }

  /** A heard stretch that starts within `slack` seconds of the one asked, or a new one. */
  async stretch(from: number, seconds: number, slack = 0): Promise<AudioTrack | null | 'no_sound' | 'unplayable' | 'stopped'> {
    const known = this.heard.find((item) => Math.abs(item.from - from) <= slack && item.seconds >= seconds);
    if (known) return known.track;
    const heard = await this.session.listen(this.songVideoId, from, seconds, 1);
    if (typeof heard === 'string') return heard;
    const track = toTrack(heard);
    this.heard.push({ from, seconds, track });
    return track;
  }
}

/**
 * D-120, D-141 — finds the start of a dance video in a noraebang video from the sound of the two
 * (nothing is saved). Both are heard at normal speed: a stretch of the dance video, and the
 * noraebang video around it, which is kept for the song's other dance videos. An answer is sure
 * only when a second stretch, late in the song, gives the same start.
 */
export async function hearTiming(
  session: LearnSession,
  input: { danceVideoId: string; songVideoId: string; danceSeconds: number; songSeconds?: number | null },
  report: (stage: 'dance' | 'rough' | 'check') => void,
  sound: SongSound = new SongSound(session, input.songVideoId),
): Promise<HeardTiming> {
  if (!session.hasSound) return { kind: 'no_sound' };
  // The same place for every dance video of the song, unless this one is too short for it.
  const from = Math.min(danceListenFrom(input.songSeconds ?? input.danceSeconds), danceListenFrom(input.danceSeconds) + 15);
  report('dance');
  const danceHeard = await session.listen(input.danceVideoId, from, DANCE_LISTEN_SEC, 1);
  if (typeof danceHeard === 'string') return { kind: danceHeard };
  const dance = toTrack(danceHeard);
  if (!dance) return { kind: 'unclear' };
  // dance time = noraebang time + offset: offsets of ±ALIGN_RANGE_SEC put the stretch here.
  const songFrom = Math.max(0, from - ALIGN_RANGE_SEC);
  report('rough');
  const songTrack = await sound.stretch(songFrom, from + DANCE_LISTEN_SEC + ALIGN_RANGE_SEC - songFrom);
  if (songTrack === 'unplayable') return { kind: 'unplayable', song: { code: session.refusal } };
  if (typeof songTrack === 'string') return { kind: songTrack };
  const result = songTrack ? alignTracks(dance, songTrack) : null;
  // D-187: another song has a best start as well; that one is not to be danced to.
  if (!result || !credibleStart(result)) return { kind: 'unclear' };
  const found = { kind: 'found' as const, offsetSec: roundOffset(result.offsetSec), result };
  if (!result.sure) return { ...found, sure: false, drifts: false };
  // D-139: nobody looks at a sure one any more, so it is checked once more near the end: a video
  // with a scene put in or a part cut out starts right and is wrong from there on.
  report('check');
  const latest = input.danceSeconds - 2 - LATER_LISTEN_SEC - 3 - result.offsetSec;
  const laterSongFrom = Math.max(0, Math.floor(Math.min((input.songSeconds ?? input.danceSeconds) * 0.78, latest)));
  const laterFrom = laterSongFrom + 3 + result.offsetSec;
  if (laterFrom < from + DANCE_LISTEN_SEC + 5) return { ...found, sure: false, drifts: false };
  const laterHeard = await session.listen(input.danceVideoId, laterFrom, LATER_LISTEN_SEC, 1);
  if (laterHeard === 'stopped') return { kind: 'stopped' };
  const laterSong = await sound.stretch(laterSongFrom, LATER_SONG_SEC);
  if (laterSong === 'stopped') return { kind: 'stopped' };
  const later = typeof laterHeard === 'string' ? null : toTrack(laterHeard);
  return { ...found, ...laterVerdict(result, later && laterSong && typeof laterSong !== 'string' ? alignTracks(later, laterSong, { min: result.offsetSec - 3, max: result.offsetSec + 3 }) : null) };
}

export type HeardSections = { kind: 'no_sound' | 'unplayable' | 'stopped' | 'unclear' } | { kind: 'found'; /** Where the first section starts. */ offsetSec: number; /** Shifts on top of it. */ sections: TimeSection[] };

/** D-147 — a music video of another version, or with scenes put in: matched section by section (nothing is saved). */
export async function hearSections(session: LearnSession, input: { videoId: string; videoSeconds: number; songSeconds: number }, sound: SongSound, own: SongSound = sound.other(input.videoId)): Promise<HeardSections> {
  if (!session.hasSound) return { kind: 'no_sound' };
  const video = await own.whole(input.videoSeconds);
  if (typeof video === 'string') return { kind: video };
  const song = await sound.whole(input.songSeconds);
  if (typeof song === 'string') return { kind: song };
  const result = video && song ? alignSections(video, song) : null;
  if (!result?.clear) return { kind: 'unclear' };
  const offsetSec = roundOffset(result.sections[0]!.offsetSec);
  return { kind: 'found', offsetSec, sections: result.sections.length > 1 ? result.sections.map((section) => ({ fromSec: section.fromSec, offsetSec: roundOffset(section.offsetSec - offsetSec) })) : [] };
}

/** D-216: a start measured at normal speed is kept when hearing the whole says the same. */
const SAME_MEASURED_SEC = 0.3;

export type HeardWhole = { kind: 'no_sound' | 'unplayable' | 'stopped' | 'unclear' | 'drifts' } | { kind: 'found'; offsetSec: number };

/**
 * D-216 — one start for the whole song: both videos are heard from beginning to end (nothing is
 * saved). Twenty seconds may fit the next verse as well as the right one; a whole song does not.
 */
export async function hearWhole(session: LearnSession, input: { videoId: string; videoSeconds: number; songSeconds: number; kind: 'dance' | 'mv'; guessSec?: number | undefined }, sound: SongSound, own: SongSound = sound.other(input.videoId)): Promise<HeardWhole> {
  if (!session.hasSound) return { kind: 'no_sound' };
  const video = await own.whole(input.videoSeconds);
  if (typeof video === 'string') return { kind: video };
  const song = await sound.whole(input.songSeconds);
  if (typeof song === 'string') return { kind: song };
  const result = video && song ? alignWhole(video, song, WHOLE_RANGE[input.kind]) : null;
  if (!result?.sure) return { kind: result?.drifts && result.margin >= ALIGN_LIMITS.minMargin ? 'drifts' : 'unclear' };
  const { guessSec } = input;
  return { kind: 'found', offsetSec: guessSec !== undefined && Math.abs(guessSec - result.offsetSec) <= SAME_MEASURED_SEC ? guessSec : roundOffset(result.offsetSec) };
}

/** A video of the song beside its karaoke video, as far as is known. */
export interface Beside {
  videoId: string;
  seconds: number;
  offsetSec: number;
  sections: readonly TimeSection[];
  /** A person or the sound settled its start. */
  sure: boolean;
}
export interface Settled {
  offsetSec: number;
  sections: TimeSection[];
  sound: 'sure' | 'parts';
}

/**
 * D-216 — what is still a guess of a finished song is settled without a person (nothing is saved).
 * Each video is heard as a whole against the karaoke video. The dance and the music video are the
 * same recording, which matches far more clearly (0.9 against 0.4) than either matches a backing
 * track: once the dance has its start, a music video with a story in it is matched to the dance.
 * `film: 'other'`: it is not this recording at all (a remake, a parody).
 */
export async function settleTogether(
  session: LearnSession,
  input: { songSeconds: number; dance: Beside; film: Beside | null },
  sound: SongSound,
): Promise<{ dance: Settled | 'other' | null; film: Settled | 'other' | null } | 'no_sound' | 'unplayable' | 'stopped'> {
  const { dance, film, songSeconds } = input;
  const danceSound = sound.other(dance.videoId);
  const filmSound = film && sound.other(film.videoId);
  const settle = async (one: Beside, kind: 'dance' | 'mv', own: SongSound): Promise<HeardWhole> => hearWhole(session, { videoId: one.videoId, videoSeconds: one.seconds, songSeconds, kind, guessSec: one.offsetSec }, sound, own);
  const given = (one: Beside): Settled => ({ offsetSec: one.offsetSec, sections: [...one.sections], sound: one.sections.length > 0 ? 'parts' : 'sure' });

  let settled: Settled | null = dance.sure ? given(dance) : null;
  if (!settled) {
    const heard = await settle(dance, 'dance', danceSound);
    if (heard.kind === 'no_sound' || heard.kind === 'unplayable' || heard.kind === 'stopped') return heard.kind;
    // D-239: a backing track alone never tells that a dance is another arrangement: a phrase that comes back may match it better than the right one.
    // The music video is the same recording as the dance and has its place in the song: heard against that, both ends are clear.
    if (heard.kind !== 'found' && film?.sure && film.sections.length === 0 && filmSound) {
      const beside = await hearWhole(session, { videoId: dance.videoId, videoSeconds: dance.seconds, songSeconds: film.seconds, kind: 'dance' }, filmSound, danceSound);
      if (beside.kind === 'no_sound' || beside.kind === 'stopped') return beside.kind;
      if (beside.kind === 'found') settled = { offsetSec: roundOffset(beside.offsetSec + film.offsetSec), sections: [], sound: 'sure' };
      // Both say so: another arrangement. No start makes it right.
      else if (beside.kind === 'drifts' && heard.kind === 'drifts') return { dance: 'other', film: null };
    }
    if (heard.kind === 'found') settled = { offsetSec: heard.offsetSec, sections: [], sound: 'sure' };
  }
  if (!film || !filmSound || film.sure) return { dance: settled, film: null };
  const heard = await settle(film, 'mv', filmSound);
  if (heard.kind === 'no_sound' || heard.kind === 'stopped') return heard.kind;
  if (heard.kind === 'unplayable') return { dance: settled, film: null };
  if (heard.kind === 'found') return { dance: settled, film: { offsetSec: heard.offsetSec, sections: [], sound: 'sure' } };
  if (!settled || settled.sections.length > 0) return { dance: settled, film: null };
  // Matched to the dance, whose place in the song is known.
  const beside = await hearSections(session, { videoId: film.videoId, videoSeconds: film.seconds, songSeconds: dance.seconds }, danceSound, filmSound);
  if (beside.kind === 'no_sound' || beside.kind === 'stopped') return beside.kind;
  if (beside.kind === 'unclear') return { dance: settled, film: 'other' };
  if (beside.kind !== 'found') return { dance: settled, film: null };
  return { dance: settled, film: besideSong(beside, settled.offsetSec) };
}

/** Sections found against the dance, told against the karaoke video (dance time = karaoke time + danceOffset). */
export function besideSong(found: { offsetSec: number; sections: readonly TimeSection[] }, danceOffset: number): Settled {
  const start = Math.max(0, danceOffset);
  const first = found.offsetSec + sectionOffset(found.sections, start) + danceOffset;
  const later = found.sections.filter((section) => section.fromSec > start).map((section) => ({ fromSec: Math.round((section.fromSec - danceOffset) * 100) / 100, offsetSec: roundOffset(found.offsetSec + section.offsetSec + danceOffset - first) }));
  return later.length > 0 ? { offsetSec: roundOffset(first), sections: [{ fromSec: 0, offsetSec: 0 }, ...later], sound: 'parts' } : { offsetSec: roundOffset(first), sections: [], sound: 'sure' };
}

/**
 * D-120 — the start of a learned dance found from the sound, and saved.
 * `score`: the dance's score; only a sure answer for a dance at the publishing score or more checks
 * the start (shown to visitors); otherwise the offset is filled in for the operator to check, unless
 * visitors have the dance already: its start stays then (D-156).
 */
export async function findTiming(
  session: LearnSession,
  input: { danceVideoId: string; songVideoId: string; danceSeconds: number; score: number | null },
  report: (stage: 'dance' | 'rough' | 'check') => void,
): Promise<TimingOutcome> {
  const heard = await hearTiming(session, input, report);
  if (heard.kind !== 'found') return heard;
  const { offsetSec, result } = heard;
  const published = heard.sure && input.score !== null && input.score >= PUBLISH_SCORE;
  await adminApi(`/dance/learned/${input.danceVideoId}/songs/${input.songVideoId}`, {
    method: 'PUT',
    body: published ? { offsetSec, timingConfirmed: true, byProgram: true } : { offsetSec, keepShown: true },
  });
  return { kind: 'found', offsetSec, sure: heard.sure, published, result };
}
