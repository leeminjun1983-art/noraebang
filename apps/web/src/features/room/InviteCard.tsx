'use client';

import { useEffect, useState } from 'react';
import { buildInvitePath, formatRoomCode, type InviteLink, type RoomInvite } from '@gk/rooms';
import { Button, Notice, cn, toast } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useMounted } from '@/lib/use-mounted';
import { QrCode } from './QrCode';

/** The address behind a QR code. The token comes after "#", which browsers never send to a server. */
export function inviteUrl(link: InviteLink): string {
  return `${window.location.origin}${buildInvitePath(link)}`;
}

/** True when this page was opened under an address only this device can reach. */
function isLocalAddress(): boolean {
  const host = window.location.hostname;
  return host === 'localhost' || host === '[::1]' || host.startsWith('127.');
}

/** Send or copy the invitation with what the device offers (share sheet on phones, clipboard elsewhere). */
function ShareButton({ url }: { url: string }) {
  const t = useT();
  const [how, setHow] = useState<'share' | 'copy' | null>(null);

  useEffect(() => {
    if (typeof navigator.share === 'function') setHow('share');
    else if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') setHow('copy');
  }, []);

  if (!how) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.show(t('room.linkCopied'), { tone: 'success', durationMs: 2500 });
    } catch {
      toast.show(t('error.generic'), { tone: 'warning' });
    }
  };
  return (
    <Button
      icon="link"
      data-testid="room-share"
      onClick={() => {
        if (how === 'copy') {
          void copy();
          return;
        }
        // Closing the share sheet without sending is not an error.
        navigator.share({ url, title: t('remote.joinTitle') }).catch(() => undefined);
      }}
    >
      {how === 'share' ? t('room.share') : t('room.copyLink')}
    </Button>
  );
}

export interface InviteCardProps {
  invite: RoomInvite;
  /**
   * `stack`: code under the QR code (dialogs). `row`: side by side where there is room for it
   * (the waiting TV screen). `compact`: one low row, for the side of a screen that is busy showing a song.
   */
  layout?: 'stack' | 'row' | 'compact';
  /** Offer to send or copy the link (not on a TV: nobody can paste there). */
  shareable?: boolean;
  className?: string;
}

/**
 * How to get into the room (work order §9.1): a QR code for the phone camera, and the code to
 * type for everyone whose camera does not read it.
 */
export function InviteCard({ invite, layout = 'stack', shareable = false, className }: InviteCardProps) {
  const t = useT();
  const mounted = useMounted();
  if (!mounted) return null;
  const url = inviteUrl({ kind: 'join', token: invite.token });
  const address = `${window.location.host}/j`;

  const compact = layout === 'compact';
  const stacked = layout === 'stack';

  return (
    <div
      className={cn('flex items-center', compact ? 'gap-3' : 'gap-4', stacked ? 'flex-col text-center' : compact ? 'text-start' : 'max-md:flex-col max-md:text-center', className)}
      data-testid="room-invite"
      data-layout={layout}
    >
      <QrCode value={url} label={t('room.qrLabel')} className={cn('max-w-full', compact ? 'w-[6.5rem]' : layout === 'stack' ? 'w-52' : 'w-40')} testId="room-qr" />
      <div className={cn('flex min-w-0 flex-col', compact ? 'gap-0.5' : 'gap-1.5', stacked ? 'items-center' : compact ? 'flex-1' : 'max-md:items-center')}>
        <p className={cn('font-semibold', compact && 'text-sm')}>{compact ? t('room.scanShort') : t('room.scan')}</p>
        {compact ? null : <p className="text-sm text-muted">{t('room.code')}</p>}
        <p className={cn('font-display font-bold tabular-nums tracking-wider text-primary-text', compact ? 'whitespace-nowrap text-[1.75rem] leading-tight' : 'text-4xl')} data-testid="room-code" data-code={invite.code}>
          {/* Left to right in every language: in Arabic and Hebrew the two halves would change places. */}
          <bdi dir="ltr">{formatRoomCode(invite.code)}</bdi>
        </p>
        <p className={cn('break-words text-muted', compact ? 'text-xs' : 'text-sm')} data-testid="room-address">
          {compact ? <bdi dir="ltr">{address}</bdi> : t('room.orVisit', { url: address })}
        </p>
        {shareable ? (
          <div className="mt-1">
            <ShareButton url={url} />
          </div>
        ) : null}
        {/* Not in the small card: the same hint is on the waiting screen and in the room dialog. */}
        {!compact && isLocalAddress() ? (
          <Notice tone="warning" quiet testId="room-local-hint" className="mt-1 text-start">
            {t('room.localHint')}
          </Notice>
        ) : null}
      </div>
    </div>
  );
}
