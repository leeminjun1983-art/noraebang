'use client';

import { useState, type ReactNode } from 'react';
import { isAppError } from '@gk/shared-types';
import { Button, Notice } from '@gk/ui';
import { adminApi } from '@/lib/api';
import type { DanceChannel, InboxIntake } from '@/lib/learn/types';
import { useTx } from '@/lib/tx';
import { isChannelText } from '@/lib/learn/paste';

type Tx = (ko: string, en: string) => string;

/** "added 5: song found 3, song to pick 1, left out 1 …" */
export function intakeText(tx: Tx, intake: InboxIntake): string {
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

const failure = (tx: Tx, error: unknown): string => {
  if (isAppError(error) && error.code === 'DANCE_QUOTA_EXCEEDED') return tx('오늘 YouTube 사용 한도를 다 썼습니다. 내일 다시 해 주세요.', "Today's YouTube budget is used up. Try again tomorrow.");
  if (isAppError(error) && error.status === 404) return tx('채널을 찾지 못했습니다. 채널 주소나 그 채널 영상 링크를 넣어 주세요.', 'No channel was found. Enter the channel address or a link of one of its videos.');
  // D-125: what was put in is neither a video link nor a channel: say what is accepted.
  if (isAppError(error) && error.code === 'VALIDATION_ERROR' && /No video link/i.test(error.message)) {
    return tx(
      '영상 링크나 채널을 찾지 못했어요. 영상 링크(https://youtu.be/…), 채널 주소, @채널이름, UC로 시작하는 채널 ID 중 하나를 넣어 주세요.',
      'No video link or channel was found. Enter a video link (https://youtu.be/…), a channel address, an @handle or a channel id starting with UC.',
    );
  }
  if (isAppError(error) && error.code === 'VALIDATION_ERROR' && /At most/i.test(error.message)) {
    return tx('한 번에 너무 많이 넣었어요. 나눠서 넣어 주세요.', 'Too many links at once: put them in a few at a time.');
  }
  return tx(`넣지 못했어요. 잠시 뒤 다시 해 주세요. (${isAppError(error) ? error.message : String(error)})`, `Could not add it. Try again in a moment. (${isAppError(error) ? error.message : String(error)})`);
};


/**
 * D-122 — the one box at the top of the dance coach, there whatever is open and while a scan runs:
 * dance video links (many at once) or a channel address. What is put in is scanned at once (D-118).
 */
export function PasteBar({
  onChanged,
  beforeAdd,
  onAdded,
  status,
  controls,
}: {
  onChanged: () => Promise<void>;
  /** Called on the press itself (asking to share the tab needs the operator's press). */
  beforeAdd?: () => void;
  onAdded?: (focus: { videos: string[]; channels: string[] }) => void;
  status?: ReactNode;
  controls?: ReactNode;
}) {
  const tx = useTx();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'danger' | 'success'; text: string } | null>(null);

  const add = async () => {
    const value = text.trim();
    if (!value) return;
    beforeAdd?.();
    setBusy(true);
    setMessage(null);
    try {
      if (isChannelText(value)) {
        const added = await adminApi<{ channel: DanceChannel; intake: InboxIntake }>('/dance/channels', { method: 'POST', body: { channel: value } });
        setMessage({ tone: 'success', text: `${tx('채널 등록', 'Channel registered')} ${added.channel.title || added.channel.channelId}: ${intakeText(tx, added.intake)}` });
        setText('');
        await onChanged();
        onAdded?.({ videos: [], channels: [added.channel.channelId] });
      } else {
        const { intake, videoIds } = await adminApi<{ intake: InboxIntake; videoIds?: string[] }>('/dance/inbox', { method: 'POST', body: { text: value } });
        setMessage({ tone: intake.added > 0 ? 'success' : 'info', text: intakeText(tx, intake) });
        setText('');
        await onChanged();
        onAdded?.({ videos: videoIds ?? [], channels: [] });
      }
    } catch (error) {
      setMessage({ tone: 'danger', text: failure(tx, error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="inbox-add">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-[16rem] flex-[2_1_24rem]">
          <span className="sr-only">{tx('안무 영상 링크나 채널 주소', 'Dance video links or a channel address')}</span>
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            // Many links pasted in lines: a one-line box would join them, so they are kept apart by spaces.
            onPaste={(event) => {
              const pasted = event.clipboardData.getData('text');
              if (!/[\r\n]/.test(pasted)) return;
              event.preventDefault();
              const box = event.currentTarget;
              const start = box.selectionStart ?? box.value.length;
              const end = box.selectionEnd ?? box.value.length;
              setText(`${box.value.slice(0, start)}${pasted.trim().split(/\s+/).join(' ')}${box.value.slice(end)}`);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !busy) void add();
            }}
            placeholder={tx('유튜브 안무 영상 링크나 채널 주소를 붙여 넣으세요 (여러 개도 됩니다)', 'Paste YouTube dance video links or a channel address (several at once is fine)')}
            className="gk-focusable min-h-11 w-full rounded-skin-sm border border-primary bg-canvas px-3 text-fg"
            data-testid="inbox-links"
          />
        </label>
        <Button variant="primary" disabled={!text.trim() || busy} onClick={() => void add()} data-testid="inbox-links-add">
          {busy ? tx('넣는 중…', 'Adding…') : tx('넣기', 'Add')}
        </Button>
        <div className="flex min-w-0 flex-[1_1_20rem] flex-wrap items-center justify-end gap-2">
          {status}
          {controls}
        </div>
      </div>
      {message ? (
        <Notice tone={message.tone} testId="inbox-message">
          {message.text}
        </Notice>
      ) : null}
    </div>
  );
}
