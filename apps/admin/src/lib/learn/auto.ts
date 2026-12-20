'use client';

import { encodeLearned, type Pose } from '@gk/dance-coach';
import { adminApi } from '../api';
import { autoKeeps, better, outcomeCoverage, reviewReason } from './choose';
import type { LearnSession } from './session';
import type { LearnProgress, LearnQueue, LearnQueueItem } from './types';

/** D-107: at most this many dance videos of a song are counted before one is learned. */
const MAX_COUNTED = 4;

export interface AutoStatus {
  running: boolean;
  kept: number;
  review: number;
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
  pose: (pose: Pose | null) => void;
  /** Reloads the to-do list and review box (`all`: the learned list as well). */
  reload: (all: boolean) => Promise<void>;
  tx: (ko: string, en: string) => string;
}

/** The next song to learn; looks up dance videos of sung songs when none is ready (search quota, at most 20 a day). */
async function nextToLearn(): Promise<LearnQueueItem | 'busy' | null> {
  for (let round = 0; round < 20; round += 1) {
    const nextUp = await adminApi<LearnQueue>('/dance/learn-queue?limit=1');
    if (nextUp.items[0]) return nextUp.items[0];
    if (nextUp.notLookedUp.length === 0) return null;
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
export async function runAutoLearning(session: LearnSession, hooks: AutoHooks): Promise<void> {
  const { tx } = hooks;
  hooks.status({ running: true, kept: 0, review: 0, current: '', note: '', dancers: null });
  let kept = 0;
  let review = 0;
  let note = '';
  while (hooks.isOn()) {
    let item: LearnQueueItem | 'busy' | null;
    try {
      item = await nextToLearn();
    } catch {
      note = tx('목록을 받지 못했습니다. 잠시 뒤 다시 시작해 주세요.', 'The list could not be loaded. Start again in a while.');
      break;
    }
    if (item === 'busy') {
      note = tx('오늘 안무 영상 찾기 한도를 다 썼습니다. 내일 다시 시작하면 이어서 합니다.', "Today's dance video searches are used up. Start again tomorrow to carry on.");
      break;
    }
    if (!item) {
      note = tx('지금 익힐 곡이 더 없습니다.', 'Nothing more to learn for now.');
      break;
    }
    let current = item;
    // D-107: the dance video with the fewest dancers is learned (one person first).
    const options = (item.candidates ?? []).slice(0, MAX_COUNTED);
    let dancers: number | null = null;
    if (options.length > 1) {
      let best: { option: (typeof options)[number]; count: number } | null = null;
      let stopped = false;
      for (const option of options) {
        hooks.status({ running: true, kept, review, current: tx(`사람 수 세는 중: ${option.title || option.videoId}`, `Counting dancers: ${option.title || option.videoId}`), note: '', dancers: null });
        const count = await session.countDancers(option.videoId);
        if (count === 'stopped' || !hooks.isOn()) {
          stopped = true;
          break;
        }
        if (count === null) {
          try {
            await adminApi(`/dance/learn-attempts/${option.videoId}`, { method: 'PUT', body: { songVideoId: item.songVideoId, title: option.title, status: 'review', reason: 'unplayable', coverage: 0 } });
            review += 1;
          } catch {
            // Tried again next time.
          }
          continue;
        }
        // Nobody seen at that moment counts as many (a title card or an intro), not as one.
        const effective = count === 0 ? 99 : count;
        if (!best || better(option, effective, best.option, best.count)) best = { option, count: effective };
      }
      if (stopped) break;
      if (!best) {
        hooks.status({ running: true, kept, review, current: '', note: '', dancers: null });
        await hooks.reload(false);
        continue;
      }
      current = { ...item, danceVideoId: best.option.videoId, title: best.option.title };
      dancers = best.count === 99 ? null : best.count;
    }
    hooks.learning(current);
    hooks.status({ running: true, kept, review, current: current.title || current.danceVideoId, note: '', dancers });
    const outcome = await session.learnVideo(current.danceVideoId, { progress: hooks.progress, pose: hooks.pose });
    hooks.learned();
    if (outcome.kind === 'stopped' || !hooks.isOn()) break;
    try {
      if (autoKeeps(outcome) && outcome.kind === 'done' && outcome.dance) {
        await adminApi(`/dance/learned/${current.danceVideoId}`, {
          method: 'PUT',
          body: { document: encodeLearned(outcome.dance), title: current.title, songVideoIds: current.songVideoId ? [current.songVideoId] : [], autoLinked: true },
        });
        kept += 1;
      } else {
        const coverage = outcomeCoverage(outcome);
        await adminApi(`/dance/learn-attempts/${current.danceVideoId}`, {
          method: 'PUT',
          body: { songVideoId: current.songVideoId, title: current.title, status: 'review', reason: reviewReason(outcome), coverage: Math.round(coverage * 1000) / 1000 },
        });
        review += 1;
      }
    } catch {
      note = tx('결과를 저장하지 못했습니다. 잠시 뒤 다시 시작해 주세요.', 'The result could not be saved. Start again in a while.');
      break;
    }
    hooks.status({ running: true, kept, review, current: '', note: '', dancers: null });
    await hooks.reload(true);
  }
  hooks.status({ running: false, kept, review, current: '', note, dancers: null });
  await hooks.reload(true);
}
