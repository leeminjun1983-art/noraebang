import { doubtfulLook, headcount, mostlyBack, seenAlone, type FindLook, type FindReason, type FindVerdict, type ScanChecks, type TimeSection } from '@gk/dance-coach';
import { cameraRank, lengthGap, type KaraokeGate } from '@gk/search';
import { isRefused, judgeVideo, mayUse } from './gate';

/** Same shapes as the server's dance finds service (apps/server/src/services/dance-finds.ts), D-138. */
export interface DanceFind {
  danceVideoId: string;
  /** D-139: a dance, or the song's music video. */
  kind: 'dance' | 'mv';
  title: string;
  channelTitle: string;
  durationSec: number | null;
  fit: 'fits' | 'short' | 'long' | 'unknown';
  mirrored: boolean;
  /** D-169: the operator gave its link for this song. */
  given?: boolean;
  /** D-157: its channel's dance videos were wrong several times: taken last. */
  avoid?: boolean;
  group: boolean;
  /** D-141: shorts, one verse, an angle... by its title. */
  partial: boolean;
  /** D-142: another upload of a video that is on the list. */
  duplicate: boolean;
  /** D-142: the title says that one person dances. */
  single: boolean;
  offsetSec: number;
  /** D-147: shifts on top of offsetSec for parts of the song ([]: none). */
  sections: TimeSection[];
  sound: '' | 'sure' | 'guess' | 'drift' | 'none' | 'parts';
  /** D-199: its start was a guess, and it was heard from beginning to end for it. */
  heardWhole?: boolean;
  /** D-200: nothing came of it in time, so the song goes on without it for now. */
  aside?: boolean;
  verdict: FindVerdict;
  /** D-139: confirmed by the program. */
  byProgram: boolean;
  reasons: FindReason[];
  note: string;
  /** D-139: true — sent to the dance motion review (one person dances). */
  solo: boolean | null;
  look: FindLook | null;
  checks: ScanChecks | null;
  /** D-231: sent on to be scanned by a person, whatever the look says. */
  said?: boolean;
  /** D-231: its moves were read and kept. */
  scanned?: boolean;
  /** D-231: a music video uploaded by the singer or the label. */
  official?: boolean;
}
export interface FindSong {
  songVideoId: string;
  title: string;
  durationSec: number | null;
  mvLooked: boolean;
  /** D-143: false when its karaoke video does not play inside this site, or did not pass the gate (D-231): nothing can be timed to it. */
  playable: boolean;
  /** D-231: what the gate says of its karaoke video, and why. */
  karaoke?: KaraokeGate;
  /** D-194: false when its karaoke video has the melody removed, chorus or another key. */
  ordinary: boolean;
  finds: DanceFind[];
}
export interface FindIntake {
  added: number;
  known: number;
  unfit: number;
  unplayable: number;
}
export interface FindAutoStep extends FindIntake {
  songVideoId: string;
  state: 'more' | 'done' | 'busy';
}

/** D-194: the program goes on with it: its karaoke video plays, and is the ordinary backing track. */
export const canGoOn = (song: Pick<FindSong, 'playable' | 'ordinary'>): boolean => song.playable && song.ordinary;

