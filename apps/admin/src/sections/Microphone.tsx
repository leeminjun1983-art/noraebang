'use client';

import { MIC_SENDER_RANGE, MIC_STUN_LIMIT, STUN_URL_PATTERN } from '@gk/microphone';
import { Notice } from '@gk/ui';
import { NumberInput, TagListInput } from '@/components/fields';
import { Facts, Group, SectionHeader } from '@/components/Loadable';
import { SettingCard } from '@/components/SettingCard';
import { useTx } from '@/lib/tx';

/** M09 — the experimental phone microphone (work order §11): what it is, what it needs, and its two settings. */
export function MicrophoneSection() {
  const tx = useTx();
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={tx('휴대폰 마이크 (실험 기능)', 'Phone microphone (experimental)')}
        description={tx(
          '룸에 참여한 휴대폰의 마이크 소리를 룸의 화면(TV·컴퓨터)에서 재생합니다. 소리는 두 기기 사이에 직접 오가며 서버를 거치지 않고 저장되지 않습니다. 서버는 연결을 맺기 위한 짧은 메시지만 전달합니다. 켜고 끄는 것은 "기능 켜기·끄기"의 휴대폰 마이크에서 합니다.',
          'Plays the microphone of a phone in a room on the room\'s screen (TV or computer). The sound travels directly between the two devices; it does not pass through the server and is not stored. The server only passes on the short messages that set the connection up. Switch the feature on or off under Feature switches.',
        )}
      />
      <Notice tone="warning" quiet testId="mic-admin-limits" title={tx('알아 둘 한계', 'Limits to know')}>
        <ul className="list-disc ps-5">
          <li>{tx('지연 시간은 기기·네트워크·스피커에 따라 달라지며, 실제 무선 마이크처럼 동작한다고 보장하지 않습니다. 실제 기기에서의 지연과 하울링은 실기기 검사 항목입니다.', 'The delay depends on the devices, the network and the speakers; it is not guaranteed to behave like a real wireless microphone. Real delay and howling are on the real-device checklist.')}</li>
          <li>{tx('중계(TURN) 서버가 연결되어 있지 않습니다 — 외부 서비스 설정 필요. 서로 다른 통신망(예: 휴대폰 데이터와 집 Wi-Fi)에 있는 기기는 연결되지 않을 수 있습니다.', 'No relay (TURN) server is connected — an external service is needed. Devices on different networks (for example mobile data and home Wi-Fi) may not connect.')}</li>
          <li>{tx('마이크는 보안(HTTPS) 페이지에서만 동작합니다.', 'The microphone only works on secure (HTTPS) pages.')}</li>
        </ul>
      </Notice>
      <Facts
        items={[
          { label: tx('소리 전송 방식', 'How the sound travels'), value: tx('WebRTC (기기 간 직접 연결)', 'WebRTC (directly between the devices)') },
          { label: tx('중계(TURN) 서버', 'Relay (TURN) server'), value: tx('연결되지 않음', 'Not connected'), testId: 'mic-admin-turn' },
          { label: tx('서버에 저장되는 소리', 'Sound stored on the server'), value: tx('없음', 'None') },
        ]}
      />
      <SettingCard settingKey="microphone.config">
        {({ draft, patch }) => {
          const bad = draft.stunUrls.filter((url) => !STUN_URL_PATTERN.test(url));
          return (
            <div className="flex flex-col gap-4">
              <Group
                title={tx('STUN 서버', 'STUN servers')}
                hint={tx(
                  '비워 두면 어떤 외부 서버에도 묻지 않으며, 같은 네트워크(같은 Wi-Fi)의 기기끼리만 연결됩니다. STUN 서버를 넣으면 브라우저가 그 서버에 자신의 공인 주소를 묻습니다(그 서버 운영자가 접속 주소를 알 수 있습니다).',
                  'Empty: no outside server is asked, and only devices on the same network (same Wi-Fi) connect. With a STUN server the browsers ask it for their public address (its operator sees the addresses that ask).',
                )}
                testId="mic-admin-stun"
              >
                <TagListInput label={tx(`주소 (최대 ${MIC_STUN_LIMIT}개)`, `Addresses (up to ${MIC_STUN_LIMIT})`)} hint={tx('예: stun:stun.example.com:3478', 'For example stun:stun.example.com:3478')} values={draft.stunUrls} onChange={(stunUrls) => patch({ stunUrls })} placeholder="stun:host:3478" maxItems={MIC_STUN_LIMIT} testId="mic-admin-stun-urls" />
                {bad.length > 0 ? (
                  <Notice tone="danger" testId="mic-admin-stun-bad">
                    {tx(`STUN 주소가 아닙니다: ${bad.join(', ')}`, `Not a STUN address: ${bad.join(', ')}`)}
                  </Notice>
                ) : null}
              </Group>
              <NumberInput
                label={tx('화면 한 대가 동시에 재생하는 마이크 수', 'Microphones one screen plays at once')}
                hint={tx('이보다 많은 휴대폰이 마이크를 켜면 "화면이 이미 재생 중"이라고 안내합니다.', 'A phone beyond this number is told that the screen is busy.')}
                value={draft.maxSenders}
                onChange={(maxSenders) => patch({ maxSenders })}
                min={MIC_SENDER_RANGE[0]}
                max={MIC_SENDER_RANGE[1]}
                testId="mic-admin-max"
              />
            </div>
          );
        }}
      </SettingCard>
    </div>
  );
}
