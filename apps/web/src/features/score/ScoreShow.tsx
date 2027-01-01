'use client';

import './score.css';
import { useEffect, useRef } from 'react';
import type { SingingScore } from '@gk/microphone';
import type { MessageKey } from '@gk/i18n';
import { Button } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { showTimes, tierOf } from '@/lib/score-show';
import { endShow, useSinging, type ScoreShowState } from '@/state/singing';
import { HEIGHT, WIDTH, createShowPainter, type ShowPicture } from './draw';
import { playShowSound } from './sound';
import { scoreParts, useScoreRecords } from './words';

const WORDS: readonly MessageKey[] = ['score.none', 'score.word.1', 'score.word.2', 'score.word.3', 'score.word.4'];
/** Slower than this for a while: the television gets fewer sparks. */
const SLOW_MS = 42;

function Show({ show }: { show: ScoreShowState }) {
  const t = useT();
  const locale = useLocale();
  const records = useScoreRecords();
  const canvas = useRef<HTMLCanvasElement>(null);
  const top = show.singers[0]!;
  const score: SingingScore | null = top.song.score;
  const tier = tierOf(score?.total ?? null);
  const others = show.singers.slice(1).filter((one) => one.song.score !== null);
  const words = {
    sung: t('score.sung'),
    drum: t('score.drum'),
    word: t(WORDS[tier]!),
    singer: t('score.singer', { name: top.name }),
    none: t('score.none'),
    noneHint: t('score.none.hint'),
    best: t('score.best'),
    parts: score ? scoreParts(score).map(({ key, value }) => ({ label: t(key), value })) : [],
    records: score ? records(score) : [],
    others: others.map((one) => t('score.others', { name: one.name, score: one.song.score!.total })).join('   '),
  };
  const latest = useRef(words);
  latest.current = words;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const times = showTimes(score !== null, matchMedia('(prefers-reduced-motion: reduce)').matches);
    const picture: ShowPicture = { song: top.song, words: latest.current, hit: times.hit, sheet: times.sheet, font: getComputedStyle(element).fontFamily, rtl: document.documentElement.dir === 'rtl', rich: 1 };
    const paint = createShowPainter(context, picture);
    let request = 0;
    let before = 0;
    let slow = 0;
    const frame = (now: number) => {
      if (before) slow = now - before > SLOW_MS ? slow + 1 : Math.max(0, slow - 1);
      before = now;
      if (slow > 12 && picture.rich > 0.3) {
        picture.rich /= 2;
        slow = 0;
      }
      paint(Math.max(0, (now - show.startedAt) / 1000));
      request = requestAnimationFrame(frame);
    };
    request = requestAnimationFrame(frame);
    let silence = () => {};
    try {
      silence = playShowSound(top.song.path, tier, times);
    } catch {
      // No sound is no reason to lose the picture.
    }
    return () => {
      cancelAnimationFrame(request);
      silence();
    };
    // One show is one run: words of another language do not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  return (
    <div className="gk-score" role="dialog" aria-modal="true" aria-label={t('score.title')} lang={locale} data-testid="score-show" data-total={score?.total ?? ''}>
      <canvas ref={canvas} width={WIDTH} height={HEIGHT} className="gk-score-canvas font-display" aria-hidden />
      <p className="sr-only" role="status">
        {score ? `${words.singer}: ${t('score.points', { score: score.total })}. ${words.word}` : `${words.none}. ${words.noneHint}`}
      </p>
      <Button size="lg" icon="next" autoFocus data-testid="score-next" className="gk-score-next" onClick={endShow}>
        {t('score.next')}
      </Button>
    </div>
  );
}

/**
 * The score between two songs, in place of the page (score.css hides what is below while it is
 * shown): the video has ended and is not on screen then, so nothing is ever drawn over a player.
 */
export function ScoreShow() {
  const show = useSinging((state) => state.show);
  useEffect(() => {
    if (!show) return;
    document.documentElement.setAttribute('data-score', 'on');
    return () => document.documentElement.removeAttribute('data-score');
  }, [show]);
  return show ? <Show key={show.startedAt} show={show} /> : null;
}
