'use client';

import { ALIGN_LIMITS, ALIGN_RANGE_SEC, PUBLISH_SCORE, alignSections, alignTracks, credibleStart, toTrack, type AlignResult, type AudioTrack, type TimeSection } from '@gk/dance-coach';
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

/** Seconds of the noraebang video listened to late in the song: the dance's stretch and 3 s on both sides. */
const LATER_SONG_SEC = LATER_LISTEN_SEC + 6;

/**
 * D-141 — what was heard of one noraebang video, so that its other dance videos do not make it play
 * again. Features only, in memory, for as long as the song is worked on.
 */
export class SongSound {
  private all: AudioTrack | null | undefined;
  private readonly heard: Array<{ from: number; seconds: number; track: AudioTrack | null }> = [];
  constructor(
    private readonly session: LearnSession,
    readonly songVideoId: string,
  ) {}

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
export async function hearSections(session: LearnSession, input: { videoId: string; videoSeconds: number; songSeconds: number }, sound: SongSound): Promise<HeardSections> {
  if (!session.hasSound) return { kind: 'no_sound' };
  const heard = await session.listen(input.videoId, 0, Math.max(30, input.videoSeconds - 1), SECTION_RATE);
  if (typeof heard === 'string') return { kind: heard };
  const video = toTrack(heard);
  const song = await sound.whole(input.songSeconds);
  if (typeof song === 'string') return { kind: song };
  const result = video && song ? alignSections(video, song) : null;
  if (!result?.clear) return { kind: 'unclear' };
  const offsetSec = roundOffset(result.sections[0]!.offsetSec);
  return { kind: 'found', offsetSec, sections: result.sections.length > 1 ? result.sections.map((section) => ({ fromSec: section.fromSec, offsetSec: roundOffset(section.offsetSec - offsetSec) })) : [] };
}

/** D-199: the whole of two videos is matched in steps of 0.2 s: this near, it means the same start. */
const SAME_START_SEC = 0.5;

/**
 * D-199 — the guessed start of a dance settled without a person (nothing is saved): both videos are
 * heard from beginning to end. One start all through that is the guessed one makes it sure; another
 * one is looked for again at normal speed, for the exact second. Null: still a guess.
 */
export async function settleGuess(session: LearnSession, input: { danceVideoId: string; danceSeconds: number; songSeconds: number; guessSec: number }, sound: SongSound): Promise<{ offsetSec: number } | null | 'no_sound' | 'unplayable' | 'stopped'> {
  const whole = await hearSections(session, { videoId: input.danceVideoId, videoSeconds: input.danceSeconds, songSeconds: input.songSeconds }, sound);
  if (whole.kind === 'unclear') return null;
  if (whole.kind !== 'found') return whole.kind;
  // Cut or lengthened somewhere: no single start is right.
  if (whole.sections.length > 0) return null;
  if (Math.abs(whole.offsetSec - input.guessSec) <= SAME_START_SEC) return { offsetSec: input.guessSec };
  const from = Math.max(danceListenFrom(input.danceSeconds), Math.ceil(whole.offsetSec) + 3);
  const heard = await session.listen(input.danceVideoId, from, DANCE_LISTEN_SEC, 1);
  if (typeof heard === 'string') return heard;
  const songFrom = Math.max(0, Math.floor(from - whole.offsetSec) - 3);
  const songTrack = await sound.stretch(songFrom, DANCE_LISTEN_SEC + 7);
  if (typeof songTrack === 'string') return songTrack;
  const dance = toTrack(heard);
  const result = dance && songTrack ? alignTracks(dance, songTrack, { min: whole.offsetSec - 1, max: whole.offsetSec + 1 }) : null;
  return result && result.match >= ALIGN_LIMITS.minMatch && Math.abs(result.offsetSec - whole.offsetSec) <= SAME_START_SEC ? { offsetSec: roundOffset(result.offsetSec) } : null;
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
    body: published ? { offsetSec, timingConfirmed: true } : { offsetSec, keepShown: true },
  });
  return { kind: 'found', offsetSec, sure: heard.sure, published, result };
}
