'use client';

import { useState } from 'react';
import { Badge, Button, EmptyState, Notice, Panel, Switch } from '@gk/ui';
import { ConfirmButton, NumberInput } from '@/components/fields';
import { Facts, Group, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { Board, LIST_BOX } from '@/components/Board';
import { SettingCard } from '@/components/SettingCard';
import { adminApi } from '@/lib/api';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';

interface AdminRoom {
  id: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  members: number;
  online: number;
  screens: number;
  waiting: number;
  playing: boolean;
}

interface RoomsPayload {
  total: number;
  connections: number;
  enabled: boolean;
  limits: { createsPerMinute: number; joinsPerMinute: number; wrongCodes: { limit: number; windowMinutes: number }; connectionsPerAddress: number };
  rooms: AdminRoom[];
}

/**
 * §17 — M07 / M08. Rooms that are open right now, and the limits of rooms.
 * The operator sees numbers only: nicknames, songs, invitation codes and links are not sent here.
 */
export function RoomsSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const state = useAdminData<RoomsPayload>('/rooms');
  const [actionError, setActionError] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);

  const end = async (id: string) => {
    setActionError(null);
    setEnded(null);
    try {
      await adminApi(`/rooms/${id}/end`, { method: 'POST' });
      setEnded(id);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    }
    await state.reload();
  };

  return (
    <div>
      <SectionHeader
        title={tx('룸 (TV 연결·리모컨)', 'Rooms (TV link and remotes)')}
        description={tx(
          'TV 화면과 휴대폰이 함께 쓰는 룸의 현재 상태와 제한 값입니다. 닉네임·예약한 노래·초대 코드와 링크는 운영자 화면으로 전송되지 않습니다.',
          'Current state and limits of the rooms that TV screens and phones share. Nicknames, reserved songs, invitation codes and links are not sent to this dashboard.',
        )}
        actions={
          <Button icon="restart" onClick={() => void state.reload()} data-testid="rooms-reload">
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      {actionError ? (
        <Notice tone="danger" className="mb-4" testId="rooms-action-error">
          {actionError}
        </Notice>
      ) : null}
      {ended ? (
        <Notice tone="success" className="mb-4" testId="rooms-ended">
          {tx('룸을 종료했습니다. 연결되어 있던 화면과 휴대폰에는 종료 안내가 표시됩니다.', 'The room was ended. Its screens and phones are told that it has ended.')} <code className="font-mono text-xs">{ended}</code>
        </Notice>
      ) : null}
      <div className="flex flex-col gap-4">
        <Board
          cards={[
            {
              id: 'rooms-now',
              title: tx('열려 있는 룸', 'Open rooms'),
              value: state.data ? tx(`${state.data.total}개`, `${state.data.total}`) : '—',
              detail: state.data ? (state.data.enabled ? tx(`연결된 기기 ${state.data.connections}대`, `${state.data.connections} devices`) : tx('룸 기능 꺼짐', 'Switched off')) : undefined,
              tone: state.data?.enabled === false ? 'warning' : undefined,
              content: (
        <Loadable state={state}>
          {({ total, connections, enabled, limits, rooms }) => (
            <>
              {!enabled ? (
                <Notice tone="warning" title={tx('룸 기능이 꺼져 있습니다', 'Rooms are switched off')} testId="rooms-disabled">
                  {tx(
                    '새 룸을 만들거나 참여할 수 없습니다. 열려 있던 룸의 연결은 1분 안에 끊깁니다. "기능 켜기·끄기"에서 다시 켤 수 있습니다.',
                    'Nobody can open or join a room. Connections of rooms that were open are closed within a minute. Switch it back on under "Feature switches".',
                  )}
                </Notice>
              ) : null}
              <Panel title={tx('현재 상태', 'Right now')} testId="rooms-status">
                <div className="p-4">
                  <Facts
                    items={[
                      { label: tx('열려 있는 룸', 'Open rooms'), value: total, testId: 'rooms-total' },
                      { label: tx('연결된 기기 (화면 + 휴대폰)', 'Connected devices (screens + phones)'), value: connections, testId: 'rooms-connections' },
                      { label: tx('한 주소에서 1분에 만들 수 있는 룸', 'Rooms one address may open per minute'), value: limits.createsPerMinute, testId: 'rooms-limit-creates' },
                      { label: tx('한 주소에서 1분에 참여할 수 있는 횟수', 'Joins one address may make per minute'), value: limits.joinsPerMinute },
                      {
                        label: tx(`한 주소에서 ${limits.wrongCodes.windowMinutes}분 동안 틀릴 수 있는 코드 횟수`, `Wrong codes one address may try in ${limits.wrongCodes.windowMinutes} minutes`),
                        value: limits.wrongCodes.limit,
                        testId: 'rooms-limit-wrong-codes',
                      },
                      { label: tx('한 주소에서 동시에 연결할 수 있는 기기', 'Devices one address may connect at once'), value: limits.connectionsPerAddress, testId: 'rooms-limit-connections' },
                    ]}
                  />
                  <p className="mt-3 text-sm text-muted">
                    {tx(
                      '주소별 제한 네 가지는 서버를 시작할 때 환경변수(ROOM_RATE_LIMIT_PER_MINUTE, ROOM_WRONG_CODE_LIMIT, ROOM_CONNECTIONS_PER_ADDRESS)로 정합니다. TV와 손님 휴대폰이 인터넷 주소 하나를 같이 쓰는 매장은 값을 올려야 할 수 있습니다.',
                      'The four per-address limits are set when the server starts, with the environment variables ROOM_RATE_LIMIT_PER_MINUTE, ROOM_WRONG_CODE_LIMIT and ROOM_CONNECTIONS_PER_ADDRESS. A venue whose TVs and guests share one internet address may need higher values.',
                    )}
                  </p>
                </div>
              </Panel>
              {rooms.length === 0 ? (
                <EmptyState icon="users" title={tx('열려 있는 룸이 없습니다', 'No open rooms')} testId="rooms-empty" />
              ) : (
                <Panel title={tx('열려 있는 룸', 'Open rooms')} testId="rooms-list">
                  {total > rooms.length ? (
                    <p className="border-b border-line p-3 text-sm text-muted">{tx(`최근에 쓰인 ${rooms.length}개만 표시합니다 (전체 ${total}개).`, `Showing the ${rooms.length} most recently used of ${total}.`)}</p>
                  ) : null}
                  <ul className={`divide-y divide-line ${LIST_BOX}`}>
                    {rooms.map((room) => (
                      <li key={room.id} className="flex flex-col gap-2 p-3" data-testid="admin-room" data-room={room.id}>
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-sm">{room.id}</code>
                          {room.online > 0 ? <Badge tone="success">{tx('사용 중', 'In use')}</Badge> : <Badge>{tx('연결 없음', 'Nobody connected')}</Badge>}
                          {room.playing ? <Badge tone="primary">{tx('재생 중인 노래 있음', 'A song is on')}</Badge> : null}
                          <span className="ms-auto">
                            <ConfirmButton label={tx('룸 종료', 'End room')} confirmLabel={tx('이 룸을 종료', 'End this room')} onConfirm={() => void end(room.id)} testId="admin-room-end" />
                          </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
                          {(
                            [
                              [tx('참가자', 'Participants'), room.members, 'admin-room-members'],
                              [tx('지금 연결', 'Connected now'), room.online, 'admin-room-online'],
                              [tx('화면', 'Screens'), room.screens, 'admin-room-screens'],
                              [tx('대기 중인 노래', 'Songs waiting'), room.waiting, 'admin-room-waiting'],
                            ] as const
                          ).map(([label, value, testId]) => (
                            <div key={testId} className="flex items-baseline justify-between gap-2">
                              <dt className="text-muted">{label}</dt>
                              <dd className="font-semibold" data-testid={testId}>
                                {value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <p className="text-sm text-muted">
                          {tx('만든 시각', 'Opened')} {formatDateTime(room.createdAt, lang)} · {tx('마지막 사용', 'Last used')} {formatDateTime(room.updatedAt, lang)} · {tx('자동 삭제', 'Removed after')}{' '}
                          {formatDateTime(room.expiresAt, lang)}
                        </p>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}
            </>
          )}
        </Loadable>
              ),
            },
            {
              id: 'rooms-config',
              title: tx('룸 설정', 'Room settings'),
              value: tx('설정', 'Settings'),
              detail: tx('인원·시간·손님 조작', 'People, hours, guests'),
              content: (
        <SettingCard settingKey="rooms.config">
          {({ draft, patch }) => (
            <div className="flex flex-col gap-4">
              <div className="grid gap-4 md:grid-cols-3">
                <NumberInput
                  label={tx('한 룸의 최대 인원', 'People per room')}
                  hint={tx('화면과 휴대폰을 합친 수 (2~100)', 'Screens and phones together (2–100)')}
                  value={draft.maxMembers}
                  min={2}
                  max={100}
                  testId="rooms-max-members"
                  onChange={(maxMembers) => patch({ maxMembers })}
                />
                <NumberInput
                  label={tx('동시에 유지할 룸 수', 'Rooms kept at once')}
                  hint={tx('넘으면 새 룸 만들기가 거부됩니다 (1~5000)', 'Opening one more is refused (1–5000)')}
                  value={draft.maxRooms}
                  min={1}
                  max={5000}
                  testId="rooms-max-rooms"
                  onChange={(maxRooms) => patch({ maxRooms })}
                />
                <NumberInput
                  label={tx('쓰지 않는 룸을 지우는 시간', 'Hours before an unused room is removed')}
                  hint={tx('아무도 연결하지 않은 채 지난 시간 (1~72시간)', 'Hours without any connection (1–72)')}
                  value={draft.idleHours}
                  min={1}
                  max={72}
                  testId="rooms-idle-hours"
                  onChange={(idleHours) => patch({ idleHours })}
                />
              </div>
              <Group
                title={tx('새 룸에서 손님에게 허용할 조작', 'What guests may do in a new room')}
                hint={tx('룸을 만든 호스트가 자기 룸에서 바꿀 수 있습니다. 이미 열린 룸에는 적용되지 않습니다.', 'The host can change it for their own room. Rooms that are already open keep their settings.')}
                testId="rooms-guest-permissions"
              >
                <Switch
                  label={tx('재생·일시정지·다음 곡', 'Play, pause and next song')}
                  checked={draft.guestPermissions.playback}
                  testId="rooms-guest-playback"
                  onChange={(playback) => patch({ guestPermissions: { ...draft.guestPermissions, playback } })}
                />
                <Switch
                  label={tx('순서 변경·바로 재생·다른 사람 예약 취소', 'Change the order, play at once, cancel other people’s songs')}
                  checked={draft.guestPermissions.queueOrder}
                  testId="rooms-guest-queue-order"
                  onChange={(queueOrder) => patch({ guestPermissions: { ...draft.guestPermissions, queueOrder } })}
                />
                <Switch
                  label={tx('화면의 가사 표시·스킨 변경', 'Lyrics display and skin of the screen')}
                  checked={draft.guestPermissions.display}
                  testId="rooms-guest-display"
                  onChange={(display) => patch({ guestPermissions: { ...draft.guestPermissions, display } })}
                />
              </Group>
            </div>
          )}
        </SettingCard>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