/** D-200: laid aside; or too short or too long to be played beside the song, a piece or an angle by its title, or refused by the gate (D-231), and not chosen all the same. */
export const isUnfit = (find: DanceFind): boolean => find.aside === true || (find.verdict !== 'use' && (find.fit === 'short' || find.fit === 'long' || find.partial || find.duplicate || isRefused(find)));
/** Waiting for the operator. */
export const isOpen = (find: DanceFind): boolean => find.verdict === '' && !isUnfit(find);
/** D-142: one person dancing, as seen or sent on by a person; next, as the title says. */
const alone = (find: DanceFind): number => (isAlone(find) ? 0 : find.look === null && find.single ? 1 : 2);
/** One person first, then the most promising: shown to visitors, sound matched, waiting, left out. */
const rank = (find: DanceFind): number => (find.verdict === 'use' ? 0 : find.verdict === 'drop' ? 4 : find.sound === 'sure' ? 1 : find.sound === 'none' || find.sound === 'drift' ? 3 : 2);
/** D-169: the operator's own link first, then the dance as long as the karaoke video. A music video is not told by its length. */
const closest = (songSec: number | null) => (a: DanceFind, b: DanceFind): number =>
  a.kind !== 'dance' || b.kind !== 'dance' ? 0 : Number(b.given ?? false) - Number(a.given ?? false) || Number(cameraRank(a.title) === 2) - Number(cameraRank(b.title) === 2) || lengthGap(a.durationSec, songSec) - lengthGap(b.durationSec, songSec);
export const inOrder = (finds: readonly DanceFind[], songSec: number | null): DanceFind[] => finds.filter((find) => !isUnfit(find)).sort((a, b) => Number(a.verdict === 'drop') - Number(b.verdict === 'drop') || alone(a) - alone(b) || rank(a) - rank(b) || closest(songSec)(a, b));

/** The next video of the song to decide on; null when none is left. */
export const nextOpen = (finds: readonly DanceFind[], after: string, songSec: number | null): string | null => inOrder(finds, songSec).find((find) => isOpen(find) && find.danceVideoId !== after)?.danceVideoId ?? null;

/** "3:28" */
export const minutes = (seconds: number | null): string => (seconds === null ? '-' : `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`);

/**
 * D-141 — how much the program does for one song by itself: this many videos of each sort are timed
 * and shown (a few more tried when one does not match), and this many looked at for one dancer.
 * The rest are spare: a person can still choose them.
 */
export const AUTO_PLAN = { solo: 3, other: 2, mv: 1, misses: 2, looks: 8 } as const;
type Sort = 'solo' | 'other' | 'mv';
const SORTS: readonly Sort[] = ['solo', 'other', 'mv'];
const sortOf = (find: DanceFind): Sort => (find.kind === 'mv' ? 'mv' : seenAlone(find) ? 'solo' : 'other');
/** Taken after the others: a body cut off (D-187), or seen mostly from behind (D-190). */
const doubtful = (find: DanceFind): boolean => doubtfulLook(find.look) || mostlyBack(find.checks);
/** Channels often wrong last (D-157); doubtful ones before them; one person by the title first; then the closest in length (D-169, a moving camera after the others); mirrored videos last: mostly the same dance again. */
export const plainFirst = (finds: DanceFind[], songSec: number | null): DanceFind[] => finds.sort((a, b) => Number(a.avoid ?? false) - Number(b.avoid ?? false) || Number(doubtful(a)) - Number(doubtful(b)) || Number(b.single) - Number(a.single) || closest(songSec)(a, b) || Number(a.mirrored) - Number(b.mirrored));

/** The next video of the song to look at; null when enough is known. First the dances, for one dancer; a group by its title only when it would be timed next. */
export function nextToLook(song: FindSong): DanceFind | null {
  if (!canGoOn(song)) return null;
  const dances = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find));
  const enough = dances.filter((find) => sortOf(find) === 'solo').length >= AUTO_PLAN.solo || song.finds.filter((find) => find.kind === 'dance' && find.look !== null).length >= AUTO_PLAN.looks;
  const dance = enough ? undefined : plainFirst(dances.filter((find) => find.look === null && !find.group), song.durationSec)[0];
  // D-231: what would be timed next, if only somebody had looked at it: a group, or a music video of an unknown uploader.
  return dance ?? (nextToTime(song) ? null : timeNext(song, (find) => judgeVideo(find).state === 'unseen'));
}

/** The next video of the song to time by its sound; null when enough are shown or too many did not match. */
export const nextToTime = (song: FindSong, skip: ReadonlySet<string> = new Set()): DanceFind | null => timeNext(song, (find) => mayUse(find) && !skip.has(find.danceVideoId));

