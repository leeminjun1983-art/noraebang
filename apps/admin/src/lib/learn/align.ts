'use client';

import { ALIGN_RANGE_SEC, PUBLISH_SCORE, alignTracks, confirmAlignment, toTrack, type AlignResult } from '@gk/dance-coach';
import { adminApi } from '../api';
import type { LearnSession } from './session';

/** D-120: seconds of the dance video listened to. */
export const DANCE_LISTEN_SEC = 20;
/** The check at normal speed listens a little more than the dance stretch, around the rough answer. */
const CHECK_MARGIN_SEC = 2;

export type TimingOutcome =
  /** Found and saved; `published`: sure and good enough, so the start was checked and visitors get it. */
  | { kind: 'found'; offsetSec: number; sure: boolean; published: boolean; result: AlignResult }
  /** The two did not match clearly enough to say; nothing was saved. */
  | { kind: 'unclear' }
  /** The shared tab has no sound (the operator unticked "share tab audio"). */
  | { kind: 'no_sound' }
  | { kind: 'unplayable' }
  | { kind: 'stopped' };

/** Where in the dance video to listen: a third of the way in, where the music surely plays. */
export function danceListenFrom(danceSeconds: number): number {
  const from = Math.round(danceSeconds * 0.35);
  return Math.max(5, Math.min(from, Math.max(5, Math.floor(danceSeconds) - DANCE_LISTEN_SEC - 5)));
}

/** Seconds as stored: to 0.05 s. */
export const roundOffset = (seconds: number): number => Math.round(seconds * 20) / 20;

export type HeardTiming = Exclude<TimingOutcome, { kind: 'found' }> | { kind: 'found'; offsetSec: number; sure: boolean; result: AlignResult };

/**
 * D-120 — finds the start of a dance video in a noraebang video from the sound of the two (nothing
 * is saved): the dance video's stretch at normal speed, the noraebang video around it fast (2×,
 * where the player offers it) for a rough answer, then again at normal speed for the number.
 */
export async function hearTiming(
  session: LearnSession,
  input: { danceVideoId: string; songVideoId: string; danceSeconds: number },
  report: (stage: 'dance' | 'rough' | 'check') => void,
): Promise<HeardTiming> {
  if (!session.hasSound) return { kind: 'no_sound' };
  const from = danceListenFrom(input.danceSeconds);
  report('dance');
  const danceHeard = await session.listen(input.danceVideoId, from, DANCE_LISTEN_SEC, 1);
  if (typeof danceHeard === 'string') return { kind: danceHeard === 'no_sound' ? 'no_sound' : danceHeard };
  const dance = toTrack(danceHeard);
  if (!dance) return { kind: 'unclear' };
  // dance time = noraebang time + offset: offsets of ±ALIGN_RANGE_SEC put the stretch here.
  const roughFrom = Math.max(0, from - ALIGN_RANGE_SEC);
  const roughSeconds = from + DANCE_LISTEN_SEC + ALIGN_RANGE_SEC - roughFrom;
  const fast = session.player()?.getAvailablePlaybackRates().includes(2) ? 2 : 1;
  report('rough');
  const roughHeard = await session.listen(input.songVideoId, roughFrom, roughSeconds, fast);
  if (typeof roughHeard === 'string') return { kind: roughHeard === 'no_sound' ? 'no_sound' : roughHeard };
  const roughTrack = toTrack(roughHeard);
  const rough = roughTrack ? alignTracks(dance, roughTrack) : null;
  if (!rough) return { kind: 'unclear' };
  report('check');
  const checkFrom = Math.max(0, from - rough.offsetSec - CHECK_MARGIN_SEC);
  const checkHeard = await session.listen(input.songVideoId, checkFrom, DANCE_LISTEN_SEC + 2 * CHECK_MARGIN_SEC, 1);
  if (checkHeard === 'stopped') return { kind: 'stopped' };
  const checkTrack = typeof checkHeard === 'string' ? null : toTrack(checkHeard);
  const check = checkTrack ? alignTracks(dance, checkTrack, { min: rough.offsetSec - 1.5, max: rough.offsetSec + 1.5 }) : null;
  const result = confirmAlignment(rough, check);
  return { kind: 'found', offsetSec: roundOffset(result.offsetSec), sure: result.sure, result };
}

/**
 * D-120 — the start of a learned dance found from the sound, and saved.
 * `score`: the dance's score; only a sure answer for a dance at the publishing score or more checks
 * the start (shown to visitors); otherwise the offset is filled in for the operator to check.
 */
export async function findTiming(
  session: LearnSession,
  input: { danceVideoId: string; songVideoId: string; danceSeconds: number; score: number | null },
  report: (stage: 'dance' | 'rough' | 'check') => void,
): Promise<TimingOutcome> {
  const heard = await hearTiming(session, input, report);
  if (heard.kind !== 'found') return heard;
  const { offsetSec, result } = heard;
  const published = result.sure && input.score !== null && input.score >= PUBLISH_SCORE;
  await adminApi(`/dance/learned/${input.danceVideoId}/songs/${input.songVideoId}`, {
    method: 'PUT',
    body: published ? { offsetSec, timingConfirmed: true } : { offsetSec },
  });
  return { kind: 'found', offsetSec, sure: result.sure, published, result };
}

/** What the operator reads about an outcome. */
export function timingText(tx: (ko: string, en: string) => string, outcome: TimingOutcome): string {
  switch (outcome.kind) {
    case 'found':
      return outcome.published
        ? tx(`소리로 시간을 맞췄습니다 (${outcome.offsetSec}초). 확실해서 바로 공개했습니다.`, `Timed from the sound (${outcome.offsetSec} s). Sure, so it is shown to visitors now.`)
        : outcome.sure
          ? tx(`소리로 시간을 맞췄습니다 (${outcome.offsetSec}초). 점수가 ${PUBLISH_SCORE}점 미만이라 공개하지 않았습니다.`, `Timed from the sound (${outcome.offsetSec} s). The score is under ${PUBLISH_SCORE}, so it is not shown yet.`)
          : tx(`소리로 찾은 시간 ${outcome.offsetSec}초를 넣어 두었습니다. 확실하지 않아 "시간 확인"을 기다립니다.`, `${outcome.offsetSec} s from the sound is filled in. Not sure, so it waits for "Start is right".`);
    case 'unclear':
      return tx('두 영상의 소리가 분명하게 맞지 않아 시간을 정하지 못했습니다. 직접 맞춰 주세요.', 'The two videos did not match clearly; set the start by hand.');
    case 'no_sound':
      return tx('공유한 탭에 소리가 없습니다. 탭을 다시 공유할 때 "탭 오디오도 공유"를 켜 주세요.', 'The shared tab has no sound. Share the tab again with "Also share tab audio" ticked.');
    case 'unplayable':
      return tx('영상을 재생하지 못해 시간을 맞추지 못했습니다.', 'A video did not play, so the start was not found.');
    case 'stopped':
      return tx('시간 맞추기를 멈췄습니다.', 'Timing stopped.');
  }
}
