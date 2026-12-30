import { pictureFault, whoDances, type PictureFault } from '@gk/dance-coach';
import type { DanceFind } from './finds';

/**
 * D-231 — may the program use this dance or music video for the song? The only place that says so:
 * the work on the laptop, the server when it stores an answer, the lists and what visitors see all
 * ask here. What nobody looked at (`unseen`) does not pass: it is looked at first. Whether it runs in
 * time with the song is another question, asked after this one.
 */
export type VideoWhy =
  /** A person pressed O, or said that one person dances in it. */
  | 'said'
  /** Its moves were read well enough to be kept. */
  | 'scanned'
  | 'one'
  /** D-240: more than one person dances in it. */
  | 'several'
  /** A music video of the singer or the label, or one that shows people and cuts. */
  | 'official'
  | 'film'
  | 'not_looked'
  /** Looked at before dolls and mirrors were told apart: how many dance is not known. */
  | 'not_counted'
  | 'no_dancer'
  | 'unread'
  /** A "music video" of a picture that stands still, or of nothing but words. */
  | 'still'
  | PictureFault;
export interface VideoGate {
  state: 'pass' | 'refused' | 'unseen';
  why: VideoWhy;
}

export type GateFacts = Pick<DanceFind, 'kind' | 'verdict' | 'byProgram' | 'solo' | 'look' | 'checks' | 'group'> & Partial<Pick<DanceFind, 'scanned' | 'official' | 'said'>>;

/** A film shows people in this share of the pictures at least; a lyrics video or an album cover in none. */
const FILM_PEOPLE = 0.15;

const pass = (why: VideoWhy): VideoGate => ({ state: 'pass', why });
const refused = (why: VideoWhy): VideoGate => ({ state: 'refused', why });
const unseen = (why: VideoWhy): VideoGate => ({ state: 'unseen', why });

function judgeFilm({ official, look, checks }: GateFacts): VideoGate {
  if (official) return pass('official');
  if (look === null) return unseen('not_looked');
  if (!checks || checks.pictures === 0) return refused(look === 'no_dancer' ? 'still' : 'unread');
  return checks.one + checks.many >= FILM_PEOPLE && checks.cutsPerMin > 0 ? pass('film') : refused('still');
}

/**
 * D-240 — what the look says of a dance: one person, seen well enough to be read. The order does not
 * matter to the answer, only to the reason told: how many dance comes first.
 */
function judgeDance(find: GateFacts): VideoGate {
  if (find.look === null) return find.solo === true ? pass('said') : unseen('not_looked');
  if (find.look === 'unread') return refused('unread');
  const who = whoDances(find);
  if (who === 'nobody') return refused('no_dancer');
  if (who === 'several') return refused('several');
  const fault = find.checks && pictureFault(find.checks);
  if (fault) return refused(fault);
  return who === 'unknown' ? unseen('not_counted') : pass('one');
}

export function judgeVideo(find: GateFacts): VideoGate {
  // The operator's own choice stands (D-134): the reason is shown, the word is theirs.
  if (find.said || (find.verdict === 'use' && !find.byProgram)) return pass('said');
  if (find.kind === 'mv') return judgeFilm(find);
  return find.scanned ? pass('scanned') : judgeDance(find);
}
export const mayUse = (find: GateFacts): boolean => judgeVideo(find).state === 'pass';
export const isRefused = (find: GateFacts): boolean => judgeVideo(find).state === 'refused';

/**
 * D-240 — may its moves be read: one person dances in it, as a person said or the look saw. That it was
 * scanned before, or that somebody chose it to be watched, says nothing about that. `solo` true from the
 * program only means "sent on to be scanned".
 */
export const scanGate = (find: GateFacts): VideoGate => (find.solo === false ? refused('several') : find.said ? pass('said') : judgeDance(find));
export const isAlone = (find: GateFacts): boolean => find.kind === 'dance' && scanGate(find).state === 'pass';
/** Nobody knows yet how many dance in it: it is to be looked at. */
export const needsLook = (find: GateFacts): boolean => find.kind === 'dance' && scanGate(find).state === 'unseen';
