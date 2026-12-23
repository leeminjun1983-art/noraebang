'use client';

import { PUBLISH_SCORE, combineReadings, encodeLearned, rescanStretches, type FeetSeen, type LearnedDance, type Pose } from '@gk/dance-coach';
import { adminApi } from '../api';
import { isMirroredVideo } from './mirrored';
import { findTiming, type TimingOutcome } from './align';
import { autoKeeps, outcomeCoverage, outcomeScore, reviewReason } from './choose';
import type { LearnSession } from './session';
import type { LearnOutcome, LearnProgress, LearnQueue, LearnQueueItem } from './types';

/** D-115: at most this many dance videos of a song are looked at before one is scanned. */
const MAX_PROBED = 4;

/** D-117: a scan under the publishing score (D-118: 90) is scanned again at these speeds (the official player's), and the readings combined. */
export const RESCAN_RATES = [0.75, 0.5] as const;

/** D-117: scanning again can help only when the dancer was misread or missed, not a cut, a refusal or nobody. */
export const rescanHelps = (outcome: LearnOutcome): boolean => outcome.kind === 'done' && !!outcome.dance && ['low_score', 'low_coverage'].includes(reviewReason(outcome));

export interface AutoStatus {
  running: boolean;
  kept: number;
  review: number;
  /** D-117: dance videos left out automatically after a look (not one person, body hidden ...). */
  filtered?: number;
  /** D-120: of the saved, those timed from the sound and published at once. */
  timed?: number;
  current: string;
  note: string;
  dancers: number | null;
}

export interface AutoHooks {
  /** False once the operator stopped (or stopped sharing). */
  isOn: () => boolean;
  status: (status: AutoStatus) => void;
  /** A video is about to be learned (the screen shows it as if entered by hand). */
  learning: (item: LearnQueueItem) => void;
  learned: () => void;
  progress: (progress: LearnProgress) => void;
  pose: (pose: Pose | null, feet?: FeetSeen | null) => void;
  /** Reloads the to-do list and review box (`all`: the learned list as well). */
  reload: (all: boolean) => Promise<void>;
  tx: (ko: string, en: string) => string;
}

/** D-118 — what the operator just put in: these dance videos first, then their channels' other videos. */
export interface LearnFocus {
  videos: string[];
  channels: string[];
}

/**
 * The next song to learn; looks up dance videos of sung songs when none is ready (search quota,
 * the operator's songs a day). With a focus, only what the operator just put in (nothing searched).
 */
async function nextToLearn(focus?: LearnFocus): Promise<LearnQueueItem | 'busy' | null> {
  const asked = focus ? `&videos=${encodeURIComponent(focus.videos.join(','))}&channels=${encodeURIComponent(focus.channels.join(','))}` : '';
  for (let round = 0; round < 20; round += 1) {
    const nextUp = await adminApi<LearnQueue>(`/dance/learn-queue?limit=1${asked}`);
    if (nextUp.items[0]) return nextUp.items[0];
    if (focus || nextUp.notLookedUp.length === 0) return null;
    const looked = await adminApi<{ looked: number; found: number; busy: boolean; left: number }>('/dance/learn-queue/lookup', { method: 'POST', body: { count: 5 } });
    if (looked.busy) return 'busy';
    if (looked.looked === 0) return null;
  }
  return null;
}

/**
 * D-102 — the automatic learning: song after song, the dance video with the fewest dancers is
 * learned (D-107) and kept when good enough (D-105), or left in the review box with the reason.
 * Runs until there is nothing more, the search limit is reached or the operator stops.
 */
