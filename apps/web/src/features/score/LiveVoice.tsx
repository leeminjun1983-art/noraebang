'use client';

import './score.css';
import { useEffect, useRef } from 'react';
import { LIVE_SEC, NOTE, type PathNote } from '@gk/microphone';
import { Panel, cn } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useRoom } from '@/state/room';
import { useSinging } from '@/state/singing';

const SIZE = { width: 320, height: 150 } as const;
/** A note held this long and still going is pointed out. */
const HELD_SEC = NOTE.longSec * 2;
const FRAME_MS = 50;

const isHeld = (notes: readonly PathNote[]): boolean => notes.some(([ago, seconds]) => seconds >= HELD_SEC && ago - seconds < 1.2);

function Voice({ memberId, name }: { memberId: string; name: string }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const held = useSinging((state) => isHeld(state.live[memberId]?.notes ?? []));

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    // Heights move slowly with the singer, so that the path does not jump with every new note.
    let low = 50;
    let high = 70;
    const draw = () => {
      const voice = useSinging.getState().live[memberId];
      context.clearRect(0, 0, SIZE.width, SIZE.height);
      if (!voice) return;
      const late = (performance.now() - voice.at) / 1000;
      for (const [, , note] of voice.notes) {
        low = Math.min(low + 0.002, note - 2);
        high = Math.max(high - 0.002, note + 2, low + 12);
      }
      context.lineCap = 'round';
      context.lineWidth = 8;
      for (const [ago, seconds, note] of voice.notes) {
        const from = ago + late;
        const x = (sec: number) => SIZE.width - 12 - (sec / LIVE_SEC) * (SIZE.width - 24);
        const up = (note - low) / (high - low);
        const y = SIZE.height - 14 - up * (SIZE.height - 28);
        context.strokeStyle = `hsla(${215 + up * 130},95%,68%,${Math.max(0, 1 - from / (LIVE_SEC + 1))})`;
        context.beginPath();
        context.moveTo(x(from), y);
        context.lineTo(x(from - seconds), y);
        context.stroke();
      }
    };
    const timer = setInterval(draw, FRAME_MS);
    return () => clearInterval(timer);
  }, [memberId]);

  return (
    <div className="relative" data-testid="live-voice">
      <p className="flex items-center gap-2 px-3 pt-2 text-sm font-semibold">
        <span className="min-w-0 flex-1 truncate">{t('score.live', { name })}</span>
        <span className={cn('shrink-0 rounded-skin-pill bg-accent px-2 text-on-accent', !held && 'invisible')}>{t('score.part.steady')}</span>
      </p>
      <canvas ref={canvas} width={SIZE.width} height={SIZE.height} className="gk-score-live" aria-hidden />
    </div>
  );
}

/** Beside the video while a phone listens: the singer's own notes as they are sung. There is no melody to compare with, so none is drawn. */
export function LiveVoice({ className }: { className?: string }) {
  const live = useSinging((state) => state.live);
  const members = useRoom((state) => state.snapshot?.members);
  // Two fit beside the next songs.
  const singers = Object.keys(live).slice(0, 2);
  if (singers.length === 0) return null;
  return (
    <Panel {...(className ? { className } : {})} testId="live-voices">
      {singers.map((id) => (
        <Voice key={id} memberId={id} name={members?.find((member) => member.id === id)?.name ?? ''} />
      ))}
    </Panel>
  );
}
