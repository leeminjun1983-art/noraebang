'use client';

import { AD_LIMITS, AD_PROVIDERS, AD_ROTATE_RANGE, AD_SLOTS, BUILTIN_PROMOTIONS, isSafeAdLink, resolveAdProvider, type AdSlotId, type HousePromotion } from '@gk/advertising';
import { Badge, Button, EmptyState, Notice, Switch } from '@gk/ui';
import { CheckboxRow, NumberInput, TextInput } from '@/components/fields';
import { Facts, Group, SectionHeader } from '@/components/Loadable';
import { SettingCard } from '@/components/SettingCard';
import { useTx } from '@/lib/tx';

const SLOT_NAMES: Record<AdSlotId, [string, string, string, string]> = {
  home: ['시작 화면', 'Start screen', '검색 전 추천 목록 아래', 'Below the suggestions, before a search'],
  search: ['검색 결과', 'Search results', '검색 결과 목록 아래', 'Below the list of results'],
  queue: ['예약 목록', 'Queue', '예약 목록 아래', 'Below the waiting songs'],
};

const BUILTIN_NAMES: Record<string, [string, string]> = {
  'builtin-tv': ['TV 화면 안내', 'About the TV screen'],
  'builtin-remote': ['QR 리모컨 안내', 'About the QR remote'],
  'builtin-dance': ['댄스 코치 안내', 'About Dance Coach'],
};

/** A fresh id that is not used yet: promo-1, promo-2, … */
function nextId(promotions: readonly HousePromotion[]): string {
  for (let n = promotions.length + 1; ; n += 1) {
    const id = `promo-${n}`;
    if (!promotions.some((promotion) => promotion.id === id)) return id;
  }
}

