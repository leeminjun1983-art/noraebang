import { LEARNED_QUALITY_LIMITS, PUBLISH_SCORE, type LearnedQuality } from '@gk/dance-coach';
import type { AttemptReason, LearnedUpgradeView } from '@/lib/learn/types';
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
              : reason === 'not_solo'
                ? tx('1인 영상이 아님', 'Not one person dancing')
                : reason === 'body_hidden'
                  ? tx('몸이 다 보이지 않음(손·발 포함)', 'Whole body not in view (hands and feet too)')
                  : reason === 'dancer_size'
                    ? tx('댄서가 너무 작거나 큼', 'Dancer too small or too large')
                    : reason === 'low_score'
                      ? tx(`품질 ${PUBLISH_SCORE}점 미만`, `Score under ${PUBLISH_SCORE}`)
                      : tx('운영자가 건너뜀', 'Skipped by the operator');

/** D-115: the scan's score (0–100), and whether one video is enough to publish it. */
export const scoreText = (tx: Tx, score: number | null): string =>
  score === null
    ? tx('품질 점수 없음(측정 전 스캔)', 'No score (scanned before it was measured)')
    : score >= PUBLISH_SCORE
      ? tx(`품질 ${score}점 · 영상 1개로 공개 가능`, `Score ${score} · may be published on one video`)
      : tx(`품질 ${score}점 · ${PUBLISH_SCORE}점 미만이라 공개 안 됨(다른 영상으로 다시 스캔)`, `Score ${score} · under ${PUBLISH_SCORE}, not published (scan another video)`);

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

/** D-116 — what saving did to the song's other learned dances (ends with a space when not empty). */
export function upgradeText(tx: Tx, upgrade: LearnedUpgradeView): string {
  const c = upgrade.compare;
  switch (upgrade.status) {
    case 'merged':
      return tx(
        `같은 곡의 기존 안무(${upgrade.baseVideoId})와 동작이 일치해 합쳤습니다. 기존 안무가 더 정확해졌고, 이 영상은 따로 목록에 나오지 않습니다. `,
        `The moves agree with the song's learned dance (${upgrade.baseVideoId}), so they were merged into it: it is surer now, and this video is not listed on its own. `,
      );
    case 'base':
      return tx('같은 곡의 다른 안무를 이 영상에 합쳐 더 정확하게 만들었습니다. ', "The song's other learned dance was merged into this one to make it surer. ");
    case 'different':
      return c
        ? tx(
            `같은 곡의 다른 안무(${c.withVideoId})와 동작이 달라 합치지 않았습니다 (차이 중앙값 ${c.median}°). `,
            `Not merged: the moves differ from the song's other learned dance (${c.withVideoId}) (median ${c.median}°). `,
          )
        : '';
    default:
      return '';
  }
}

/** D-113, D-117 — why a pasted or channel dance video was left out. */
export const inboxSkipText = (tx: Tx, reason: string): string => {
  const texts: Record<string, [string, string]> = {
    unsuited: ['튜토리얼·느리게·리액션·쇼츠 등', 'Tutorial, slowed, reaction, short ...'],
    mirrored: ['거울모드(좌우 반전)', 'Mirrored'],
    too_short: ['1분보다 짧음', 'Shorter than a minute'],
    too_long: ['10분보다 김', 'Longer than 10 minutes'],
    live: ['라이브 방송', 'Live stream'],
    not_embeddable: ['다른 사이트에서 재생 금지', 'Not playable outside YouTube'],
    group: ['여러 명(팀·단체 커버)', 'Several dancers (team, group cover)'],
    partial: ['쇼츠·1절·앵글', 'A short, one verse or an angle'],
    moving_camera: ['무대·뮤직비디오·교차편집', 'Stage, music video or stage mix'],
    not_dance: ['안무 영상이 아님(채널의 다른 영상)', "Not a dance video (the channel's other uploads)"],
    operator: ['운영자가 뺌', 'Left out by the operator'],
    excluded: ['목록에서 뺌 (다시 안 나옴)', 'Taken off for good'],
  };
  const text = texts[reason];
  return text ? tx(text[0], text[1]) : reason;
};
