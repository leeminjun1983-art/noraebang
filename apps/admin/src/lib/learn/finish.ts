import type { Tx } from '../tx';
import { adminApi } from '../api';
import type { MotionItem } from '@gk/dance-board';

/** Why a scanned dance waits for a person (the server's names, D-181). `error`: it could not be asked. */
export type FinishWait = 'off' | 'unknown' | 'another' | 'taken_back' | 'timing' | 'said' | 'score' | 'error';

/** Gives a scanned dance to visitors without a press; null when it was given. `call`: how the server is asked. */
export async function finishByItself(item: MotionItem, call: <T>(path: string, options: { method: 'POST'; body: unknown }) => Promise<T> = adminApi): Promise<FinishWait | null> {
  return call<{ why: FinishWait | null }>(`/dance/learned/${item.find.danceVideoId}/songs/${item.song.songVideoId}/finish`, { method: 'POST', body: {} }).then(
    (answer) => answer.why,
    () => 'error' as const,
  );
}

/** All scanned dances that wait: how many visitors were given. The server does the same every few minutes. */
export const finishScanned = (): Promise<number> => adminApi<{ finished: number }>('/dance/finish-scanned', { method: 'POST', body: {} }).then((answer) => answer.finished, () => 0);

const WAITS: Record<FinishWait, [string, string]> = {
  off: ['저절로 완료하기가 꺼져 있음', 'finishing by itself is off'],
  unknown: ['노래와 연결되지 않음', 'not linked to the song'],
  another: ['이미 완성된 춤이 있는 곡', 'the song has a finished dance'],
  taken_back: ['전에 손님에게서 내린 춤', 'taken back before'],
  timing: ['시간을 맞추지 못함', 'not timed'],
  said: ['문제가 있다고 직접 누른 춤', 'you said something is wrong'],
  score: ['점수 부족', 'scored too little'],
  error: ['확인하지 못함', 'could not be checked'],
};
/** Why it waits, in a few words. */
export const waitText = (tx: Tx, why: FinishWait): string => tx(...WAITS[why]);