export async function runAutoLearning(session: LearnSession, hooks: AutoHooks, focus?: LearnFocus): Promise<void> {
  const { tx } = hooks;
  hooks.status({ running: true, kept: 0, review: 0, filtered: 0, timed: 0, current: '', note: '', dancers: null });
  let kept = 0;
  let review = 0;
  let filtered = 0;
  let timed = 0;
  let note = '';
  while (hooks.isOn()) {
    let item: LearnQueueItem | 'busy' | null;
    try {
      item = await nextToLearn(focus);
    } catch {
      note = tx('목록을 받지 못했습니다. 잠시 뒤 다시 시작해 주세요.', 'The list could not be loaded. Start again in a while.');
      break;
    }
    if (item === 'busy') {
      note = tx('오늘 안무 영상 찾기 한도를 다 썼습니다. 내일 다시 시작하면 이어서 합니다.', "Today's dance video searches are used up. Start again tomorrow to carry on.");
      break;
    }
    if (!item) {
      note = focus
        ? tx('넣은 영상과 그 채널에서 곡을 찾은 영상을 다 익혔습니다. 곡을 못 찾은 영상은 안무영상검수의 "곡 확인"에 있습니다.', 'The videos put in and those of their channels with their song found are all learned. Those without their song wait in Dance video review under "Song".')
        : tx('지금 익힐 곡이 더 없습니다.', 'Nothing more to learn for now.');
      break;
    }
    let current = item;
    // D-115: each dance video of the song is looked at first (one person, the whole body, a good
    // size, no cuts); the first that passes is scanned, one person dancing first. What fails waits
    // for the operator with the reason.
    const options = [...(item.candidates ?? [{ videoId: item.danceVideoId, title: item.title, solo: true }])]
      .sort((a, b) => Number(b.solo) - Number(a.solo))
      .slice(0, MAX_PROBED);
    let chosen: (typeof options)[number] | null = null;
    let stopped = false;
    for (const option of options) {
      // D-134: a video the operator pasted, or one of a channel they registered, was chosen by them:
      // it is not looked at first and left out, it is scanned (its score says how good it is).
      if (item.inbox === true) {
        chosen = option;
        break;
      }
      hooks.status({ running: true, kept, review, filtered, timed, current: tx(`1인 영상인지 미리 보는 중: ${option.title || option.videoId}`, `Checking for one dancer: ${option.title || option.videoId}`), note: '', dancers: null });
      const probe = await session.probeVideo(option.videoId);
      if (probe === 'stopped' || !hooks.isOn()) {
        stopped = true;
        break;
      }
      if (probe?.ok) {
        chosen = option;
        break;
      }
      try {
        await adminApi(`/dance/learn-attempts/${option.videoId}`, {
          method: 'PUT',
          // D-117: left out automatically (the operator finds it under "자동으로 거른 영상"), not waiting for them.
          body: { songVideoId: item.songVideoId, title: option.title, status: 'skipped', reason: probe ? probe.reason : 'unplayable', coverage: 0, checks: probe?.checks ?? session.lastChecks },
        });
        filtered += 1;
      } catch {
        // Tried again next time.
      }
    }
    if (stopped) break;
    if (!chosen) {
      hooks.status({ running: true, kept, review, filtered, timed, current: '', note: '', dancers: null });
      await hooks.reload(false);
      continue;
    }
    current = { ...item, danceVideoId: chosen.videoId, title: chosen.title };
    const dancers = 1;
    hooks.learning(current);
    hooks.status({ running: true, kept, review, filtered, timed, current: current.title || current.danceVideoId, note: '', dancers });
    const mirrored = await isMirroredVideo(current.danceVideoId);
    let outcome = await session.learnVideo(current.danceVideoId, { progress: hooks.progress, pose: hooks.pose }, { mirrored });
    if (outcome.kind === 'stopped' || !hooks.isOn()) {
      hooks.learned();
      break;
    }
    // D-117: under the publishing score because the dancer was misread or missed: scanned again,
    // slower, and the readings made into one, until it reaches it or the speeds are used up.
    const readings: LearnedDance[] = outcome.kind === 'done' && outcome.dance ? [outcome.dance] : [];
    let operatorStopped = false;
    for (const [index, maxRate] of RESCAN_RATES.entries()) {
      if (autoKeeps(outcome) || !rescanHelps(outcome)) break;
      hooks.status({
        running: true,
        kept,
        review,
        filtered,
        timed,
        current: tx(`${PUBLISH_SCORE}점이 안 돼 ${maxRate}배 속도로 다시 스캔 (${index + 2}번째): ${current.title || current.danceVideoId}`, `Under ${PUBLISH_SCORE}: scanning again at ${maxRate}× (pass ${index + 2}): ${current.title || current.danceVideoId}`),
        note: '',
        dancers,
      });
      // D-122: the stretches where the dancer was seen too little are played slower still.
      const slow = outcome.kind === 'done' && outcome.dance ? rescanStretches(outcome.dance) : [];
      const again = await session.learnVideo(current.danceVideoId, { progress: hooks.progress, pose: hooks.pose }, { maxRate, slow, mirrored });
      if (again.kind === 'stopped' || !hooks.isOn()) {
        operatorStopped = true;
        break;
      }
      // A pass that does not play, sees nobody or cuts too often ends the scanning again (nothing to add).
      if (!rescanHelps(again) && !autoKeeps(again)) break;
      if (again.kind !== 'done' || !again.dance) break;
      readings.push(again.dance);
      // The best of what is known is kept: the scan so far, this pass alone, or all passes combined.
      const combined = combineReadings(readings);
      for (const option of [again, ...(combined ? [{ kind: 'done' as const, dance: combined.dance }] : [])]) {
        if ((outcomeScore(option) ?? -1) > (outcomeScore(outcome) ?? -1)) outcome = option;
      }
    }
    hooks.learned();
    if (operatorStopped) break;
    try {
      if (autoKeeps(outcome) && outcome.kind === 'done' && outcome.dance) {
        const saved = await adminApi<{ upgrade?: { status: string; baseVideoId: string } }>(`/dance/learned/${current.danceVideoId}`, {
          method: 'PUT',
          body: { document: encodeLearned(outcome.dance), title: current.title, songVideoIds: current.songVideoId ? [current.songVideoId] : [], autoLinked: true },
        });
        kept += 1;
        // D-120: the start in the noraebang video, from the sound of the two (not when the moves
        // were merged into another dance of the song: that one keeps its own start).
        if (current.songVideoId && saved.upgrade?.status !== 'merged' && session.hasSound && hooks.isOn()) {
          const danceVideoId = saved.upgrade?.baseVideoId || current.danceVideoId;
          const title = current.title || current.danceVideoId;
          const timing = await findTiming(
            session,
            { danceVideoId, songVideoId: current.songVideoId, danceSeconds: outcome.dance.startSec + outcome.dance.frames.length / outcome.dance.fps, score: outcomeScore(outcome) },
            (stage) =>
              hooks.status({
                running: true,
                kept,
                review,
                filtered,
                timed,
                current:
                  stage === 'dance'
                    ? tx(`시간 맞추기: 안무 영상 소리 듣는 중 (${title})`, `Timing: listening to the dance video (${title})`)
                    : stage === 'rough'
                      ? tx(`시간 맞추기: 노래방 영상 소리 빠르게 듣는 중`, `Timing: listening to the noraebang video, fast`)
                      : tx(`시간 맞추기: 보통 속도로 한 번 더 확인 중`, `Timing: checking once more at normal speed`),
                note: '',
                dancers: null,
              }),
          ).catch((): TimingOutcome => ({ kind: 'unclear' }));
          if (timing.kind === 'found' && timing.published) timed += 1;
          if (timing.kind === 'stopped' || !hooks.isOn()) break;
        }
      } else {
        // Only now, after scanning again, does it wait for the operator (one entry for the video).
        const coverage = outcomeCoverage(outcome);
        await adminApi(`/dance/learn-attempts/${current.danceVideoId}`, {
          method: 'PUT',
          body: {
            songVideoId: current.songVideoId,
            title: current.title,
            status: 'review',
            reason: reviewReason(outcome),
            coverage: Math.round(coverage * 1000) / 1000,
            // D-135: the check sheet goes with it, for the operator to see why.
            checks: (outcome.kind === 'done' ? outcome.dance?.quality?.checks : undefined) ?? session.lastChecks,
          },
        });
        review += 1;
      }
    } catch {
      note = tx('결과를 저장하지 못했습니다. 잠시 뒤 다시 시작해 주세요.', 'The result could not be saved. Start again in a while.');
      break;
    }
    hooks.status({ running: true, kept, review, filtered, timed, current: '', note: '', dancers: null });
    await hooks.reload(true);
  }
  hooks.status({ running: false, kept, review, filtered, timed, current: '', note, dancers: null });
  await hooks.reload(true);
}
