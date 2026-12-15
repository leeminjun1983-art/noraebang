'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GuestPermissions, RoomMember } from '@gk/rooms';
import { Badge, Button, Dialog, Icon, Notice, Spinner, Switch, TextField, toast } from '@gk/ui';
import { NICKNAME_MAX, cleanNickname } from '@gk/user-prefs';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { usePrefs } from '@/state/prefs';
import { sendRoomCommand, useRoom, type RoomPageKind } from '@/state/room';
import { screenDisplay } from '@/state/room-display';
import { useSession } from '@/state/session';
import { InviteCard, inviteUrl } from './InviteCard';
import { roomErrorKey } from '@/lib/room-messages';
import { QrCode } from './QrCode';

function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4 first:border-t-0 first:pt-0" data-testid={testId}>
      <h3 className="font-display text-base font-bold">{title}</h3>
      {children}
    </section>
  );
}

/** Words for the state of the connection — never a colored dot alone. */
export function ConnectionBadge() {
  const t = useT();
  const connection = useRoom((state) => state.connection);
  const text = connection === 'online' ? t('room.connected') : connection === 'offline' ? t('room.offline') : connection === 'connecting' ? t('room.connecting') : t('room.reconnecting');
  return (
    <Badge tone={connection === 'online' ? 'success' : 'warning'}>
      <span data-testid="room-connection" data-status={connection ?? 'none'}>
        {text}
      </span>
    </Badge>
  );
}