function timeNext(song: FindSong, fits: (find: DanceFind) => boolean): DanceFind | null {
  if (!canGoOn(song)) return null;
  for (const sort of SORTS) {
    const finds = song.finds.filter((find) => sortOf(find) === sort && !isUnfit(find));
    if (finds.filter((find) => find.verdict === 'use').length >= AUTO_PLAN[sort]) continue;
    const open = finds.filter(isOpen);
    const waits = (find: DanceFind) => find.sound === '' || find.sound === 'sure';
    if (open.filter((find) => !waits(find)).length >= AUTO_PLAN.misses) continue;
    const next = plainFirst(open.filter((find) => waits(find) && fits(find)), song.durationSec)[0];
    if (next) return next;
  }
  return null;
}

/** D-218: several people dance in it, by its title or as the look told. */
export const isSeveral = (find: DanceFind): boolean => !seenAlone(find) && (find.group || find.look === 'not_solo');
/**
 * D-165: one person dances in it, as a person said or the look told. D-235: `solo` true from the
 * program only means "sent on to be scanned", which a dance of several is too (D-218): that is not one person.
 */
export const isAlone = (find: DanceFind): boolean => (find.solo === true ? find.said === true || !isSeveral(find) : find.solo === null && seenAlone(find));
/** D-225: nobody counted its people close up yet: looked at before it is timed or scanned. */
export const isUncounted = (find: DanceFind): boolean => judgeVideo(find).state === 'unseen';
/** D-225: a group too large, too dark or too small to follow one of, as counted. D-237: that it was scanned before does not make it any better to scan again. */
export const hopelessCrowd = (find: DanceFind): boolean => isSeveral(find) && isRefused({ ...find, scanned: false });
/** D-218: of one song, this many dances of several people are scanned. */
export const CROWD_TRIES = 2;
const unsure = (find: DanceFind): boolean => find.sound === 'none' || find.sound === 'drift';
/**
 * D-218: the dances of several people to scan one dancer of, the best first: a practice video with a
 * camera that stands still, then the closest in length. A moving camera and what a person
 * said is not one person's (`solo` false) are left out. D-225: so is one that is too large, too
 * dark or too small to follow one of; those counted come first, the fewest people before the others.
 */
export function crowds(song: Pick<FindSong, 'finds'> & Partial<Pick<FindSong, 'durationSec'>>, skip: ReadonlySet<string> = new Set()): DanceFind[] {
  const sent = (find: DanceFind) => find.solo === true;
  const full = song.finds.filter((find) => sent(find) && find.verdict !== 'drop' && isSeveral(find) && !hopelessCrowd(find)).length >= CROWD_TRIES;
  const finds = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find) && !(find.avoid ?? false) && (sent(find) || (find.solo === null && !full)) && isSeveral(find) && !isAlone(find) && find.look !== 'unread' && !hopelessCrowd(find) && cameraRank(find.title) !== 2 && !(find.verdict === '' && unsure(find)) && !skip.has(find.danceVideoId));
  return plainFirst(finds, song.durationSec ?? null).sort((a, b) => Number(sent(b)) - Number(sent(a)) || Number(isUncounted(a)) - Number(isUncounted(b)) || cameraRank(a.title) - cameraRank(b.title) || (headcount(a.checks) ?? 0) - (headcount(b.checks) ?? 0));
}
/** D-235: a dance of one person is left to try, or one that nobody looked at yet and may be of one: it goes before every dance of several, sent on or not. */
export const mayBeAlone = (song: Pick<FindSong, 'finds'>, skip: ReadonlySet<string> = new Set()): boolean =>
  song.finds.some((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find) && !skip.has(find.danceVideoId) && !(find.verdict === '' && unsure(find)) && (isAlone(find) || (find.look === null && find.solo === null && !find.group)));
