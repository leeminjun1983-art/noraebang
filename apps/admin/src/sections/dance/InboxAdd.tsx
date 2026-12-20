'use client';

import { useState } from 'react';
import { isAppError } from '@gk/shared-types';
import { Badge, Button, Notice } from '@gk/ui';
import { ConfirmButton, TextInput } from '@/components/fields';
import { adminApi } from '@/lib/api';
import type { DanceChannel, InboxIntake } from '@/lib/learn/types';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

type Tone = 'info' | 'warning' | 'danger' | 'success';

/** "added 5: song found 3, song to pick 1, left out 1 …" */
function intakeText(tx: (ko: string, en: string) => string, intake: InboxIntake): string {
  const parts = [
    tx(`새로 넣음 ${intake.added}개`, `${intake.added} added`),
    tx(`곡 찾음 ${intake.ready}`, `song found ${intake.ready}`),
    tx(`곡 확인 필요 ${intake.noSong}`, `song to pick ${intake.noSong}`),
    tx(`제외 ${intake.skipped}`, `left out ${intake.skipped}`),
  ];
  if (intake.known) parts.push(tx(`이미 있음 ${intake.known}`, `already there ${intake.known}`));
  if (intake.missing) parts.push(tx(`찾을 수 없음 ${intake.missing}`, `not found ${intake.missing}`));
  return parts.join(' · ');
}

