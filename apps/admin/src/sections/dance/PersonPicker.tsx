'use client';

import type { AskReason, FollowAnswer } from '@gk/dance-coach';
import { Button, cn } from '@gk/ui';
import type { FollowQuestion } from '@/lib/learn/session';
import { useTx } from '@/lib/tx';
import { clock } from './QualityPanel';

const WHY: Record<AskReason, [string, string]> = {
  start: ['스캔할 사람을 눌러 주세요', 'Press the person to scan'],
  cut: ['장면이 바뀌었습니다. 같은 사람을 다시 눌러 주세요', 'The scene changed. Press the same person again'],
  lost: ['따라가던 사람을 놓쳤습니다. 같은 사람을 다시 눌러 주세요', 'The person was lost from sight. Press the same person again'],
  crossed: ['두 사람이 겹쳤다가 떨어졌습니다. 같은 사람을 다시 눌러 주세요', 'Two people covered each other. Press the same person again'],
};

/**
 * D-160 — the picture the video stopped at, with every person in it to press. A copy on this
 * screen only, gone with the answer; the player itself is never covered.
 */
export function PersonPicker({ question, onAnswer }: { question: FollowQuestion; onAnswer: (answer: FollowAnswer) => void }) {
  const tx = useTx();
  // Small ones (further back) last, so that they can be pressed in front of the large.
  const people = [...question.people].sort((a, b) => a.left - b.left).map((person, i) => ({ ...person, number: i + 1 }));
  const drawn = [...people].sort((a, b) => b.width * b.height - a.width * a.height);
  const again = question.reason !== 'start';
  const nameOf = (person: (typeof people)[number]) => (again && person.suggested ? tx(`${person.number}번 (따라가던 사람 같음)`, `${person.number} (seems the same)`) : tx(`${person.number}번`, `Number ${person.number}`));
  return (
    <section className="flex flex-col gap-2" aria-label={tx('따라갈 사람 고르기', 'Pick a person')} data-testid="person-picker" data-reason={question.reason} data-people={people.length} data-sec={question.sec}>
      <p className="text-lg font-bold" role="status">
        {tx(...WHY[question.reason])} <span className="text-sm font-normal text-muted">{clock(question.sec)}</span>
      </p>
      <div className="relative mx-auto w-full overflow-hidden rounded-skin-sm bg-black" style={{ aspectRatio: question.aspect, maxWidth: `calc((100vh - 15rem) * ${question.aspect})` }}>
        <img src={question.picture} alt="" className="absolute inset-0 h-full w-full" />
        {drawn.map((person) => (
          <button
            key={person.index}
            type="button"
            onClick={() => onAnswer({ person: person.index })}
            aria-label={nameOf(person)}
            className={cn('gk-focusable absolute min-h-11 min-w-11 rounded-skin-sm border-2 hover:border-4', again && person.suggested ? 'border-warning' : 'border-primary')}
            style={{ left: `${person.left * 100}%`, top: `${person.top * 100}%`, width: `${person.width * 100}%`, height: `${person.height * 100}%` }}
            data-testid="person-box"
            data-person={person.index}
          >
            <span className="absolute start-0 top-0 rounded-skin-sm bg-primary px-2 text-lg font-bold text-on-primary">{person.number}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {people.map((person) => (
          <Button key={person.index} variant={again && person.suggested ? 'primary' : 'secondary'} onClick={() => onAnswer({ person: person.index })} data-testid="person-number">
            {nameOf(person)}
          </Button>
        ))}
        <span className="flex-1" />
        <Button variant="ghost" onClick={() => onAnswer('absent')} data-testid="person-absent">
          {tx('이 장면에 없음', 'Not in this scene')}
        </Button>
        {again ? (
          <Button variant="ghost" onClick={() => onAnswer('auto')} data-testid="person-auto">
            {tx('그만 묻고 자동으로', 'Stop asking, go on')}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