/** D-236: a dance whose link the operator gave for the song and that was not scanned yet: the one reason to go on with a song that visitors dance to. */
export const givenLeft = (song: Pick<FindSong, 'finds'> | null): boolean =>
  song?.finds.some((find) => find.kind === 'dance' && find.given === true && !find.scanned && find.verdict !== 'drop' && !isUnfit(find)) ?? false;
/** D-218: nobody dances alone in any video of the song: the dance of several to scan now; null: none is timed yet, or none is left. */
export function crowdToScan(song: FindSong | null, skip: ReadonlySet<string> = new Set()): DanceFind | null {
  if (!song || !canGoOn(song)) return null;
  if (mayBeAlone(song, skip)) return null;
  const [best] = crowds(song, skip);
  return best && !isUncounted(best) && (best.verdict === 'use' || best.sound === 'guess') ? best : null;
}
/** D-140: visitors have it and the look saw one person, but nobody sent it on to be scanned or took it back yet. */
export const isUnsent = (find: DanceFind): boolean => find.kind === 'dance' && find.verdict === 'use' && find.solo === null && seenAlone(find);
/** D-167: one person dances in it and the sound gave a start without being sure of it: good enough to scan, a person hears it at the end. */
export const isGuess = (find: DanceFind): boolean => find.kind === 'dance' && find.verdict === '' && find.sound === 'guess' && !isUnfit(find) && isAlone(find);
/** The program only guessed its start, and no person said it is right. */
export const isGuessedStart = (find: DanceFind): boolean => find.verdict === 'use' && find.byProgram && find.sound === 'guess';
/** D-199, D-216: visitors have it with a guessed start, and it was not heard from beginning to end yet. */
export const guessToHear = (find: DanceFind): boolean => isGuessedStart(find) && !find.heardWhole;
/** D-216: the dance and the music video of a song to be heard against each other; null: no start of them is a guess that was not heard as a whole. */
export function toSettle(song: FindSong): { dance: DanceFind; film: DanceFind | null } | null {
  if (!canGoOn(song)) return null;
  const used = song.finds.filter((find) => find.verdict === 'use');
  const film = used.find((find) => find.kind === 'mv') ?? null;
  const dances = used.filter((find) => find.kind === 'dance');
  const doubt = dances.find(guessToHear);
  if (doubt) return { dance: doubt, film };
  const sure = film && guessToHear(film) ? (dances.find((find) => !isGuessedStart(find)) ?? dances[0]) : undefined;
  return sure ? { dance: sure, film } : null;
}
/** D-167: the dance to scan although its start is not sure; null when a sure one of one person is there, or none at all. */
export function guessToScan(song: FindSong | null, skip: ReadonlySet<string> = new Set()): DanceFind | null {
  if (!song || !canGoOn(song)) return null;
  const finds = song.finds.filter((find) => !find.aside && !skip.has(find.danceVideoId));
  if (finds.some((find) => find.kind === 'dance' && find.verdict === 'use' && isAlone(find))) return null;
  return plainFirst(finds.filter(isGuess), song.durationSec)[0] ?? null;
}
/** D-165: of one song, this many dances of one person (or music videos) whose sound did not settle the start are tried. */
export const ONE_MISSES = 3;

/**
 * D-165 — what to do next for a song that needs one dance of one person and one music video, no
 * more: the look and the timing take turns, so the first dance that is both alone and in time ends
 * the search. D-167: when no start is sure, the scan goes on with a guessed one (`guessToScan`); what is
 * taken last (`avoid`, such as a line dance) only when the others give nothing. `skip`: does not play, or its scan was no good. null: found, or nothing left to try.
 */