function MemberRow({ member, mine, canRemove }: { member: RoomMember; mine: boolean; canRemove: boolean }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  return (
    <li className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface-alt p-2" data-testid="room-member" data-member-id={member.id} data-role={member.role} data-device={member.device} data-online={member.online}>
      <div className="flex items-center gap-2">
        <Icon name={member.device === 'screen' ? 'tv' : 'phone'} className="shrink-0 text-muted" />
        <p className="min-w-0 flex-1 truncate font-semibold" dir="auto" data-testid="room-member-name">
          {member.name}
          {mine ? <span className="font-normal text-muted"> · {t('room.you')}</span> : null}
        </p>
        {member.device === 'screen' ? <Badge>{t('room.screen')}</Badge> : null}
        {member.role === 'host' ? <Badge tone="primary">{t('room.host')}</Badge> : null}
        {!member.online ? <Badge tone="warning">{t('room.away')}</Badge> : null}
        {canRemove ? <Button size="sm" variant="ghost" icon="close" iconOnly aria-label={`${t('room.kick')}: ${member.name}`} title={t('room.kick')} data-testid="room-kick" onClick={() => setAsking(true)} /> : null}
      </div>
      {asking ? (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="min-w-0 flex-1 text-sm">{t('room.kickConfirm', { name: member.name })}</p>
          <Button
            size="sm"
            variant="danger"
            data-testid="room-kick-yes"
            onClick={() => {
              setAsking(false);
              void sendRoomCommand({ type: 'kick', memberId: member.id });
            }}
          >
            {t('room.kick')}
          </Button>
          <Button size="sm" onClick={() => setAsking(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** The name other people see next to the songs this browser reserves. */
function NameField() {
  const t = useT();
  const me = useRoom((state) => state.me);
  const [name, setName] = useState(me?.name ?? '');
  const current = me?.name ?? '';

  // The server may have changed the name (two people with the same one): show what it is now.
  useEffect(() => setName(current), [current]);

  const cleaned = cleanNickname(name);
  const save = () => {
    if (!cleaned || cleaned === current) return;
    // The name in the settings is the name in the room; when it is already that, ask the room directly.
    if (usePrefs.getState().prefs.nickname !== cleaned) usePrefs.getState().update({ nickname: cleaned });
    else void sendRoomCommand({ type: 'rename', name: cleaned });
  };
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="min-w-0 flex-1">
        <TextField label={t('room.nickname')} value={name} maxLength={NICKNAME_MAX} autoComplete="nickname" enterKeyHint="done" data-testid="room-name" onChange={(event) => setName(event.target.value)} />
      </div>
      <Button type="submit" disabled={!cleaned || cleaned === current} data-testid="room-name-save">
        {t('common.save')}
      </Button>
    </form>
  );
}

const PERMISSION_LABEL = { playback: 'room.perm.guestControl', queueOrder: 'room.perm.guestReorder', display: 'room.perm.guestDisplay' } as const;

function HostTools() {
  const t = useT();
  const permissions = useRoom((state) => state.snapshot?.permissions);
  const hostToken = useRoom((state) => state.hostToken);
  const [showHostCode, setShowHostCode] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  // The button turns into the question and back: the focus follows, so it is never lost.
  const rotateRef = useRef<HTMLButtonElement>(null);
  const cancelRotateRef = useRef<HTMLButtonElement>(null);
  const rotateAsked = useRef(false);
  useEffect(() => {
    if (confirmRotate) {
      rotateAsked.current = true;
      cancelRotateRef.current?.focus();
    } else if (rotateAsked.current) {
      rotateAsked.current = false;
      rotateRef.current?.focus();
    }
  }, [confirmRotate]);
  if (!permissions) return null;
  const toggle = (key: keyof GuestPermissions, value: boolean) => void sendRoomCommand({ type: 'permissions', patch: { [key]: value } });

  return (
    <Section title={t('room.settings')} testId="room-host-tools">
      {(Object.keys(PERMISSION_LABEL) as Array<keyof GuestPermissions>).map((key) => (
        <Switch key={key} label={t(PERMISSION_LABEL[key])} checked={permissions[key]} testId={`room-perm-${key}`} onChange={(value) => toggle(key, value)} />
      ))}

      <div className="flex flex-col gap-1.5 pt-1">
        {/* Renewing shuts out everyone holding the old code, QR code or link: ask once before doing it. */}
        {confirmRotate ? (
          <Notice
            tone="warning"
            title={t('room.renewInviteConfirm')}
            testId="room-rotate-confirm"
            action={
              <>
                <Button
                  variant="primary"
                  icon="repeat"
                  data-testid="room-rotate-yes"
                  onClick={() => {
                    setConfirmRotate(false);
                    void sendRoomCommand({ type: 'rotateInvite' }).then((ok) => {
                      if (ok) toast.show(t('room.inviteRenewed'), { tone: 'success' });
                    });
                  }}
                >
                  {t('room.renewInvite')}
                </Button>
                <Button ref={cancelRotateRef} data-testid="room-rotate-cancel" onClick={() => setConfirmRotate(false)}>
                  {t('common.cancel')}
                </Button>
              </>
            }
          />
        ) : (
          <Button ref={rotateRef} icon="repeat" className="self-start" data-testid="room-rotate" onClick={() => setConfirmRotate(true)}>
            {t('room.renewInvite')}
          </Button>
        )}
        <p className="text-sm text-muted">{t('room.renewInviteHint')}</p>
      </div>

      {hostToken ? (
        <div className="flex flex-col gap-2 pt-1">
          <Button icon="shield" className="self-start" aria-expanded={showHostCode} data-testid="room-host-remote" onClick={() => setShowHostCode((value) => !value)}>
            {t('room.hostRemote')}
          </Button>
          {showHostCode ? (
            <div className="flex flex-col items-center gap-2 sm:flex-row sm:items-start" data-testid="room-host-code">
              <QrCode value={inviteUrl({ kind: 'host', token: hostToken })} label={t('room.hostRemote')} className="w-40" testId="room-host-qr" />
              <Notice tone="warning" quiet className="min-w-0 flex-1">
                {t('room.hostRemoteHint')}
              </Notice>
            </div>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

/** Inside a room: how to invite, who is here, and — for the host — the rules of the room. */
function RoomDetails({ onClose }: { onClose: () => void }) {
  const t = useT();
  const snapshot = useRoom((state) => state.snapshot);
  const me = useRoom((state) => state.me);
  const [confirm, setConfirm] = useState<'end' | 'leave' | null>(null);
  if (!snapshot || !me) return <Spinner label={t('room.connecting')} />;
  const host = me.role === 'host';
  const otherHost = snapshot.members.some((member) => member.role === 'host' && member.id !== me.id);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <ConnectionBadge />
        <span className="text-sm text-muted" data-testid="room-member-count" data-count={snapshot.members.length}>
          {t('room.memberCount', { count: snapshot.members.length })}
        </span>
      </div>

      <InviteCard invite={snapshot.invite} shareable />

      <Section title={t('room.members')} testId="room-members">
        <ul className="flex flex-col gap-1.5">
          {snapshot.members.map((member) => (
            <MemberRow key={member.id} member={member} mine={member.id === me.id} canRemove={host && member.role !== 'host'} />
          ))}
        </ul>
        <NameField />
      </Section>

      {host ? <HostTools /> : null}

      <Section title={host ? t('room.close') : t('room.leave')}>
        {confirm ? (
          <Notice
            tone="warning"
            title={confirm === 'end' ? t('room.closeConfirm') : t('room.leaveConfirm')}
            testId="room-confirm"
            action={
              <>
                <Button
                  variant="danger"
                  data-testid="room-confirm-yes"
                  onClick={() => {
                    const action = confirm === 'end' ? useRoom.getState().end() : useRoom.getState().leave();
                    setConfirm(null);
                    void action.then((done) => {
                      if (done) onClose();
                    });
                  }}
                >
                  {confirm === 'end' ? t('room.close') : t('room.leave')}
                </Button>
                <Button onClick={() => setConfirm(null)}>{t('common.cancel')}</Button>
              </>
            }
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {host ? (
              <Button variant="danger" data-testid="room-end" onClick={() => setConfirm('end')}>
                {t('room.close')}
              </Button>
            ) : null}
            {/* The last host cannot walk away from a room: it would have nobody to manage it. */}
            {!host || otherHost ? (
              <Button data-testid="room-leave" onClick={() => setConfirm('leave')}>
                {t('room.leave')}
              </Button>
            ) : null}
          </div>
        )}
        <p className="text-sm text-muted">{host ? t('room.closeHint') : t('room.leaveHint')}</p>
      </Section>
    </div>
  );
}

/** Singing alone on the start screen: what a room is, and the button that opens one. */
function RoomIntro() {
  const t = useT();
  const locale = useLocale();
  const enabled = useFeature('rooms');
  const carOn = useFeature('carMode');
  const starting = useRoom((state) => state.phase === 'starting');
  const failure = useRoom((state) => state.failure);
  const nickname = usePrefs((state) => state.prefs.nickname);

  if (!enabled) return <Notice tone="info">{t('error.featureDisabled')}</Notice>;

  const open = () => {
    void useRoom.getState().create({
      name: nickname || t('room.host'),
      device: 'screen',
      // The songs on this screen come along, and the screen keeps looking the way it does.
      queue: useSession.getState().queue,
      display: screenDisplay(),
    });
  };
  const linkClass = 'gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-pill border border-line bg-surface-alt px-4 font-semibold text-fg hover:border-primary-text';

  return (
    <div className="flex flex-col gap-4" data-testid="room-intro">
      <p>{t('room.intro')}</p>
      {failure ? (
        <Notice tone="danger" testId="room-failure">
          {t(roomErrorKey(failure))}
        </Notice>
      ) : null}
      <Button variant="primary" size="lg" icon="qr" disabled={starting} data-testid="room-create" data-autofocus onClick={open}>
        {starting ? t('room.connecting') : t('room.create')}
      </Button>
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <p className="text-sm text-muted">{t('room.otherWays')}</p>
        <div className="flex flex-wrap gap-2">
          <a href={`/${locale}/tv/`} className={linkClass} data-testid="room-open-tv">
            <Icon name="tv" />
            {t('tv.title')}
          </a>
          <a href={`/${locale}/remote/`} className={linkClass} data-testid="room-open-remote">
            <Icon name="phone" />
            {t('room.enterCodeLink')}
          </a>
          {carOn ? (
            <a href={`/${locale}/car/`} className={linkClass} data-testid="room-open-car">
              <Icon name="car" />
              {t('car.title')}
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function RoomDialog({ open, onClose, kind }: { open: boolean; onClose: () => void; kind: RoomPageKind }) {
  const t = useT();
  const inRoom = useRoom((state) => state.phase === 'active');
  return (
    <Dialog open={open} onClose={onClose} title={inRoom ? t('room.title') : t('room.connectPhones')} closeLabel={t('common.close')} variant="sheet" testId="room-dialog">
      {inRoom ? <RoomDetails onClose={onClose} /> : kind === 'stage' ? <RoomIntro /> : <Spinner label={t('room.connecting')} />}
    </Dialog>
  );
}
