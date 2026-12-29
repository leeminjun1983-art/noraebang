import { crowdFault, mostlyBack, seenAlone, type CrowdFault } from '@gk/dance-coach';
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
  | 'few'
  /** A music video of the singer or the label, or one that shows people and cuts. */
  | 'official'
  | 'film'
  | 'not_looked'
  | 'not_counted'
  | 'no_dancer'
  | 'unread'
  /** Neither one person nor a group was seen clearly. */
  | 'unclear'
  /** Several people, seen from behind: mostly one who dances before a mirror, whose reflection is read as the other. */
  | 'back'
  /** A "music video" of a picture that stands still, or of nothing but words. */
  | 'still'
  | CrowdFault;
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

export function judgeVideo(find: GateFacts): VideoGate {
  // The operator's own choice stands (D-134): the reason is shown, the word is theirs.
  if (find.said || (find.verdict === 'use' && !find.byProgram)) return pass('said');
  if (find.kind === 'mv') return judgeFilm(find);
  if (find.scanned) return pass('scanned');
  if (find.look === null) return find.solo === true ? pass('said') : unseen('not_looked');
  if (find.look === 'unread') return refused('unread');
  if (find.look === 'no_dancer') return refused('no_dancer');
  const { checks } = find;
  const fault = checks && checks.pictures > 0 ? crowdFault(checks) : null;
  if (fault) return refused(fault);
  if (seenAlone(find)) return pass('one');
  if (find.look !== 'not_solo' && !find.group) return refused('unclear');
  // D-236: the one followed would be now the dancer, now the reflection.
  if (mostlyBack(checks)) return refused('back');
  return checks?.dancers === undefined ? unseen('not_counted') : pass('few');
}
export const mayUse = (find: GateFacts): boolean => judgeVideo(find).state === 'pass';
export const isRefused = (find: GateFacts): boolean => judgeVideo(find).state === 'refused';
