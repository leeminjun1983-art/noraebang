'use client';

import { useState, type ReactNode } from 'react';
import { PUBLISH_SCORE, learnedOutdated } from '@gk/dance-coach';
import { parseYouTubeVideoId } from '@gk/shared-types';
import { Button, cn } from '@gk/ui';
import { motionNext, motionSteps, startGuessed, turnedDown, type MotionItem, type MotionNext } from '@gk/dance-board';
import { useTx } from '@/lib/tx';

const STEPS: ReadonlyArray<[string, string]> = [
  ['동작 스캔', 'Scan'],
  ['시간 맞추기', 'Timing'],
  ['동작 확인', 'Check the moves'],
  ['완료', 'Done'],
];
const EDGE: Record<MotionNext, string> = { scan: 'border-primary', rescan: 'border-danger', song: 'border-primary', timing: 'border-primary', finish: 'border-primary', renew: 'border-warning', spare: 'border-line',
  none: 'border-success' };

/**
 * D-152 — above the video: what is finished, and the one thing to do now as a large button. A scan
 * that has ended says so here, with the next step and "scan again" side by side.
 */
export function MotionNextStep({ item, into, failed, found, doubts, locked, ready, several, quiet, onScan, onPick, onSong, onTiming, onFinish, onUnpublish }: {
  item: MotionItem;
  /** The video its moves were merged into. */
  into: string;
  /** Why nothing came out of its scan. */
  failed: string;
  /** How many things the program found wrong in the four panels. */
  found: number;
  /** Yellow stretches in the bar. */
  doubts: number;
  locked: boolean;
  /** The moves are loaded, so that they can be looked at. */
  ready: boolean;
  /** D-160: several people are in the video. */
  several: boolean;
  /** D-188: "작업 시작" is on the screen: that is the one to press, this reads one video only. */
  quiet: boolean;
  onScan: () => void;
  /** Scans the one person the operator presses. */
  onPick: () => void;
  /** Its noraebang video, for one scanned without it. */
  onSong: (songVideoId: string) => void;
  onTiming: () => void;
  onFinish: () => void;
  onUnpublish: () => void;
}) {
  const tx = useTx();
  const [songLink, setSongLink] = useState('');
  const songId = parseYouTubeVideoId(songLink.trim());
  const next = motionNext(item);
  const steps = motionSteps(item);
  const guessed = next === 'finish' && startGuessed(item);
  const score = item.score ?? '-';
  const scanned = tx(`✓ 스캔 완료 (품질 ${score}점)`, `✓ Scan done (quality ${score})`);
  const [title, hint]: [string, ReactNode] =
    item.state === 'merged'
      ? [tx('✓ 모두 완료', '✓ All done'), tx(`"${into}"와 동작이 같아 그 동작을 더 정확하게 하는 데 쓰였습니다.`, `The same moves: it made the moves of "${into}" surer.`)]
      : next === 'scan'
        ? [tx('아직 스캔하지 않았습니다', 'Not scanned yet'), tx('누르면 화면 공유 창이 뜹니다. "이 탭"을 골라 주세요.', 'A sharing window opens: pick "this tab".')]
        : next === 'song'
          ? [scanned, tx('어느 노래의 춤인지 아직 모릅니다. 노래방 영상 링크를 넣어 주세요.', 'Its song is not known yet: enter the link of its noraebang video.')]
        : next === 'timing'
          ? [scanned, tx('다음은 노래와 춤의 시작 시간을 맞출 차례입니다. 스캔이 이상하면 다시 스캔하세요.', 'Next, the dance is timed to the song. Scan again if the moves look wrong.')]
          : next === 'finish'
            ? guessed
              ? [tx('노래와 춤의 박자가 맞으면 "완료하기"', 'Song and dance in time? "Finish"'), tx(`"네 화면 같이 재생"을 눌러 들어 보세요. 안 맞으면 2번 칸의 "시간 어긋남", 다른 안무면 "다른 영상"을 누르세요.${found > 0 ? ` ▲ 표시 ${found}군데도 봐 주세요.` : ''}`, `Press "Play all four" and listen. If not, press "Out of time" in panel 2, or "Another dance" for the wrong one.${found > 0 ? ` Look at the ${found} marked ▲ too.` : ''}`)]
              : found > 0
              ? [tx(`자동 검사: 고칠 곳 ${found}군데`, `Checked: ${found} to put right`), tx('▲ 표시가 프로그램이 찾은 문제입니다. 더 보이는 문제가 있으면 그 칸의 버튼을 누르세요.', '▲ marks what the program found. Press the button of anything else you see.')]
              : doubts > 0
                ? [tx(`자동 검사: 볼 곳 ${doubts}군데`, `Checked: ${doubts} to look at`), tx('노란 칸을 눌러 그곳을 재생해 보고, 괜찮으면 "완료하기", 이상하면 그 칸의 버튼을 누르세요.', 'Press the yellow part to play it: "Finish" if it is right, or the button of what is wrong.')]
              : [scanned, tx('프로그램이 찾은 이상은 없습니다. 재생해 보고 괜찮으면 "완료하기", 이상하면 그 칸의 버튼을 누르세요.', 'Nothing was found. Play it: press "Finish" if it is right, or the button of what is wrong.')]
            : next === 'renew'
              ? [tx('완료됐지만 다시 스캔해 주세요', 'Done, but please scan again'), tx('고개, 빠른 동작, 허리에 올린 손을 고치기 전에 스캔했습니다. 다시 스캔하는 동안에도 손님은 지금 동작을 씁니다.', 'Scanned before the head, quick moves and hands on the hips were put right. Visitors keep these moves meanwhile.')]
              : next === 'spare'
                ? item.find.solo === false
                  ? [tx('쓰지 않는 영상입니다', 'A video that is not used'), tx('"댄스모션으로 보냄"이 꺼져 있어 손님에게 보이지 않고, 이 곡은 다른 안무 영상으로 이어서 합니다. 이 춤을 쓰려면 안무영상검수에서 "댄스모션으로 보내기"를 누르세요.', 'It is not sent to the motion review, so visitors do not get it, and the song goes on with another dance video. To use this one, send it on in the dance video review.')]
                  : [tx('쓰지 않는 예비 영상입니다', 'A spare video, not used'), tx('1절만 있거나 짧은 영상, 또는 검사를 통과하지 못한 영상이라 손님에게 보이지 않습니다. 할 일은 없습니다.', 'It has one verse only, is short, or did not pass the check: visitors do not get it. Nothing to do.')]
              : next === 'none'
                ? [tx('✓ 모두 완료', '✓ All done'), tx('손님이 이 동작으로 춤추고 점수를 받고 있습니다.', 'Visitors dance and are scored with these moves.')]
                : turnedDown(item)
                  ? [tx('반려한 춤입니다', 'You turned this down'), item.link?.review === 'poor' ? tx('다시 스캔했지만 더 나아지지 않았습니다. 다른 안무 영상을 써 주세요.', 'Scanned again, but no better. Use another dance video.') : tx('다시 스캔하면 "완성된 댄스곡"의 "검수할 것"으로 다시 갑니다.', 'Once scanned again it goes back under "To review" in "Finished dance songs".')]
                : item.state === 'failed'
                  ? [tx('쓸 수 있는 동작이 나오지 않았습니다', 'The scan gave nothing usable'), failed]
                  : [tx(`스캔은 끝났지만 품질이 부족합니다 (${score}점)`, `Scanned, but not well enough (${score})`), tx(`${PUBLISH_SCORE}점부터 쓸 수 있습니다. 이 점수는 저장된 마지막 스캔 결과입니다. 한 번 더 읽어 보려면 "다시 스캔"을 누르세요.`, `${PUBLISH_SCORE} is needed. This is the last stored scan. "Scan again" reads it once more.`)];
  // Not in the way of using them: these moves were good enough before D-151 too.
  const earlier = (next === 'song' || next === 'timing' || next === 'finish') && learnedOutdated(item.learned?.quality);

  // Heard and looked at in one go (D-167).
  const at = (index: number) => steps.now === index || (guessed && index === 2);
  const mustScan = next === 'scan' || next === 'rescan' || next === 'renew';
  return (
    <section className={cn('flex flex-col gap-2 rounded-skin-md border-2 bg-surface p-3', EDGE[next])} aria-label={tx('지금 할 일', 'What to do now')} data-testid="motion-next" data-next={next} data-state={item.state}>
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-testid="motion-steps">
        {STEPS.map((step, index) => (
          <li key={step[1]} aria-current={at(index) ? 'step' : undefined} data-done={steps.done[index]} className={cn(steps.done[index] ? 'text-success' : at(index) ? 'font-bold text-fg' : 'text-muted')}>
            {steps.done[index] ? '✓' : at(index) ? '▶' : index + 1} {tx(...step)}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-60 flex-1">
          <p className="text-lg font-bold" data-testid="motion-next-title">{title}</p>
          {/* On a low window all four panels are to fit below. */}
          <p className={cn('text-sm text-muted', next === 'finish' && !guessed && '[@media(max-height:820px)]:hidden')}>{hint}</p>
          {several && mustScan ? <p className="text-sm text-warning" data-testid="motion-several">{tx('여러 명이 나오는 영상입니다. "사람 골라 스캔"을 누르면 따라갈 사람을 직접 고를 수 있습니다.', 'Several people are in this video. With "Pick a person and scan" you choose whom to follow.')}</p> : null}
          {earlier ? <p className="text-sm text-warning" data-testid="motion-earlier">{tx('고개, 빠른 동작, 허리에 올린 손을 고치기 전에 스캔한 동작입니다. 다시 스캔하면 더 정확해집니다.', 'Scanned before the head, quick moves and hands on the hips were put right: scanning again makes it closer.')}</p> : null}
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {next === 'song' ? (
            <form className="flex w-full flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); if (songId && songId !== item.find.danceVideoId) onSong(songId); }}>
              <input value={songLink} onChange={(event) => setSongLink(event.target.value)} placeholder={tx('노래방 영상 링크', 'Noraebang video link')} aria-label={tx('노래방 영상 링크', 'Noraebang video link')} className="gk-focusable min-h-11 min-w-0 flex-1 rounded-skin-sm border border-line bg-canvas px-2 text-fg" data-testid="motion-song-link" />
              <Button type="submit" size="lg" variant="primary" disabled={locked || !songId || songId === item.find.danceVideoId} data-testid="motion-song-save">
                {tx('노래 연결', 'Link the song')}
              </Button>
            </form>
          ) : null}
          {next === 'timing' ? (
            <Button className="flex-1 whitespace-nowrap" size="lg" variant="primary" disabled={locked} onClick={onTiming} data-testid="motion-to-timing">
              {tx('다음: 시간 맞추기', 'Next: timing')}
            </Button>
          ) : null}
          {next === 'finish' ? (
            <Button className="flex-1 whitespace-nowrap" size="lg" variant={found > 0 && !guessed ? 'secondary' : 'primary'} disabled={locked || !ready} onClick={onFinish} data-testid="motion-ok">
              {found > 0 && !guessed ? tx('그래도 완료하기', 'Finish all the same') : tx('완료하기', 'Finish')}
            </Button>
          ) : null}
          {item.state === 'merged' ? null : (
            <Button className="flex-1 whitespace-nowrap" size="lg" variant={mustScan && several && !quiet ? 'primary' : 'secondary'} disabled={locked} onClick={onPick} data-testid="motion-pick">
              {tx('사람 골라 스캔', 'Pick a person and scan')}
            </Button>
          )}
          {item.state === 'merged' ? null : (
            <Button className="flex-1 whitespace-nowrap" size="lg" variant={mustScan && next !== 'rescan' && !several && !quiet ? 'primary' : 'secondary'} disabled={locked} onClick={onScan} data-testid="motion-scan">
              {next === 'scan' ? tx('스캔 시작', 'Start the scan') : tx('다시 스캔', 'Scan again')}
            </Button>
          )}
          {item.state === 'shown' ? (
            <Button className="flex-1 whitespace-nowrap" size="lg" variant="secondary" disabled={locked} onClick={onUnpublish} data-testid="motion-unpublish">
              {tx('손님에게서 내리기', 'Take from visitors')}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
