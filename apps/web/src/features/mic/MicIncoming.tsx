'use client';

import { useState } from 'react';
import { Badge, Button, Icon, Notice, Slider, cn } from '@gk/ui';
import { useT } from '@/i18n/I18nProvider';
import { useFeature } from '@/state/config';
import { endIncomingMic, setIncomingVolume, unblockIncoming, useMic } from '@/state/microphone';
import { useRoom } from '@/state/room';

/**
 * M09 — on a screen of a room: the phone microphones it is playing, each with its volume and a
 * way to end it. Nothing is shown while no phone has its microphone on.
 */
export function MicIncoming({ className, collapsible = false }: { className?: string; collapsible?: boolean }) {
  const t = useT();
  // Phones (collapsible): one line with the count; the volumes open on a tap. Larger screens always show them.
  const [expanded, setExpanded] = useState(false);
  const enabled = useFeature('microphone');
  const incoming = useMic((store) => store.incoming);
  const blocked = useMic((store) => store.blocked);
  const volumes = useMic((store) => store.volumes);
  const members = useRoom((store) => store.snapshot?.members);
  if (!enabled || incoming.length === 0) return null;
  const nameOf = (memberId: string) => members?.find((member) => member.id === memberId)?.name ?? '';

  return (
    <section className={cn('flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-3', className)} aria-labelledby="gk-mic-incoming" data-testid="mic-incoming" data-count={incoming.length}>
      <div className="flex items-center gap-2">
        <h2 id="gk-mic-incoming" className="flex min-w-0 flex-1 items-center gap-2 font-display text-base font-bold">
          <Icon name="mic" className="shrink-0 text-primary-text" />
          <span className="truncate">{t('mic.incoming.title')}</span>
          <Badge tone="primary">{incoming.length}</Badge>
        </h2>
        {collapsible ? (
          <Button
            variant="ghost"
            iconOnly
            icon={expanded ? 'up' : 'down'}
            aria-label={`${t('mic.incoming.title')} (${incoming.length})`}
            aria-expanded={expanded}
            aria-controls="gk-mic-incoming-list"
            data-testid="mic-incoming-toggle"
            className="md:hidden"
            onClick={() => setExpanded((open) => !open)}
          />
        ) : null}
      </div>
      {blocked ? (
        <Notice
          tone="warning"
          testId="mic-incoming-blocked"
          action={
            <Button variant="primary" icon="volume" data-testid="mic-incoming-unblock" onClick={unblockIncoming}>
              {t('mic.incoming.unblock')}
            </Button>
          }
        >
          {t('mic.incoming.blocked')}
        </Notice>
      ) : null}
      <ul id="gk-mic-incoming-list" className={cn('flex flex-col gap-2', collapsible && !expanded && 'max-md:hidden')} data-testid="mic-incoming-list">
        {incoming.map((mic) => {
          const name = nameOf(mic.memberId);
          const volume = volumes[mic.memberId] ?? 1;
          return (
            <li key={mic.memberId} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="mic-incoming-item" data-member-id={mic.memberId} data-status={mic.status}>
              <p className="min-w-0 flex-1 basis-40 truncate font-semibold">
                {t('mic.incoming', { name })}
                {mic.status === 'connecting' ? <span className="ms-2 text-sm font-normal text-muted">{t('mic.incoming.connecting')}</span> : null}
              </p>
              <div className="min-w-40 flex-1">
                <Slider label={t('mic.volume')} value={Math.round(volume * 100)} min={0} max={100} step={5} valueText={`${Math.round(volume * 100)}%`} onChange={(value) => setIncomingVolume(mic.memberId, value / 100)} testId="mic-incoming-volume" />
              </div>
              <Button variant="ghost" icon="close" aria-label={t('mic.incoming.endAria', { name })} data-testid="mic-incoming-end" onClick={() => endIncomingMic(mic.memberId)}>
                {t('mic.incoming.end')}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
