'use client';

import { useState } from 'react';
import { isAppError } from '@gk/shared-types';
import { Button, Notice } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { KIDS_DANCE_DRAFT, type WorkBoard, type WorkIntake } from '@/lib/learn/work';
import { useTx } from '@/lib/tx';

/** D-144 — links or names of songs to work on: links come first, names after them in their order. */
export function WorkPaste({ onAdded, disabled = false, elsewhere = false }: { onAdded?: (work: WorkBoard) => void; disabled?: boolean; elsewhere?: boolean }) {
  const tx = useTx();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const add = async () => {
    setBusy(true);
    setSaid(null);
    try {
      const { intake, work } = await adminApi<{ intake: WorkIntake; work: WorkBoard }>('/dance/work', { method: 'POST', body: { text } });
      const parts: string[] = [];
      if (intake.songs) parts.push(tx(`${intake.songs}곡을 작업 목록에 넣었습니다`, `${intake.songs} songs added`));
      if (intake.again) parts.push(tx(`이미 있던 ${intake.again}곡을 앞으로 올렸거나 그대로 두었습니다`, `${intake.again} were on the list already`));
      if (intake.unknown) parts.push(tx(`${intake.unknown}개는 어떤 노래인지 몰라 "보류"를 봐 주세요`, `${intake.unknown} whose song is not known: see "On hold"`));
      if (intake.unusable) parts.push(tx(`${intake.unusable}개는 쓸 수 없는 영상입니다(쇼츠·1절·강좌·재생 불가)`, `${intake.unusable} cannot be used (shorts, one verse, lessons, not playable)`));
      if (intake.channels.length) parts.push(tx(`채널 "${intake.channels.join(', ')}"의 다른 춤 영상은 맨 뒤 순서로 쌓아 둡니다`, `Other dances of "${intake.channels.join(', ')}" wait at the end`));
      if (intake.finished?.length) parts.push(tx(`이미 완성된 노래가 있습니다: ${intake.finished.join(', ')}. "완성된 댄스곡"에서 합칠 수 있습니다`, `Finished already: ${intake.finished.join(', ')}. Put them together in "Finished dance songs"`));
      setSaid({ tone: intake.songs + intake.again > 0 ? 'success' : 'warning', text: `${parts.join('. ')}.` });
      setText('');
      onAdded?.(work);
    } catch (error) {
      setSaid({
        tone: 'danger',
        text:
          isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED'
            ? tx('오늘 유튜브 사용량을 다 썼습니다. 오후 5시(여름에는 4시)가 지나 다시 넣어 주세요.', "Today's YouTube budget is used up. Try again after midnight Pacific time.")
            : tx(`넣지 못했습니다. 잠시 뒤 다시 해 주세요. (${error instanceof Error ? error.message : String(error)})`, `It did not work. Try again in a while. (${error instanceof Error ? error.message : String(error)})`),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-3" data-testid="work-paste">
      <label htmlFor="work-text" className="font-bold">
        {tx('먼저 작업할 노래 넣기', 'Songs to work on first')}
      </label>
      <div className="flex flex-wrap items-start gap-2">
        <textarea
          id="work-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={Math.min(10, Math.max(2, text.split('\n').length))}
          placeholder={tx('유튜브 링크(1인 안무 또는 노래방 영상)나 "가수 - 곡명"을 한 줄에 하나씩', 'YouTube links (a solo dance or a karaoke video) or "singer - song", one a line')}
          className="gk-focusable min-w-60 flex-1 rounded-skin-sm border border-line bg-canvas px-3 py-2 text-fg"
          data-testid="work-text"
        />
        <Button variant="primary" disabled={disabled || busy || !text.trim()} onClick={() => void add()} data-testid="work-add">
          {busy ? tx('넣는 중…', 'Adding…') : tx('작업 목록에 넣기', 'Add to the list')}
        </Button>
        <Button variant="secondary" disabled={disabled || busy || text.trim() !== ''} onClick={() => setText(KIDS_DANCE_DRAFT)} data-testid="work-draft">
          {tx('인기곡 40곡 초안 불러오기', 'Load a draft of 40 songs')}
        </Button>
      </div>
      <p className="text-sm text-muted">{tx('링크를 넣은 곡이 1순위, 곡명은 그다음입니다. 초안은 불러온 뒤 지우거나 고쳐서 넣으세요.', 'Songs with a link come first, names after them. Change the draft before adding it.')}</p>
      {said ? (
        <Notice tone={said.tone} testId="work-said">
          {said.text}{' '}
          {elsewhere && said.tone === 'success' ? (
            <a href="#/dance-videos" className="gk-focusable font-semibold underline" data-testid="work-go">
              {tx('안무영상검수에서 작업 시작하기', 'Start in "Dance video review"')}
            </a>
          ) : null}
        </Notice>
      ) : null}
    </section>
  );
}
