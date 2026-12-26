'use client';

import { useState, type ReactNode } from 'react';
import { normalizeRoomCode } from '@gk/rooms';
import { Button, Dialog, Icon, Notice, TextField } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { handOverJoinCode } from '@/lib/join-code';
import { useMounted } from '@/lib/use-mounted';

export type ConnectKind = 'tv' | 'car';

/** One way to connect: a heading and its numbered steps. */
function Way({ title, steps, children, testId }: { title: string; steps: ReactNode[]; children?: ReactNode; testId: string }) {
  return (
    <section className="flex flex-col gap-3 rounded-skin-lg border border-line bg-surface-alt/60 p-4" data-testid={testId}>
      <h3 className="font-display text-lg font-bold leading-snug">{title}</h3>
      <ol className="flex flex-col gap-2.5">
        {steps.map((step, index) => (
          <li key={index} className="flex items-start gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-skin-pill bg-primary text-sm font-bold text-on-primary" aria-hidden="true">
              {index + 1}
            </span>
            <div className="min-w-0 flex-1 pt-0.5">{step}</div>
          </li>
        ))}
      </ol>
      {children}
    </section>
  );
}

/** An address to type on another device: always left to right, whatever the language. */
function Address({ path = '' }: { path?: string }) {
  const mounted = useMounted();
  return (
    <p dir="ltr" className="mt-1.5 rounded-skin-md border border-line bg-surface px-3 py-2 font-display text-lg font-bold text-primary-text [overflow-wrap:anywhere] rtl:text-right" data-testid="connect-address">
      {mounted ? `${window.location.host}${path}` : ''}
    </p>
  );
}

/** The code on the big screen, typed here: the remote page takes it from there. */
function CodeForm() {
  const t = useT();
  const locale = useLocale();
  const [code, setCode] = useState('');
  const [wrong, setWrong] = useState(false);
  return (
    <form
      className="flex items-start gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const digits = normalizeRoomCode(code);
        if (!digits) {
          setWrong(true);
          return;
        }
        handOverJoinCode(digits);
        window.location.assign(`/${locale}/remote/`);
      }}
    >
      <div className="min-w-0 flex-1">
        <TextField
          aria-label={t('room.code')}
          error={wrong ? t('room.error.codeFormat') : null}
          value={code}
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="go"
          maxLength={24}
          placeholder="1234 5678"
          className="font-display text-xl font-bold tabular-nums"
          data-testid="connect-code"
          onChange={(event) => {
            setCode(event.target.value);
            setWrong(false);
          }}
        />
      </div>
      <Button type="submit" variant="primary" data-testid="connect-join">
        {t('connect.tv.join')}
      </Button>
    </form>
  );
}

function TvWays() {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      <Way
        testId="connect-tv-remote"
        title={t('connect.tv.remote.title')}
        steps={[
          t('connect.tv.remote.step1'),
          <>
            {t('connect.tv.remote.step2')}
            <Address path="/tv" />
          </>,
          t('connect.tv.remote.step3'),
        ]}
      >
        <CodeForm />
        <p className="text-sm text-muted">{t('connect.tv.browserNote')}</p>
      </Way>
      <Way testId="connect-tv-mirror" title={t('connect.tv.mirror.title')} steps={[t('connect.tv.mirror.step1'), t('connect.tv.mirror.step2'), t('connect.tv.mirror.step3')]} />
    </div>
  );
}

function CarWays() {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-4">
      <Way testId="connect-car-sound" title={t('connect.car.heading')} steps={[t('connect.car.step1'), t('connect.car.step2'), t('connect.car.step3')]}>
        <a
          href={`/${locale}/car/`}
          className="gk-focusable inline-flex min-h-12 items-center justify-center gap-2 rounded-skin-pill bg-primary px-6 text-center font-semibold text-on-primary"
          data-testid="connect-car-start"
        >
          <Icon name="car" className="shrink-0" />
          {t('connect.car.start')}
        </a>
      </Way>
      <Notice tone="warning" testId="connect-car-warning">
        {t('connect.car.warning')}
      </Notice>
      <div className="text-sm text-muted">
        <p>{t('connect.car.screen')}</p>
        <Address />
      </div>
    </div>
  );
}

/** How to sing on a TV or in a car, told on the phone that stays in the hand. */
export function ConnectDialog({ kind, open, onClose }: { kind: ConnectKind; open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog open={open} onClose={onClose} title={kind === 'tv' ? t('connect.tv.title') : t('connect.car.title')} closeLabel={t('common.close')} variant="sheet" testId={`connect-${kind}`}>
      {/* Korean breaks between words only; Japanese, Chinese and Thai keep their own rules. */}
      <div className="[&:lang(ko)]:[word-break:keep-all]">{kind === 'tv' ? <TvWays /> : <CarWays />}</div>
    </Dialog>
  );
}
