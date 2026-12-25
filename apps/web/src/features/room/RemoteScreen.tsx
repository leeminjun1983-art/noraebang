'use client';

import { useEffect, useState } from 'react';
import { ROOM_ERRORS, normalizeRoomCode, parseInviteFragment, type ByeReason, type InviteLink } from '@gk/rooms';
import { Button, Notice, Spinner, TextField } from '@gk/ui';
import { NICKNAME_MAX, cleanNickname } from '@gk/user-prefs';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { StageScreen } from '@/features/stage/StageScreen';
import { AppHeader } from '@/shell/AppHeader';
import { useConfig, useFeature } from '@/state/config';
import { usePrefs } from '@/state/prefs';
import { useRoom } from '@/state/room';
import { takeJoinCode } from '@/lib/join-code';
import { roomClosedKey, roomErrorKey } from '@/lib/room-messages';

/** After these the invitation that brought the phone here is not offered again. */
const USED_UP_AFTER: readonly ByeReason[] = ['ended', 'kicked', 'left', 'unauthorized'];

/** Read the invitation from the address, then take it out of the address bar and the history. */
function takeInviteFromAddress(): InviteLink | null {
  const { hash, pathname, search } = window.location;
  if (!hash) return null;
  const link = parseInviteFragment(hash);
  window.history.replaceState(window.history.state, '', `${pathname}${search}`);
  return link;
}

/** Why the room ended for this phone, with the way on where there is one. */
function ClosedNotice() {
  const t = useT();
  const reason = useRoom((state) => state.closedReason);
  if (!reason) return null;
  return (
    <Notice
      tone={reason === 'ended' || reason === 'left' || reason === 'unauthorized' ? 'info' : 'warning'}
      testId="room-closed"
      action={
        reason === 'replaced' ? (
          <Button data-testid="room-reconnect" onClick={() => useRoom.getState().resume()}>
            {t('room.reconnectHere')}
          </Button>
        ) : reason === 'invalid' ? (
          <Button onClick={() => window.location.reload()}>{t('room.reload')}</Button>
        ) : undefined
      }
    >
      <span data-reason={reason}>{t(roomClosedKey(reason))}</span>
    </Notice>
  );
}

/** The form a phone sees before it is in a room: the code (unless a QR code brought it here) and a name. */
function JoinForm({ link, typedCode }: { link: InviteLink | null; typedCode: string }) {
  const t = useT();
  const starting = useRoom((state) => state.phase === 'starting');
  const failure = useRoom((state) => state.failure);
  const saved = usePrefs((state) => state.prefs.nickname);
  const hydrated = usePrefs((state) => state.hydrated);
  const [name, setName] = useState('');
  const [code, setCode] = useState(typedCode);
  const [codeError, setCodeError] = useState(false);

  // The name from the settings, once they are read (the field starts empty like the server's page).
  useEffect(() => {
    if (hydrated) setName((current) => current || saved);
  }, [hydrated, saved]);

  const submit = () => {
    const cleaned = cleanNickname(name);
    if (!link && !normalizeRoomCode(code)) {
      setCodeError(true);
      return;
    }
    // Remembered for next time; the room shows it next to the songs this phone reserves.
    if (cleaned && cleaned !== saved) usePrefs.getState().update({ nickname: cleaned });
    void useRoom.getState().join({ ...(link ? { link } : { code }), name: cleaned || t('room.defaultName') });
  };

  return (
    <form
      className="flex flex-col gap-4"
      data-testid="join-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {link ? (
        <Notice tone="info" quiet testId="join-invited">
          <span data-kind={link.kind}>{link.kind === 'host' ? t('remote.invitedHost') : t('remote.invited')}</span>
        </Notice>
      ) : (
        <TextField
          label={t('room.code')}
          hint={t('room.enterCode')}
          error={codeError ? t('room.error.codeFormat') : null}
          value={code}
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="next"
          maxLength={24}
          placeholder="1234 5678"
          className="text-center font-display text-2xl font-bold tabular-nums tracking-widest"
          data-testid="join-code"
          onChange={(event) => {
            setCode(event.target.value);
            setCodeError(false);
          }}
        />
      )}
      <TextField
        label={t('room.nickname')}
        hint={t('settings.nicknameHint')}
        value={name}
        maxLength={NICKNAME_MAX}
        placeholder={t('room.nicknamePlaceholder')}
        autoComplete="nickname"
        enterKeyHint="go"
        data-testid="join-name"
        onChange={(event) => setName(event.target.value)}
      />
      {failure ? (
        <Notice tone="danger" testId="join-failure">
          <span data-code={failure}>{t(roomErrorKey(failure))}</span>
        </Notice>
      ) : null}
      <Button type="submit" variant="primary" size="lg" icon="users" disabled={starting} data-testid="join-submit">
        {starting ? t('room.connecting') : t('room.join')}
      </Button>
    </form>
  );
}