export function nextForOne(song: FindSong, skip: ReadonlySet<string> = new Set()): { step: 'look' | 'time'; find: DanceFind } | null {
  if (!canGoOn(song)) return null;
  const usable = song.finds.filter((find) => find.verdict !== 'drop' && !isUnfit(find) && !skip.has(find.danceVideoId));
  const waits = (find: DanceFind) => isOpen(find) && (find.sound === '' || find.sound === 'sure');
  const missed = (finds: DanceFind[]) => finds.filter((find) => isOpen(find) && !waits(find)).length;
  const time = (finds: DanceFind[], misses: number) => {
    const find = missed(finds) < misses ? plainFirst(finds.filter(waits), song.durationSec)[0] : undefined;
    // D-231: what nobody looked at is looked at before it is timed.
    return find ? { step: mayUse(find) ? ('time' as const) : ('look' as const), find } : null;
  };
  const dances = usable.filter((find) => find.kind === 'dance');
  const alone = dances.filter(isAlone);
  if (!alone.some((find) => find.verdict === 'use')) {
    const looked = song.finds.filter((find) => find.kind === 'dance' && find.look !== null).length;
    // D-187: the search ends early only when there is something to go on with; else every video is tried.
    const guessed = dances.some(isGuess);
    const misses = guessed ? ONE_MISSES : Number.POSITIVE_INFINITY;
    const tries = missed(alone) < misses;
    const mayLook = looked < AUTO_PLAN.looks || (!guessed && !alone.some(waits));
    for (const last of [false, true]) {
      const tier = dances.filter((find) => ((find.avoid ?? false) || (find.solo === null && doubtful(find))) === last);
      const own = tries ? time(tier.filter(isAlone), misses) : null;
      if (own) return own;
      const toLook = tries && mayLook ? plainFirst(tier.filter((find) => find.look === null && find.solo === null && !find.group && !(find.verdict === '' && (find.sound === 'none' || find.sound === 'drift'))), song.durationSec)[0] : undefined;
      if (toLook) return { step: 'look', find: toLook };
      if (tier.some(isGuess)) break;
    }
    // D-218: nobody dances alone: one of several is timed, to scan one dancer of it (`crowdToScan`).
    const [crowd] = dances.some(isGuess) ? [] : crowds(song, skip);
    if (crowd && isUncounted(crowd)) return { step: 'look', find: crowd };
    if (crowd) return crowd.verdict === 'use' || crowd.sound === 'guess' ? null : { step: 'time', find: crowd };
    // Nobody dances alone: one dance is timed all the same, for visitors to watch.
    if (!dances.some(isGuess)) return alone.length > 0 || dances.some((find) => find.verdict === 'use') ? null : time(dances, AUTO_PLAN.misses);
  }
  return nextVideo(song, skip);
}

/** The music video of the song to time next; null: it has one, or nothing is left to try. */
export function nextVideo(song: FindSong, skip: ReadonlySet<string> = new Set()): { step: 'look' | 'time'; find: DanceFind } | null {
  if (!canGoOn(song)) return null;
  const videos = song.finds.filter((find) => find.kind === 'mv' && find.verdict !== 'drop' && !isUnfit(find) && !skip.has(find.danceVideoId));
  if (videos.some((find) => find.verdict === 'use')) return null;
  const open = videos.filter(isOpen);
  const waits = open.filter((find) => find.sound === '' || find.sound === 'sure');
  const find = open.length - waits.length < AUTO_PLAN.misses ? plainFirst(waits, song.durationSec)[0] : undefined;
  // D-231: whether it is a film at all comes first.
  return find ? { step: mayUse(find) ? 'time' : 'look', find } : null;
}
/** D-193: no music video could be timed for sure: the one whose start the sound guessed is taken, and marked for a look. */
export function guessedVideo(song: FindSong | null): DanceFind | null {
  if (!song || !canGoOn(song) || song.finds.some((find) => find.kind === 'mv' && find.verdict === 'use')) return null;
  return plainFirst(song.finds.filter((find) => find.kind === 'mv' && isOpen(find) && mayUse(find) && find.sound === 'guess'), song.durationSec)[0] ?? null;
}
