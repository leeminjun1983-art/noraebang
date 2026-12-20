import { LEARNED_QUALITY_LIMITS, type LearnedQuality } from '@gk/dance-coach';
import type { AttemptReason } from '@/lib/learn/types';
import type { Tx } from '@/lib/tx';

/** D-105 — why the visitors' list shows a learned song's ordinary backing track or not. */
export const LISTING_REASONS: Record<string, [string, string]> = {
  standard_shown: ['일반 반주가 목록에 나옴', 'Ordinary track listed'],
  not_in_catalogue: ['이 노래방 영상이 검수 목록에 없음 (목록에 안 나옴)', 'Not in the review catalogue (not listed)'],
  no_standard: ['검수 목록에 일반 반주가 없음', 'No ordinary track in the review catalogue'],
  standard_other_song: ['일반 반주가 다른 곡으로 묶여 있음', 'Ordinary track grouped as another song'],
  standard_gone: ['일반 반주가 삭제됨으로 기록됨', 'Ordinary track recorded as removed'],
  standard_not_embeddable: ['일반 반주가 퍼가기 금지로 기록됨', 'Ordinary track recorded as not embeddable'],
  standard_live: ['일반 반주가 라이브 영상으로 기록됨', 'Ordinary track recorded as live'],
  standard_blocked: ['일반 반주가 댄스 코치에서 꺼져 있음', 'Ordinary track switched off for Dance Coach'],
};

export const VERSION_NAMES: Record<string, [string, string]> = {
  standard: ['일반 반주', 'ordinary'],
  no_melody: ['멜로디제거', 'melody removed'],
  male_key: ['남자키', 'male key'],
  female_key: ['여자키', 'female key'],
  chorus: ['코러스', 'chorus'],
};

/** Why the automatic learning left a video for the operator. */
export const reasonText = (tx: Tx, reason: AttemptReason): string =>
  reason === 'low_coverage'
    ? tx('댄서가 잘 안 보임', 'Dancer seen too little')
    : reason === 'unsteady'
      ? tx('동작이 불안정함', 'Motion unsteady')
      : reason === 'camera_cuts'
        ? tx('카메라 앵글이 자주 바뀜', 'Camera angle changes too often')
        : reason === 'no_dancer'
          ? tx('댄서를 못 찾음', 'No dancer found')
          : reason === 'unplayable'
            ? tx('재생 안 됨', 'Did not play')
            : reason === 'too_long'
              ? tx('15분보다 김', 'Longer than 15 minutes')
              : tx('운영자가 건너뜀', 'Skipped by the operator');

/** D-105 — the quality figures, with their limits for automatic learning. */
export const qualityText = (tx: Tx, quality: LearnedQuality): string =>
  tx(
    `떨림 ${quality.jitter}°(기준 ${LEARNED_QUALITY_LIMITS.jitter}° 이하) · 다른 사람으로 바뀜 분당 ${quality.switchesPerMin}회 · 흐리게 보임 ${Math.round(quality.unclear * 100)}%`,
    `jitter ${quality.jitter}° (limit ${LEARNED_QUALITY_LIMITS.jitter}°) · dancer changed ${quality.switchesPerMin}×/min · unclear ${Math.round(quality.unclear * 100)}%`,
  ) +
  (quality.grouped === undefined
    ? ''
    : tx(
        ` · 여러 명으로 맞춤 ${Math.round(quality.grouped * 100)}% · 잘못 잡혀 버림 ${Math.round((quality.dropped ?? 0) * 100)}%`,
        ` · read from several dancers ${Math.round(quality.grouped * 100)}% · dropped as misread ${Math.round((quality.dropped ?? 0) * 100)}%`,
      )) +
  (quality.cutsPerMin === undefined
    ? ''
    : tx(
        ` · 카메라 앵글 바뀜 분당 ${quality.cutsPerMin}회(기준 ${LEARNED_QUALITY_LIMITS.cutsPerMin}회 이하)`,
        ` · camera cuts ${quality.cutsPerMin}×/min (limit ${LEARNED_QUALITY_LIMITS.cutsPerMin})`,
      ));
