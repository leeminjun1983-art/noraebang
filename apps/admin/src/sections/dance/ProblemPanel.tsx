'use client';

import { useState, type ReactNode } from 'react';
import { Button, cn } from '@gk/ui';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { PANEL_PROBLEMS, TRIES_MAX, fixFor, type DanceProblem, type Fix, type FoundProblem, type PanelId } from '@/lib/learn/problems';
import { useTx } from '@/lib/tx';
import { clock } from './QualityPanel';

export const PROBLEM_NAMES: Record<DanceProblem, [string, string]> = {
  song_unplayable: ['재생 안 됨', 'Does not play'],
  song_no_melody: ['멜로디 제거', 'No melody'],
  song_male_key: ['남자 키', 'Male key'],
  song_female_key: ['여자 키', 'Female key'],
  song_chorus: ['코러스', 'Chorus'],
  song_other: ['다른 노래', 'Another song'],
  dance_unplayable: ['재생 안 됨', 'Does not play'],
  dance_many: ['여러 명', 'Several people'],
  dance_blurry: ['화질 낮음', 'Poor picture'],
  dance_cropped: ['몸이 잘림', 'Body cut off'],
  dance_timing: ['시간 어긋남', 'Out of time'],
  dance_other: ['다른 영상', 'Another dance'],
  motion_arm: ['팔 틀림', 'Arms wrong'],
  motion_leg: ['다리 틀림', 'Legs wrong'],
  motion_head: ['고개 틀림', 'Head wrong'],
  motion_shaky: ['떨림', 'Shaking'],
  motion_detail: ['손·표정 없음', 'No fingers or face'],
  character_mirrored: ['좌우 반대', 'Left and right swapped'],
  character_differs: ['영상과 다르게 춤', 'Dances differently'],
};
export const PANEL_NAMES: Record<PanelId, [string, string]> = {
  song: ['노래방 영상', 'Karaoke video'],
  dance: ['안무 영상', 'Dance video'],
  motion: ['읽은 동작', 'Moves read'],
  character: ['캐릭터', 'Character'],
};
const LIMB_NAMES: Record<string, [string, string]> = { armL: ['왼팔', 'left arm'], armR: ['오른팔', 'right arm'], legL: ['왼다리', 'left leg'], legR: ['오른다리', 'right leg'] };
const FIXES: Record<Fix, { what: [string, string]; go: [string, string] }> = {
  swapSong: { what: ['같은 노래의 재생되는 노래방 영상을 찾아 바꿉니다. 시작 시간은 다시 맞춥니다.', 'Finds a karaoke video of the song that plays. The start is timed again.'], go: ['바꾸기', 'Change'] },
  standard: { what: ['일반 반주로 바꿉니다. 같은 문제가 있는 다른 곡도 함께 고칩니다.', 'Changes to the ordinary backing track, in other songs with the same trouble too.'], go: ['바꾸기', 'Change'] },
  songLink: { what: ['맞는 노래방 영상 링크를 넣어 주세요. 시작 시간은 다시 맞춥니다.', 'Enter the link of the right karaoke video. The start is timed again.'], go: ['바꾸기', 'Change'] },
  nextDance: { what: ['이 영상을 빼고 같은 노래의 다음 안무 영상으로 갑니다.', 'Takes this video off and goes to the next dance video of the song.'], go: ['바꾸기', 'Change'] },
  timing: { what: ['안무영상검수에서 시작 시간을 다시 맞춥니다.', 'Times the start again in the dance video review.'], go: ['시간 맞추기', 'Time it'] },
  rescan: { what: ['의심되는 곳과 지금 보는 곳을 더 천천히 읽으며 다시 스캔합니다.', 'Scans again, slower where it is doubtful and where you are looking.'], go: ['다시 스캔', 'Scan again'] },
  mirror: { what: ['읽은 동작의 왼쪽과 오른쪽을 바꿉니다. 다음 스캔에도 그대로 씁니다.', 'Swaps left and right in the moves, and in later scans.'], go: ['좌우 바꾸기', 'Swap'] },
};

/**
 * D-157 — one of the four panels: its picture, what the program found wrong in it, and a button
 * for each thing that can be. A press says what will happen; a second one does it.
 */