const failure = (tx: (ko: string, en: string) => string, error: unknown): string => {
  if (isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED') return tx('오늘 YouTube 사용 한도를 다 썼습니다. 내일 다시 해 주세요.', "Today's YouTube budget is used up. Try again tomorrow.");
  if (isAppError(error) && error.status === 404) return tx('채널을 찾지 못했습니다. 채널 주소나 그 채널 영상 링크를 넣어 주세요.', 'No channel was found. Enter the channel address or a link of one of its videos.');
  return `${tx('실패했습니다', 'Failed')}: ${isAppError(error) ? error.message : String(error)}`;
};

/**
 * D-113 — video first: many dance video links pasted at once, or whole channels of one person
 * dancing songs. Each video is matched to its noraebang song from its title and waits in
 * "Pending review" for the automatic learning.
 */
export function InboxAdd({
  channels,
  onChanged,
  beforeAdd,
  onAdded,
}: {
  channels: DanceChannel[] | null;
  onChanged: () => Promise<void>;
  /** D-114: called on the press itself (asking to share the tab needs the operator's press). */
  beforeAdd?: () => void;
  /** D-114, D-118: videos were put in: the scan starts with them (then the other videos of their channels). */
  onAdded?: (focus: { videos: string[]; channels: string[] }) => void;
}) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [links, setLinks] = useState('');
  const [channel, setChannel] = useState('');
  const [busy, setBusy] = useState<'links' | 'channel' | null>(null);
  const [message, setMessage] = useState<{ tone: Tone; text: string } | null>(null);

  const addLinks = async () => {
    beforeAdd?.();
    setBusy('links');
    setMessage(null);
    try {
      const { intake, videoIds } = await adminApi<{ intake: InboxIntake; videoIds?: string[] }>('/dance/inbox', { method: 'POST', body: { text: links } });
      setMessage({ tone: intake.added > 0 ? 'success' : 'info', text: intakeText(tx, intake) });
      setLinks('');
      await onChanged();
      onAdded?.({ videos: videoIds ?? [], channels: [] });
    } catch (error) {
      setMessage({ tone: 'danger', text: failure(tx, error) });
    } finally {
      setBusy(null);
    }
  };

  const addChannel = async () => {
    beforeAdd?.();
    setBusy('channel');
    setMessage(null);
    try {
      const added = await adminApi<{ channel: DanceChannel; intake: InboxIntake }>('/dance/channels', { method: 'POST', body: { channel } });
      setMessage({ tone: 'success', text: `${added.channel.title || added.channel.channelId}: ${intakeText(tx, added.intake)}` });
      setChannel('');
      await onChanged();
      onAdded?.({ videos: [], channels: [added.channel.channelId] });
    } catch (error) {
      setMessage({ tone: 'danger', text: failure(tx, error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-3" data-testid="inbox-add" aria-labelledby="inbox-add-title">
      <h3 id="inbox-add-title" className="font-display text-lg font-bold">{tx('안무 영상 넣기', 'Add dance videos')}</h3>
      <p className="text-sm text-muted">
        {tx(
          '1인 안무 영상 링크를 여러 개 붙여 넣거나, 1인 안무 채널을 통째로 등록하세요. 채널은 올린 영상을 최근 것부터 500개까지 모두 조회하고, 영상 제목으로 노래방 곡을 찾아 "검수 대기"에 넣은 뒤 바로 스캔을 시작합니다(처음엔 "이 탭" 화면 공유를 허락해 주세요). 튜토리얼·느리게·거울 모드·쇼츠는 넣을 때 빠집니다.',
          'Paste many links of one person dancing, or register a whole channel of them. Every upload of a channel is read (the newest 500), each title is matched to its noraebang song, the video goes to "Pending review" and the scan starts at once (allow sharing "this tab" the first time). Tutorials, slowed, mirrored videos and shorts are left out.',
        )}
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <TextInput
            label={tx('안무 영상 링크 (한 줄에 하나, 한 번에 50개까지)', 'Dance video links (one a line, up to 50 at once)')}
            value={links}
            onChange={setLinks}
            multiline
            rows={5}
            mono
            testId="inbox-links"
          />
          <Button variant="primary" disabled={!links.trim() || busy !== null} onClick={() => void addLinks()} data-testid="inbox-links-add">
            {busy === 'links' ? tx('넣는 중…', 'Adding…') : tx('검수 대기에 넣기', 'Add to pending review')}
          </Button>
        </div>
        <div className="flex flex-col gap-2">
          <TextInput
            label={tx('1인 안무 채널 (채널 주소, @이름, 또는 그 채널 영상 링크)', 'Dance channel (its address, @handle, or a link of one of its videos)')}
            hint={tx('등록하면 최근 영상 200개를 넣고, 그 뒤로 하루 한 번 새 영상을 확인합니다.', 'Its newest 200 videos are added, then new uploads are checked once a day.')}
            value={channel}
            onChange={setChannel}
            mono
            testId="inbox-channel"
          />
          <Button variant="secondary" disabled={channel.trim().length < 3 || busy !== null} onClick={() => void addChannel()} data-testid="inbox-channel-add">
            {busy === 'channel' ? tx('채널 읽는 중…', 'Reading the channel…') : tx('채널 등록', 'Register the channel')}
          </Button>
        </div>
      </div>
      {message ? (
        <Notice tone={message.tone} testId="inbox-message">
          {message.text}
        </Notice>
      ) : null}
      <div className="flex flex-col gap-1" data-testid="inbox-channels">
        <h4 className="text-sm font-bold">{tx('등록한 채널', 'Registered channels')}</h4>
        {channels && channels.length === 0 ? <p className="text-sm text-muted">{tx('없습니다.', 'None.')}</p> : null}
        <ul className="flex flex-col divide-y divide-line rounded-skin-md border border-line">
          {(channels ?? []).map((item) => (
            <li key={item.channelId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm" data-testid="inbox-channel-item" data-channel-id={item.channelId}>
              <span className="min-w-0 flex-1 truncate font-semibold" translate="no">
                {item.title || item.channelId}
              </span>
              <Badge tone="primary">{tx(`대기 ${item.counts.ready}`, `waiting ${item.counts.ready}`)}</Badge>
              <Badge tone={item.counts.no_song > 0 ? 'warning' : 'neutral'}>{tx(`곡 확인 ${item.counts.no_song}`, `song to pick ${item.counts.no_song}`)}</Badge>
              <span className="text-muted">{item.checkedAt ? tx(`확인 ${formatDateTime(item.checkedAt, lang)}`, `checked ${formatDateTime(item.checkedAt, lang)}`) : null}</span>
              {item.lastError ? <Badge tone="danger">{item.lastError}</Badge> : null}
              <ConfirmButton
                label={tx('등록 해제', 'Remove')}
                confirmLabel={tx('정말 해제', 'Really remove')}
                onConfirm={async () => {
                  await adminApi(`/dance/channels/${item.channelId}`, { method: 'DELETE' });
                  await onChanged();
                }}
                testId="inbox-channel-remove"
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
