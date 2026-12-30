import { PASSED_NOTE, headcount, type FindLook, type ScanChecks } from '@gk/dance-coach';
import { judgeVideo, type DanceFind, type VideoWhy } from '@gk/dance-board';

/**
 * D-190 — what the program makes of a video, as it is told beside the player:
 *  open  not looked at yet
 *  pass  goes on to its scan
 *  last  scanned only when the song has nothing better
 *  fail  not used
 *  out   passed over by the operator, or left out before
 */
export type JudgeLevel = 'open' | 'pass' | 'last' | 'fail' | 'out';
export interface Judged {
  level: JudgeLevel;
  why: [string, string];
}

const LOOKED: Record<'body_hidden' | 'dancer_size', [string, string]> = {
  body_hidden: ['몸이 잘리거나 가려진 장면이 많음', 'the body is often cut off or hidden'],
  dancer_size: ['사람이 너무 작거나 크게 나옴', 'the dancer is too small or too large'],
};
/** D-231: why the gate (`judgeVideo`, the same the work and the visitors' lists go by) does not let a video through. */
const FAULTS: Partial<Record<VideoWhy, [string, string]>> = {
  no_dancer: ['춤추는 사람을 찾지 못함', 'nobody dancing was found'],
  unread: ['재생되지 않았거나 화면을 읽지 못함', 'it did not play or could not be read'],
  unclear: ['한 명으로 보인 장면이 적음', 'one person in too few pictures'],
  still: ['멈춘 그림이나 가사만 있는 영상, 뮤직비디오가 아님', 'a still picture or only words, no music video'],
  dark: ['조명이 어두움', 'too dark'],
  small: ['사람이 너무 작게 나옴', 'the dancers are too small'],
  cuts: ['카메라가 자주 전환됨', 'the camera cuts often'],
  back: ['대부분 뒷모습', 'mostly seen from behind'],
};
const people = (find: Seen): [string, string] => {
  const count = headcount(find);
  return count !== null && count > 1 ? [`${count}명이 춤춤`, `${count} people dance`] : ['두 명 이상이 춤춤', 'more than one person dances'];
};
/** Refused, or not known yet; null: it passes. */
function stopped(find: Seen): Judged | null {
  const { state, why } = judgeVideo(find);
  if (state === 'pass') return null;
  if (why === 'not_looked') return { level: 'open', why: find.kind === 'mv' ? ['공식 채널이 아니라 화면을 볼 차례', 'not from an official channel: to be looked at'] : ['아직 보지 않음', 'not looked at yet'] };
  if (why === 'not_counted') return { level: 'open', why: ['몇 명이 추는지 다시 볼 차례', 'to be looked at again: how many dance in it'] };
  if (why === 'several') return { level: 'fail', why: [`${people(find)[0]}, 한 명이 추는 영상만 씀`, `${people(find)[1]}: only dances of one person are used`] };
  const [ko, en] = FAULTS[why] ?? ['쓸 수 없음', 'cannot be used'];
  return { level: 'fail', why: [ko, en] };
}

type Seen = Pick<DanceFind, 'verdict' | 'sound' | 'solo' | 'look' | 'checks' | 'kind' | 'group' | 'byProgram'> & Partial<Pick<DanceFind, 'scanned' | 'official' | 'said'>>;

/** The verdict on one video of a song, with the first thing that decided it. */
export function judge(find: Seen): Judged {
  if (find.verdict === 'drop') return { level: 'out', why: ['직접 제외함', 'left out by you'] };
  if (find.kind === 'dance' && find.solo === false) return { level: 'fail', why: ['1인 안무가 아니라고 표시함', 'marked as not one person'] };
  const stop = stopped(find);
  if (stop) return stop;
  if (find.sound === 'none') return { level: 'fail', why: ['노래와 소리가 맞지 않음', 'its sound does not match the song'] };
  if (find.sound === 'drift') return { level: 'fail', why: ['중간부터 노래와 어긋남', 'drifts apart from the song'] };
  if (find.kind === 'dance' && find.solo !== true) {
    if (find.look === 'body_hidden' || find.look === 'dancer_size') return { level: 'last', why: LOOKED[find.look] };
  }
  const timed: [string, string] = find.sound === 'sure' || find.sound === 'parts' ? ['노래와 시간이 맞음', 'in time with the song'] : find.sound === 'guess' ? ['시간은 짐작한 값', 'its start is a guess'] : ['노래와 맞는지 들을 차례', 'its sound is heard next'];
  const who: [string, string] = find.kind === 'mv' ? ['뮤직비디오', 'music video'] : find.solo === true ? ['1인 안무로 고름', 'chosen as one person'] : ['혼자 추고 잘 보임', 'one person, clearly seen'];
  return { level: 'pass', why: [`${who[0]}, ${timed[0]}`, `${who[1]}, ${timed[1]}`] };
}

export { PASSED_NOTE };

/** The same while the look goes on: as if it ended now. */
export const judgeSoFar = (find: DanceFind, look: FindLook, checks: ScanChecks): Judged => judge({ ...find, solo: null, sound: '', scanned: false, said: false, look, checks });