export function ProblemPanel({ id, found, tries, shown, locked, note, look, bottom, onFix, children }: {
  id: PanelId;
  found: readonly FoundProblem[];
  /** How often something was done about it. */
  tries: (problem: DanceProblem) => number;
  /** Visitors have this dance: it stays until another one is finished. */
  shown: boolean;
  locked: boolean;
  /** Instead of "nothing found". */
  note?: string;
  /** Not enough for a problem, but to be looked at: said like one. */
  look?: string;
  /** Said below the picture. */
  bottom?: ReactNode;
  /** Left out: only looked at, nothing to be said of it. */
  onFix?: ((problem: DanceProblem, fix: Fix, link: string) => void) | undefined;
  children: ReactNode;
}) {
  const tx = useTx();
  const [open, setOpen] = useState<DanceProblem | null>(null);
  const [link, setLink] = useState('');
  const mine = found.filter((one) => (PANEL_PROBLEMS[id] as readonly DanceProblem[]).includes(one.problem));
  const first = mine[0];
  const where = first?.at.slice(0, 2).map(clock).join(', ') ?? '';
  const state = first ? [first.limb ? tx(...LIMB_NAMES[first.limb]!) : tx(...PROBLEM_NAMES[first.problem]), first.limb ? tx('못 찾음', 'not found') : '', where].filter(Boolean).join(' ') + (mine.length > 1 ? tx(` 외 ${mine.length - 1}`, ` +${mine.length - 1}`) : '') : '';
  const fix = open ? fixFor(open, tries(open)) : null;
  const again = open !== null && fix === 'nextDance' && !open.startsWith('dance_');
  const videoId = parseYouTubeVideoId(link.trim());
  return (
    <section className={cn('flex min-w-0 flex-col gap-1.5 rounded-skin-md border bg-surface p-2', first ? 'border-warning' : 'border-line')} aria-label={tx(...PANEL_NAMES[id])} data-testid={`panel-${id}`} data-found={mine.map((one) => one.problem).join(' ')}>
      <h4 className="flex items-center justify-between gap-2 text-sm font-bold">
        <span className="whitespace-nowrap">{['song', 'dance', 'motion', 'character'].indexOf(id) + 1}. {tx(...PANEL_NAMES[id])}</span>
        <span className={cn('truncate text-xs', first || look ? 'text-warning' : 'text-muted')} data-testid={`panel-${id}-state`}>{first ? `▲ ${state}` : look ? `▲ ${look}` : (note ?? (onFix ? tx('찾은 이상 없음', 'Nothing found') : ''))}</span>
      </h4>
      {children}
      {bottom}
      {onFix ? <div className="flex flex-wrap gap-1 [@media(max-height:820px)]:gap-0.5" role="group" aria-label={tx('문제 고르기', 'What is wrong')}>
        {PANEL_PROBLEMS[id].map((problem) => {
          const seen = mine.some((one) => one.problem === problem);
          return (
            <button key={problem} type="button" disabled={locked} aria-pressed={open === problem} onClick={() => setOpen(open === problem ? null : problem)} className={cn('gk-focusable min-h-8 [@media(pointer:coarse)]:min-h-11 whitespace-nowrap rounded-skin-pill border px-2 [@media(max-height:820px)]:px-1.5 text-xs font-semibold disabled:opacity-50', open === problem && 'ring-2 ring-primary', seen ? 'border-warning text-warning' : 'border-line bg-surface-alt text-fg')} data-testid={`problem-${problem}`} data-found={seen}>
              {seen ? '▲ ' : ''}{tx(...PROBLEM_NAMES[problem])}{tries(problem) > 0 ? tx(` · ${tries(problem)}번 고침`, ` · tried ×${tries(problem)}`) : ''}
            </button>
          );
        })}
      </div> : null}
      {onFix && open && fix ? (
        <form
          className="flex flex-wrap items-center gap-2 text-sm"
          data-testid="problem-fix"
          data-fix={fix}
          onSubmit={(event) => {
            event.preventDefault();
            if (fix === 'songLink' && !videoId) return;
            setOpen(null);
            setLink('');
            onFix(open, fix, videoId ?? '');
          }}
        >
          <span className="min-w-40 flex-1">
            {again
              ? tx(`이미 ${TRIES_MAX}번 다시 스캔했습니다. 이번에는 같은 노래의 다른 안무 영상을 스캔해 비교합니다.`, `Scanned again ${TRIES_MAX} times already: now another dance video of the song is scanned to compare with.`)
              : shown && fix === 'nextDance'
                ? tx('같은 노래의 다른 안무 영상을 스캔합니다.', 'Scans another dance video of the song.')
                : tx(...FIXES[fix].what)}
            {shown && fix === 'mirror' ? tx(' 손님 화면에도 바로 바뀝니다.', ' Visitors see it at once.') : ''}
            {shown && fix !== 'mirror' && fix !== 'timing' ? tx(' 새 것이 끝날 때까지 손님은 지금 춤을 씁니다.', ' Visitors keep this dance until the new one is done.') : ''}
          </span>
          {fix === 'songLink' ? <input value={link} onChange={(event) => setLink(event.target.value)} placeholder={tx('노래방 영상 링크', 'Karaoke video link')} aria-label={tx('노래방 영상 링크', 'Karaoke video link')} className="gk-focusable min-h-9 min-w-40 flex-1 rounded-skin-sm border border-line bg-canvas px-2 text-fg" data-testid="problem-link" /> : null}
          <Button type="submit" size="sm" variant="primary" disabled={locked || (fix === 'songLink' && !videoId)} data-testid="problem-go">
            {tx(...FIXES[fix].go)}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