/**
 * M07 phone remote (work order §9.1). A QR code or the code on the TV brings a phone here; it
 * gives a name, joins, and from then on this page is the start screen without the video.
 * Coming back later (the phone slept, the tab was closed) continues the same place in the room.
 */
export function RemoteScreen() {
  const t = useT();
  const locale = useLocale();
  const enabled = useFeature('rooms');
  const configSettled = useConfig((state) => state.status !== 'loading');
  const phase = useRoom((state) => state.phase);
  const connection = useRoom((state) => state.connection);
  const [link, setLink] = useState<InviteLink | null>(null);
  /** The code typed on the start screen a moment ago. */
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const room = useRoom.getState();
    const hasPlace = room.init('remote');
    const invite = takeInviteFromAddress();
    const code = takeJoinCode();
    if (invite) {
      setLink(invite);
      // A phone that has been in a room scans again: it gets its place back without being asked anything.
      if (hasPlace) void room.join({ link: invite, name: usePrefs.getState().prefs.nickname });
    } else if (code) {
      setTyped(code);
    } else if (hasPlace) {
      room.resume();
    }
    setChecked(true);
  }, []);

  // Straight in with that code, once the name of the settings is read. A code that leads nowhere
  // stays in the form below, with the reason.
  const hydrated = usePrefs((state) => state.hydrated);
  useEffect(() => {
    if (typed && hydrated) void useRoom.getState().join({ code: typed, name: cleanNickname(usePrefs.getState().prefs.nickname) || t('room.defaultName') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, hydrated]);

  // The link no longer leads anywhere (the room ended, or the host renewed the invitation), or this
  // phone is out of the room (it left, or the host removed it): the code on the screen is the way in.
  const failure = useRoom((state) => state.failure);
  const closedReason = useRoom((state) => state.closedReason);
  useEffect(() => {
    if (failure === ROOM_ERRORS.ROOM_NOT_FOUND || (closedReason !== null && USED_UP_AFTER.includes(closedReason))) setLink(null);
  }, [failure, closedReason]);

  if (phase === 'active') return <StageScreen variant="remote" />;

  return (
    <div className="gk-app" data-testid="remote-join" data-room={phase}>
      <AppHeader />
      <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4">
        <h1 className="font-display text-2xl font-bold">{t('remote.joinTitle')}</h1>
        {!checked ? (
          <Spinner label={t('app.loading')} />
        ) : configSettled && !enabled ? (
          <Notice tone="info" testId="rooms-disabled">
            {t('error.featureDisabled')}
          </Notice>
        ) : phase === 'starting' && connection !== null ? (
          // Coming back to a room: the connection is being made (or made again).
          <div className="flex flex-col gap-4" data-testid="join-resuming">
            <Spinner label={connection === 'connecting' ? t('room.connecting') : t('room.reconnecting')} />
            <Button className="self-start" data-testid="join-other" onClick={() => useRoom.getState().forget()}>
              {t('remote.joinOther')}
            </Button>
          </div>
        ) : (
          <>
            <ClosedNotice />
            <JoinForm link={link} typedCode={typed} />
          </>
        )}
        <p className="border-t border-line pt-4 text-sm text-muted">
          <a href={`/${locale}/`} className="gk-focusable rounded-skin-sm font-semibold text-primary-text underline" data-testid="join-solo">
            {t('remote.singAlone')}
          </a>
        </p>
      </main>
    </div>
  );
}
