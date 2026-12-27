import { mostlyBack, type FindLook, type ScanChecks } from '@gk/dance-coach';
import { isAlone, type DanceFind } from '@gk/dance-board';

/** D-190: what the operator's "next video" writes with the video that was passed over. */
export const PASSED_NOTE = '보다가 다음 영상으로 넘김';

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

const LOOKED: Record<Exclude<FindLook, ''>, [string, string]> = {
  no_dancer: ['춤추는 사람을 찾지 못함', 'nobody dancing was found'],
  not_solo: ['두 명 이상 보임', 'more than one person'],
  body_hidden: ['몸이 잘리거나 가려진 장면이 많음', 'the body is often cut off or hidden'],
  dancer_size: ['사람이 너무 작거나 크게 나옴', 'the dancer is too small or too large'],
  camera_cuts: ['카메라가 전환됨', 'the camera cuts'],
  unread: ['재생되지 않았거나 화면을 읽지 못함', 'it did not play or could not be read'],
};
const BACK: [string, string] = ['대부분 뒷모습', 'mostly seen from behind'];

type Seen = Pick<DanceFind, 'verdict' | 'sound' | 'solo' | 'look' | 'checks' | 'kind'>;

/** The verdict on one video of a song, with the first thing that decided it. */
export function judge(find: Seen): Judged {
  if (find.verdict === 'drop') return { level: 'out', why: ['직접 제외함', 'left out by you'] };
  if (find.kind === 'dance' && find.solo !== true) {
    if (find.solo === false) return { level: 'fail', why: ['1인 안무가 아니라고 표시함', 'marked as not one person'] };
    if (find.look === null) return { level: 'open', why: ['아직 보지 않음', 'not looked at yet'] };
    if (!isAlone(find as DanceFind)) return { level: 'fail', why: find.look ? LOOKED[find.look] : ['한 명으로 보인 장면이 적음', 'one person in too few pictures'] };
  }
  if (find.sound === 'none') return { level: 'fail', why: ['노래와 소리가 맞지 않음', 'its sound does not match the song'] };
  if (find.sound === 'drift') return { level: 'fail', why: ['중간부터 노래와 어긋남', 'drifts apart from the song'] };
  if (find.kind === 'dance' && find.solo !== true) {
    if (mostlyBack(find.checks)) return { level: 'last', why: BACK };
    if (find.look === 'body_hidden' || find.look === 'dancer_size') return { level: 'last', why: LOOKED[find.look] };
  }
  const timed: [string, string] = find.sound === 'sure' || find.sound === 'parts' ? ['노래와 시간이 맞음', 'in time with the song'] : find.sound === 'guess' ? ['시간은 짐작한 값', 'its start is a guess'] : ['노래와 맞는지 들을 차례', 'its sound is heard next'];
  const who: [string, string] = find.kind === 'mv' ? ['뮤직비디오', 'music video'] : find.solo === true ? ['1인 안무로 고름', 'chosen as one person'] : ['혼자 추고 잘 보임', 'one person, clearly seen'];
  return { level: 'pass', why: [`${who[0]}, ${timed[0]}`, `${who[1]}, ${timed[1]}`] };
}

/** The same while the look goes on: as if it ended now. */
export const judgeSoFar = (find: DanceFind, look: FindLook, checks: ScanChecks): Judged => judge({ ...find, solo: null, sound: '', look, checks });
