'use client';

import './score.css';
import { Button, Icon, Notice } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { useMic } from '@/state/microphone';
import { hasScreen, useRoom } from '@/state/room';
import { endCheer, startScoreOnly, stopScoreOnly, useSinging } from '@/state/singing';
import { scoreParts, useScoreRecords } from './words';

/** D-254 — the score on the phone: listening for it alone, and how the last song went. */
export function ScoreCard() {
  const t = useT();
  const records = useScoreRecords();
  const microphoneOn = useFeature('microphone');
  const scoreOn = useFeature('singingScore');
  const inRoom = useRoom((store) => store.phase === 'active');
  const ready = useRoom((store) => hasScreen(store.snapshot) && store.connection === 'online');
  const unsupported = useMic((store) => store.sender.error === 'unsupported');
  const sending = useMic((store) => store.stream !== null || store.sender.status === 'requesting');
  const { ear, scoreOnly, last } = useSinging();
  if (!microphoneOn || !scoreOn || !inRoom || unsupported) return null;
  const score = last?.score ?? null;

  return (
    <section className="mb-2 flex flex-col gap-3 rounded-skin-lg border border-line bg-surface p-3 max-md:mx-3" aria-labelledby="gk-score-title" data-testid="score-card" data-ear={ear}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="star" className="shrink-0 text-primary-text" />
        <h2 id="gk-score-title" className="font-display text-base font-bold">
          {t('score.title')}
        </h2>
        {ear === 'on' ? (
          <span className="ms-auto text-sm text-success" role="status">
            {t('score.listening')}
          </span>
        ) : null}
      </div>
      {/* With the microphone on, the voice does go to the screen: this is said only where it is true. */}
      {sending ? null : <p className="text-sm text-muted">{t('score.intro')}</p>}
      {ear === 'denied' || ear === 'failed' ? (
        <Notice tone="warning" testId="score-failed">
          {t(ear === 'denied' ? 'mic.permissionDenied' : 'mic.error.device')}
        </Notice>
      ) : null}
      {sending ? null : (
        <div className="flex flex-col items-start gap-2">
          {scoreOnly ? (
            <Button icon="micOff" data-testid="score-only-stop" onClick={stopScoreOnly}>
              {t('score.stop')}
            </Button>
          ) : (
            <Button icon="mic" disabled={!ready} data-testid="score-only" onClick={() => void startScoreOnly()}>
              {t('score.only')}
            </Button>
          )}
          <p className="text-sm text-muted">{t('score.only.hint')}</p>
        </div>
      )}
      {last ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3" data-testid="score-last" data-total={score?.total ?? ''}>
          {score ? (
            <>
              <p className="font-display text-lg font-bold">{t('score.last', { score: score.total })}</p>
              <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 text-sm">
                {scoreParts(score).map(({ key, value }) => (
                  <div key={key} className="contents">
                    <dt>{t(key)}</dt>
                    <dd className="h-2 overflow-hidden rounded-skin-pill bg-surface-alt" aria-hidden>
                      <span className="block h-full rounded-skin-pill bg-primary" style={{ width: `${value}%` }} />
                    </dd>
                    <dd className="text-end tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
                {records(score).map(({ label, value }) => (
                  <li key={label}>
                    {label} <b className="text-fg">{value}</b>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted">{`${t('score.none')}. ${t('score.none.hint')}`}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Every phone of the room lights up with the score on the screen. A press puts it away. */
export function ScoreCheer() {
  const t = useT();
  const cheer = useSinging((state) => state.cheer);
  if (!cheer || cheer.total === null) return null;
  return (
    <button type="button" className="gk-score-cheer font-display" data-testid="score-cheer" data-mine={cheer.mine} onClick={endCheer}>
      <span className="text-2xl">{t('score.singer', { name: cheer.name })}</span>
      <span className="gk-score-cheer-number">{cheer.total}</span>
      <span className="text-3xl">{cheer.mine ? t('score.mine') : t('score.cheer')}</span>
    </button>
  );
}