/** M15 — house promotions and the place for an ad provider (work order §18). */
export function AdsSection() {
  const tx = useTx();
  const slotName = (slot: AdSlotId) => tx(SLOT_NAMES[slot][0], SLOT_NAMES[slot][1]);

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={tx('광고·홍보', 'Ads & promotions')}
        description={tx(
          '서비스는 무료입니다. 여기서 관리하는 것은 서비스가 스스로 내보내는 짧은 안내(자체 홍보)입니다. 홍보 영역은 검색·예약 목록 안의 별도 칸에만 놓이며, 영상·가사·조작 버튼 위에는 표시되지 않고 YouTube 플레이어의 광고를 가리거나 바꾸지 않습니다.',
          'The service is free. What you manage here are short notes of the service about itself (house promotions). They only appear in spaces of their own inside the search and queue panels — never over the video, the lyrics or a control — and they never cover or replace an ad of the YouTube player.',
        )}
      />

      <SettingCard settingKey="ads.config">
        {({ draft, patch }) => {
          const provider = resolveAdProvider(draft, AD_PROVIDERS, true);
          const setPromotion = (index: number, change: Partial<HousePromotion>) => patch({ promotions: draft.promotions.map((promotion, i) => (i === index ? { ...promotion, ...change } : promotion)) });
          return (
            <div className="flex flex-col gap-4">
              <Group title={tx('홍보 영역', 'Promotion spaces')} hint={tx('끈 영역은 화면에서 자리를 전혀 차지하지 않습니다. "기능 켜기·끄기"의 광고 영역을 끄면 모두 사라집니다.', 'A space that is off takes no room at all. Switching "Ad slots" off under Feature switches removes all of them.')} testId="ads-slots">
                <div className="grid gap-2 sm:grid-cols-3">
                  {AD_SLOTS.map((slot) => (
                    <CheckboxRow key={slot} label={slotName(slot)} hint={tx(SLOT_NAMES[slot][2], SLOT_NAMES[slot][3])} checked={draft.slots[slot]} onChange={(on) => patch({ slots: { ...draft.slots, [slot]: on } })} testId={`ads-slot-${slot}`} />
                  ))}
                </div>
                <NumberInput
                  label={tx('한 홍보를 보여 주는 시간 (초)', 'Seconds one promotion stays')}
                  hint={tx('한 영역에 홍보가 여러 개면 이 시간마다 차례로 바뀝니다.', 'With several promotions in one space they take turns after this time.')}
                  value={draft.rotateSec}
                  onChange={(rotateSec) => patch({ rotateSec })}
                  min={AD_ROTATE_RANGE[0]}
                  max={AD_ROTATE_RANGE[1]}
                  testId="ads-rotate"
                />
              </Group>

              <Group title={tx('기본 안내', 'Built-in notes')} testId="ads-builtin-group">
                <Switch
                  label={tx('서비스 기능 안내 보여 주기', "Show notes about the service's own features")}
                  description={tx('TV 화면, QR 리모컨, 댄스 코치를 소개하는 안내입니다. 모든 언어로 제공되며, 꺼진 기능의 안내는 자동으로 빠집니다.', 'Short notes about the TV screen, the QR remote and Dance Coach. They exist in every language; a note about a feature that is off is left out.')}
                  checked={draft.builtin}
                  onChange={(builtin) => patch({ builtin })}
                  testId="ads-builtin"
                />
                <ul className="flex flex-wrap gap-2 text-sm text-muted">
                  {BUILTIN_PROMOTIONS.map((promotion) => (
                    <li key={promotion.id}>
                      <Badge>{`${tx(BUILTIN_NAMES[promotion.id]?.[0] ?? promotion.id, BUILTIN_NAMES[promotion.id]?.[1] ?? promotion.id)} · ${promotion.slots.map(slotName).join(', ')}`}</Badge>
                    </li>
                  ))}
                </ul>
              </Group>

              <Group
                title={tx('직접 쓴 홍보', 'Your own promotions')}
                hint={tx(`최대 ${AD_LIMITS.promotions}개. 직접 쓴 홍보는 기본 안내보다 먼저 표시됩니다. 번역되지 않으므로 언어를 지정하거나 비워 두세요(모든 언어에 표시).`, `Up to ${AD_LIMITS.promotions}. Your promotions are shown before the built-in notes. They are not translated: give a language, or leave it empty to show them in every language.`)}
                testId="ads-promotions"
              >
                {draft.promotions.length === 0 ? <EmptyState icon="info" title={tx('직접 쓴 홍보가 없습니다.', 'No promotions of your own yet.')} testId="ads-promotions-empty" /> : null}
                {draft.promotions.map((promotion, index) => {
                  const badLink = !isSafeAdLink(promotion.linkUrl);
                  return (
                    <div key={index} className="flex flex-col gap-3 rounded-skin-md border border-line p-3" data-testid={`ads-promotion-${index}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Switch label={tx('표시', 'Shown')} checked={promotion.enabled} onChange={(enabled) => setPromotion(index, { enabled })} testId={`ads-promotion-${index}-enabled`} />
                        <Button variant="ghost" icon="trash" onClick={() => patch({ promotions: draft.promotions.filter((_, i) => i !== index) })} data-testid={`ads-promotion-${index}-remove`}>
                          {tx('삭제', 'Remove')}
                        </Button>
                      </div>
                      <TextInput label={tx('제목', 'Title')} value={promotion.title} onChange={(title) => setPromotion(index, { title })} maxLength={AD_LIMITS.title} testId={`ads-promotion-${index}-title`} />
                      <TextInput label={tx('설명 (선택)', 'Text (optional)')} value={promotion.body} onChange={(body) => setPromotion(index, { body })} maxLength={AD_LIMITS.body} testId={`ads-promotion-${index}-body`} />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <TextInput
                          label={tx('링크 (선택)', 'Link (optional)')}
                          hint={tx('https:// 로 시작하는 주소 또는 이 사이트의 경로(/ko/tv/)만 쓸 수 있습니다.', 'Only an address that starts with https:// or a path of this site (/en/tv/).')}
                          value={promotion.linkUrl}
                          onChange={(linkUrl) => setPromotion(index, { linkUrl })}
                          maxLength={AD_LIMITS.linkUrl}
                          mono
                          testId={`ads-promotion-${index}-link`}
                        />
                        <TextInput label={tx('링크 버튼 글자 (선택)', 'Link button text (optional)')} value={promotion.linkLabel} onChange={(linkLabel) => setPromotion(index, { linkLabel })} maxLength={AD_LIMITS.linkLabel} testId={`ads-promotion-${index}-link-label`} />
                      </div>
                      {badLink ? (
                        <Notice tone="danger" testId={`ads-promotion-${index}-link-bad`}>
                          {tx('이 링크는 저장할 수 없습니다.', 'This link cannot be saved.')}
                        </Notice>
                      ) : null}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="flex flex-col gap-2">
                          {AD_SLOTS.map((slot) => (
                            <CheckboxRow
                              key={slot}
                              label={slotName(slot)}
                              checked={promotion.slots.includes(slot)}
                              onChange={(on) => setPromotion(index, { slots: AD_SLOTS.filter((entry) => (entry === slot ? on : promotion.slots.includes(entry))) })}
                              testId={`ads-promotion-${index}-slot-${slot}`}
                            />
                          ))}
                        </div>
                        <TextInput
                          label={tx('언어 (선택)', 'Language (optional)')}
                          hint={tx('예: ko, en. 비워 두면 모든 언어에 표시됩니다.', 'For example ko or en. Empty: shown in every language.')}
                          value={promotion.locale}
                          onChange={(locale) => setPromotion(index, { locale: locale.trim() })}
                          maxLength={12}
                          mono
                          testId={`ads-promotion-${index}-locale`}
                        />
                      </div>
                    </div>
                  );
                })}
                <div>
                  <Button
                    icon="plus"
                    disabled={draft.promotions.length >= AD_LIMITS.promotions}
                    onClick={() => patch({ promotions: [...draft.promotions, { id: nextId(draft.promotions), enabled: true, title: '', body: '', linkUrl: '', linkLabel: '', slots: ['home'], locale: '' }] })}
                    data-testid="ads-promotion-add"
                  >
                    {tx('홍보 추가', 'Add a promotion')}
                  </Button>
                </div>
              </Group>

              <Group title={tx('외부 광고 제공자', 'External ad provider')} testId="ads-provider">
                <Notice tone="warning" quiet testId="ads-provider-status" title={tx('연결되지 않음 — 외부 서비스 설정 필요', 'Not connected — external service needed')}>
                  {tx(
                    '이 버전에는 외부 광고 제공자가 포함되어 있지 않습니다. 연결하려면 광고 플랫폼 계정과 승인, 그리고 광고 플랫폼 정책과 YouTube API 정책 확인이 먼저 필요하며, 그 뒤 개발자가 제공자 코드를 추가해야 합니다. 아래 값만 입력해서는 광고가 나오지 않습니다.',
                    'This build contains no external ad provider. Connecting one first needs an account and approval of the ad platform and a check of its policies against the YouTube API policies; then a developer adds the provider code. Filling in the fields below alone does not show any ads.',
                  )}
                </Notice>
                <Facts
                  items={[
                    { label: tx('이 버전에 포함된 제공자', 'Providers in this build'), value: AD_PROVIDERS.length === 0 ? tx('없음', 'None') : AD_PROVIDERS.map((entry) => entry.name).join(', '), testId: 'ads-provider-registry' },
                    {
                      label: tx('현재 상태', 'State'),
                      value: provider.status === 'ready' ? tx('사용 가능', 'Ready') : provider.status === 'none' ? tx('제공자 없음 (자체 홍보만)', 'No provider (house promotions only)') : tx('사용할 수 없음 — 자체 홍보만 표시', 'Unavailable — house promotions only'),
                      testId: 'ads-provider-state',
                    },
                  ]}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextInput label={tx('제공자 이름 (비우면 없음)', 'Provider id (empty: none)')} value={draft.provider.id} onChange={(id) => patch({ provider: { ...draft.provider, id: id.trim() } })} maxLength={AD_LIMITS.providerId} mono testId="ads-provider-id" />
                  <TextInput
                    label={tx('게시자 ID (공개 값)', 'Publisher id (public value)')}
                    hint={tx('페이지에 그대로 노출되는 공개 식별자만 넣으세요. 비밀 키는 넣지 마세요.', 'Only the public identifier that appears in the page. Never a secret key.')}
                    value={draft.provider.clientId}
                    onChange={(clientId) => patch({ provider: { ...draft.provider, clientId: clientId.trim() } })}
                    maxLength={AD_LIMITS.providerClient}
                    mono
                    testId="ads-provider-client"
                  />
                </div>
              </Group>
            </div>
          );
        }}
      </SettingCard>
    </div>
  );
}
