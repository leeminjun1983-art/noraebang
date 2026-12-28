'use client';

import { useState } from 'react';
import type { KeywordProfile, SearchRules, TrustedChannel } from '@gk/search';
import { formatDuration, type Video } from '@gk/shared-types';
import { Badge, Button, EmptyState, Notice, Panel, Spinner } from '@gk/ui';
import { FieldRow, NumberInput, SelectInput, TagListInput, TextInput } from '@/components/fields';
import { Board, LIST_BOX } from '@/components/Board';
import { Facts, Group, Loadable, SectionHeader, useAdminData, type Loaded } from '@/components/Loadable';
import { SettingCard } from '@/components/SettingCard';
import { adminApi } from '@/lib/api';
import { formatDateTime, useAdminLang, useTx, type Tx } from '@/lib/tx';
import { WorkPaste } from './dance/WorkPaste';

/** Same shape as the server's SearchAdminStatus (apps/server/src/services/search.ts). */
interface SearchStatus {
  provider: string;
  configured: boolean;
  state: 'ready' | 'not_configured' | 'quota_exceeded' | 'unknown';
  pausedReason: string | null;
  pausedUntil: string | null;
  unitsToday: number;
  lookupUnitsToday: number;
  dailyUnitBudget: number;
  costPerSearchCall: number;
  cache: { entries: number; ttlHours: number };
}

interface PreviewRow {
  video: Video;
  score: number;
  parts: { tier: number; title: number; artist: number; region: number; verified?: number };
}

interface PreviewResult {
  query: string;
  country: string | null;
  steps: Array<{ purpose: string; query: string; cached: boolean; count: number }>;
  partial: boolean;
  sample: boolean;
  results: PreviewRow[];
}

/** The profile used for every country without one of its own (packages/search/src/profiles.ts). */
const DEFAULT_PROFILE = 'DEFAULT';
const INPUT = 'gk-focusable min-h-11 w-full rounded-skin-md border border-line bg-surface-alt px-3 text-fg placeholder:text-muted';

const KIND_LABELS: Record<Video['kind'], [string, string]> = {
  karaoke: ['노래방 반주', 'Noraebang backing'],
  lyrics: ['가사 영상', 'Lyrics video'],
  official_mv: ['공식 뮤직비디오', 'Official video'],
  other: ['기타', 'Other'],
};

function stateBadge(status: SearchStatus, tx: Tx) {
  if (status.state === 'ready') return <Badge tone="success">{tx('사용 가능', 'Ready')}</Badge>;
  if (status.state === 'quota_exceeded') return <Badge tone="warning">{tx('오늘 한도 소진', 'Daily limit reached')}</Badge>;
  if (status.state === 'not_configured') return <Badge tone="danger">{tx('연결 안 됨', 'Not connected')}</Badge>;
  return <Badge>{tx('알 수 없음', 'Unknown')}</Badge>;
}

/** Provider connection, today's quota use and the result cache. */
function StatusPanel({ state }: { state: Loaded<SearchStatus> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cleared, setCleared] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const clearCache = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const answer = await adminApi<{ removed: number }>('/search/cache/clear', { method: 'POST', body: {} });
      setCleared(answer.removed);
      await state.reload();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  return (
    <Panel
      title={tx('검색 제공자 상태', 'Search provider')}
      testId="search-status"
      actions={
        <Button size="md" variant="ghost" icon="restart" onClick={() => void state.reload()} data-testid="search-status-reload">
          {tx('새로고침', 'Refresh')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <Loadable state={state}>
          {(status) => {
            const left = Math.max(0, Math.floor((status.dailyUnitBudget - status.unitsToday) / Math.max(1, status.costPerSearchCall)));
            const sample = status.provider === 'fixture';
            return (
              <>
                {sample ? (
                  <Notice tone="warning" title={tx('샘플 데이터로 동작 중입니다', 'Running on sample data')} testId="search-status-sample">
                    {tx(
                      '자동 테스트와 개발을 위한 가짜 노래 목록입니다. 실제 YouTube 검색 결과가 아니며 운영 환경에서는 사용할 수 없습니다.',
                      'A made-up song list for automated tests and development. These are not real YouTube results and cannot be used in production.',
                    )}
                  </Notice>
                ) : null}
                {!status.configured ? (
                  <Notice tone="danger" title={tx('검색 제공자가 연결되지 않았습니다 (외부 서비스 설정 필요)', 'The search provider is not connected (external service setup needed)')} testId="search-status-missing">
                    {tx(
                      '서버 환경변수 YOUTUBE_API_KEY 에 YouTube Data API v3 키를 넣고 서버를 다시 시작해야 검색이 동작합니다. 그때까지 사용자는 YouTube 링크로만 곡을 추가할 수 있습니다. 키는 이 화면이나 저장소에 입력하지 않습니다.',
                      'Search works once a YouTube Data API v3 key is set in the server environment variable YOUTUBE_API_KEY and the server is restarted. Until then users can only add songs by YouTube link. The key is never entered on this screen or stored in the repository.',
                    )}
                  </Notice>
                ) : null}
                {status.pausedReason ? (
                  <Notice tone="warning" title={tx('제공자 호출을 잠시 멈췄습니다', 'Provider calls are paused')} testId="search-status-paused">
                    {status.pausedReason === 'quota_exceeded'
                      ? tx('제공자가 할당량 초과를 알려 왔습니다.', 'The provider reported that its quota is used up.')
                      : tx('제공자가 키를 거부했습니다. 키와 API 사용 설정을 확인하세요.', 'The provider rejected the key. Check the key and that the API is enabled.')}{' '}
                    {tx('다시 시도하는 시각', 'Next attempt')}: {formatDateTime(status.pausedUntil, lang)}
                  </Notice>
                ) : null}
                <Facts
                  items={[
                    { label: tx('제공자', 'Provider'), value: sample ? tx('샘플 데이터 (테스트 전용)', 'Sample data (tests only)') : 'YouTube Data API v3', testId: 'search-provider' },
                    { label: tx('상태', 'State'), value: <span data-state={status.state}>{stateBadge(status, tx)}</span>, testId: 'search-state' },
                    { label: tx('오늘 검색에 쓴 할당량', 'Quota used by searches today'), value: `${status.unitsToday.toLocaleString()} / ${status.dailyUnitBudget.toLocaleString()}`, testId: 'search-units' },
                    { label: tx('오늘 조회에 쓴 할당량', 'Quota used by look-ups today'), value: `${status.lookupUnitsToday.toLocaleString()} / ${status.dailyUnitBudget.toLocaleString()}`, testId: 'search-lookup-units' },
                    { label: tx('제공자 호출 1회 비용', 'Cost of one provider call'), value: tx(`${status.costPerSearchCall} 단위`, `${status.costPerSearchCall} units`) },
                    { label: tx('오늘 남은 제공자 호출 (추정)', 'Provider calls left today (estimate)'), value: left.toLocaleString(), testId: 'search-left' },
                    { label: tx('보관 중인 검색 결과', 'Cached answers'), value: tx(`${status.cache.entries}건 · ${status.cache.ttlHours}시간 보관`, `${status.cache.entries} · kept ${status.cache.ttlHours} h`), testId: 'search-cache-entries' },
                  ]}
                />
                <p className="text-sm text-muted">
                  {tx(
                    '새 검색 1건은 제공자 호출 1–2회를 씁니다. 인기곡과 영상 정보를 읽는 조회는 검색과 따로 셉니다. 같은 검색은 보관 기간 동안 할당량을 쓰지 않습니다. 할당량의 하루 기준은 미국 태평양 시간 자정입니다.',
                    'One new search uses 1–2 provider calls. Look-ups (popular songs, video details) are counted apart from searches. A repeated search costs no quota while its answer is cached. The quota day ends at midnight US Pacific time.',
                  )}
                </p>
              </>
            );
          }}
        </Loadable>

        {cleared !== null ? (
          <Notice tone="success" testId="search-cache-cleared">
            {tx(`보관된 검색 결과 ${cleared}건을 삭제했습니다.`, `${cleared} cached answers were removed.`)}
          </Notice>
        ) : null}
        {failure ? <Notice tone="danger">{failure}</Notice> : null}
        {confirm ? (
          <Notice
            tone="warning"
            title={tx('보관된 검색 결과를 모두 삭제할까요?', 'Remove every cached search answer?')}
            testId="search-cache-clear-confirm"
            action={
              <>
                <Button variant="danger" disabled={busy} data-testid="search-cache-clear-yes" onClick={() => void clearCache()}>
                  {tx('삭제', 'Remove')}
                </Button>
                <Button onClick={() => setConfirm(false)}>{tx('취소', 'Cancel')}</Button>
              </>
            }
          >
            {tx('다음 검색부터 제공자를 다시 호출하므로 할당량을 사용합니다.', 'The following searches call the provider again and use quota.')}
          </Notice>
        ) : (
          <div>
            <Button icon="trash" data-testid="search-cache-clear" onClick={() => setConfirm(true)}>
              {tx('검색 결과 캐시 비우기', 'Clear the search cache')}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** Channels whose karaoke videos are preferred: matched by channel id or by a text in the name. */
function TrustedChannelsEditor({
  channels,
  onChange,
  testId = 'rules-trusted',
  addLabel,
}: {
  channels: TrustedChannel[];
  onChange: (next: TrustedChannel[]) => void;
  testId?: string;
  addLabel?: string;
}) {
  const tx = useTx();
  const update = (index: number, patch: Partial<TrustedChannel>) => onChange(channels.map((channel, i) => (i === index ? { ...channel, ...patch } : channel)));
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      {channels.length === 0 ? <p className="text-sm text-muted">{tx('(없음)', '(none)')}</p> : null}
      {channels.map((channel, index) => (
        <div key={index} className="grid items-end gap-2 rounded-skin-md border border-line p-2 sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,10rem)_auto]" data-testid={`${testId}-row`}>
          <SelectInput
            label={tx('찾는 방법', 'Match by')}
            value={channel.match}
            onChange={(match) => update(index, { match })}
            options={[
              { value: 'name', label: tx('채널 이름 포함', 'Channel name contains') },
              { value: 'id', label: tx('채널 ID 일치', 'Exact channel id') },
            ]}
          />
          <TextInput label={tx('값', 'Value')} value={channel.value} onChange={(value) => update(index, { value })} testId={`${testId}-value`} />
          <TextInput
            label={tx('국가 (비우면 전체)', 'Countries (empty = all)')}
            value={channel.countries.join(', ')}
            placeholder="KR, JP"
            onChange={(text) =>
              update(index, {
                countries: text
                  .split(/[,\s]+/)
                  .map((code) => code.trim().toUpperCase())
                  .filter(Boolean),
              })
            }
          />
          <Button variant="ghost" icon="trash" iconOnly aria-label={`${tx('삭제', 'Remove')}: ${channel.value}`} title={tx('삭제', 'Remove')} onClick={() => onChange(channels.filter((_, i) => i !== index))} />
        </div>
      ))}
      <div>
        <Button icon="plus" data-testid={`${testId}-add`} onClick={() => onChange([...channels, { match: 'name', value: '', countries: [] }])}>
          {addLabel ?? tx('신뢰 채널 추가', 'Add a trusted source')}
        </Button>
      </div>
    </div>
  );
}

function RulesForm({ draft, patch }: { draft: SearchRules; patch: (partial: Partial<SearchRules>) => void }) {
  const tx = useTx();
  const weight = (label: string, value: number, onChange: (value: number) => void, testId?: string, hint?: string) => (
    <NumberInput label={label} hint={hint} value={value} min={0} max={1000} onChange={onChange} testId={testId} />
  );
  const kind = (key: Video['kind']) =>
    weight(tx(KIND_LABELS[key][0], KIND_LABELS[key][1]), draft.kindWeights[key], (value) => patch({ kindWeights: { ...draft.kindWeights, [key]: value } }), `rules-weight-${key}`);

  return (
    <div className="flex flex-col gap-4">
      <Group
        title={tx('우선순위 점수', 'Ranking scores')}
        hint={tx(
          '점수 = 영상 유형 + 제목 일치 + 가수 일치 + 지역 적합. 점수가 높은 결과가 먼저 표시됩니다 (0–1000).',
          'Score = video type + title match + artist match + regional fit. Higher scores are listed first (0–1000).',
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {kind('karaoke')}
          {kind('lyrics')}
          {kind('official_mv')}
          {kind('other')}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {weight(tx('제목 일치', 'Title match'), draft.titleMatchWeight, (value) => patch({ titleMatchWeight: value }), 'rules-weight-title')}
          {weight(tx('가수 일치', 'Artist match'), draft.artistMatchWeight, (value) => patch({ artistMatchWeight: value }), 'rules-weight-artist')}
          {weight(tx('지역 적합', 'Regional fit'), draft.regionFitWeight, (value) => patch({ regionFitWeight: value }), 'rules-weight-region')}
        </div>
      </Group>

      <Group
        title={tx('신뢰하는 노래방 채널', 'Trusted noraebang sources')}
        hint={tx(
          '이 채널의 영상은 더 앞에 표시됩니다. 기본 목록은 널리 알려진 채널 이름을 순위 조정에만 쓰는 것이며, 해당 업체와의 제휴나 데이터 연동을 뜻하지 않습니다. 이름 대신 정확한 채널 ID 사용을 권장합니다.',
          'Videos of these channels are listed earlier. The default list uses well-known channel names for ranking only; it implies no partnership or data connection with those companies. Exact channel ids are recommended over names.',
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {weight(
            tx('신뢰 채널 기본 점수', 'Base score of a trusted source'),
            draft.trustedTierWeight,
            (value) => patch({ trustedTierWeight: value }),
            'rules-weight-trusted-tier',
            tx('신뢰 채널의 영상은 유형과 관계없이 최소 이 점수를 받습니다.', 'A video from a trusted source gets at least this score whatever its type.'),
          )}
          {weight(
            tx('신뢰 채널 노래방 영상 가산점', 'Bonus for noraebang videos from a trusted source'),
            draft.trustedBonus,
            (value) => patch({ trustedBonus: value }),
            'rules-weight-trusted-bonus',
          )}
        </div>
        <TrustedChannelsEditor channels={draft.trustedChannels} onChange={(trustedChannels) => patch({ trustedChannels })} />
      </Group>

      <Group
        title={tx('재생이 막혀 있을 가능성이 높은 채널', 'Channels that probably do not play on this site')}
        hint={tx(
          '채널 소유자가 다른 웹사이트에서의 재생을 막아 둔 채널입니다 (예: 노래방 회사 공식 채널). 이 채널의 영상은 "재생이 막혔을 수 있음"으로 표시되어 목록 아래쪽으로 내려갑니다. 재생 허용은 영상마다 따로 정해지므로 재생 버튼은 남겨 두며, 실제로 거부된 영상만 "재생 불가"가 되고 재생된 영상은 표시가 풀립니다. 검색 제공자는 이런 차단을 미리 알려 주지 않으므로, 실제 재생 결과 기록(아래 "재생 결과 기록")과 이 목록으로 판단합니다.',
          'Channels whose owner does not allow playback on other websites (for example the official channels of noraebang companies). Their videos are marked "may not play here" and listed near the end. Embedding is allowed per video, so the play button stays: only a video that was really refused becomes "cannot be played", and one that played loses the mark. The search provider does not report such blocks in advance, so they are known from real playback reports (see "Playback reports" below) and from this list.',
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {weight(
            tx('실제 재생이 확인된 영상 가산점', 'Bonus for videos that were really played'),
            draft.verifiedBonus,
            (value) => patch({ verifiedBonus: value }),
            'rules-weight-verified',
            tx('이 사이트의 플레이어에서 재생에 성공한 영상·채널에 더해집니다.', 'Added for videos and channels that played in this site\u2019s player.'),
          )}
        </div>
        <TrustedChannelsEditor
          channels={draft.blockedChannels}
          onChange={(blockedChannels) => patch({ blockedChannels })}
          testId="rules-blocked"
          addLabel={tx('채널 추가', 'Add a channel')}
        />
      </Group>

      <Group title={tx('제외 규칙', 'Exclusions')} hint={tx('해당하는 영상은 검색 결과와 추천에 나오지 않습니다.', 'Matching videos never appear in results or recommendations.')}>
        <TagListInput
          label={tx('제목에 이 단어가 있으면 제외', 'Exclude titles containing')}
          hint={tx('사용자가 직접 입력한 검색어에 들어 있는 단어는 제외 사유가 되지 않습니다.', 'A word the user typed in the search is never held against a result.')}
          values={draft.excludeKeywords}
          onChange={(excludeKeywords) => patch({ excludeKeywords })}
          testId="rules-exclude-keywords"
        />
        <TagListInput
          label={tx('제외할 채널 (채널 ID 또는 이름 일부)', 'Excluded channels (channel id or part of the name)')}
          values={draft.excludeChannels}
          onChange={(excludeChannels) => patch({ excludeChannels })}
          maxItems={500}
          testId="rules-exclude-channels"
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label={tx('가장 짧은 영상 길이 (초)', 'Shortest video (seconds)')} value={draft.minDurationSec} min={0} max={3600} onChange={(minDurationSec) => patch({ minDurationSec })} testId="rules-min-duration" />
          <NumberInput label={tx('가장 긴 영상 길이 (초)', 'Longest video (seconds)')} value={draft.maxDurationSec} min={60} max={43200} onChange={(maxDurationSec) => patch({ maxDurationSec })} testId="rules-max-duration" />
        </div>
      </Group>

      <Group
        title={tx('제공자 호출·캐시·할당량', 'Provider calls, cache and quota')}
        hint={tx(
          '유튜브는 기본으로 하루에 검색 호출 100번, 그 밖의 조회 10,000단위를 줍니다. 여기서는 검색 호출 1회를 100단위로 셉니다. 새 검색 1건은 호출 1–2회를 씁니다.',
          'By default YouTube allows 100 search calls a day, and 10,000 units for everything else. A search call is counted as 100 units here. One new search uses 1–2 calls.',
        )}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <NumberInput label={tx('사용자에게 보여줄 결과 수', 'Results shown to users')} value={draft.maxResults} min={1} max={50} onChange={(maxResults) => patch({ maxResults })} testId="rules-max-results" />
          <NumberInput label={tx('호출 1회에 요청할 결과 수', 'Results requested per call')} value={draft.providerMaxResults} min={5} max={50} onChange={(providerMaxResults) => patch({ providerMaxResults })} />
          <NumberInput
            label={tx('검색 1건당 최대 호출 수', 'Most calls for one search')}
            hint={tx('호출마다 할당량을 씁니다.', 'Every call uses quota.')}
            value={draft.maxProviderCalls}
            min={1}
            max={4}
            onChange={(maxProviderCalls) => patch({ maxProviderCalls })}
          />
          <NumberInput
            label={tx('추가 호출 기준 (노래방 결과 수)', 'Noraebang results that are enough')}
            hint={tx('노래방 영상이 이보다 적으면 다음 검색어로 한 번 더 찾습니다.', 'With fewer noraebang videos than this, the next planned query is tried.')}
            value={draft.minKaraokeResults}
            min={0}
            max={50}
            onChange={(minKaraokeResults) => patch({ minKaraokeResults })}
          />
          <NumberInput
            label={tx('검색 결과 보관 시간', 'Hours a search answer is kept')}
            hint={tx('최대 720시간(30일): YouTube API 정책상 저장한 데이터는 30일 안에 새로 받거나 지워야 합니다.', 'At most 720 hours (30 days): the YouTube API policy requires stored data to be refreshed or deleted within 30 days.')}
            value={draft.cacheTtlHours}
            min={0}
            max={720}
            onChange={(cacheTtlHours) => patch({ cacheTtlHours })}
            testId="rules-cache-ttl"
          />
          <NumberInput
            label={tx('하루 할당량 한도 (단위)', 'Daily quota budget (units)')}
            hint={tx('검색과 조회에 각각 적용합니다. 검색이 이만큼 쓰면 그날은 더 검색하지 않고 사용자에게 한도 도달을 알립니다.', 'Holds for searches and for look-ups, each on its own. After this many units of searches no more are made that day and users are told the limit was reached.')}
            value={draft.dailyUnitBudget}
            min={0}
            onChange={(dailyUnitBudget) => patch({ dailyUnitBudget })}
            testId="rules-daily-budget"
          />
        </div>
      </Group>
    </div>
  );
}

/** Try a search and see every result with its score, as the saved rules order them. */
function PreviewPanel() {
  const tx = useTx();
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<PreviewResult | null>(null);

  const run = async () => {
    const text = query.trim();
    if (!text) return;
    setBusy(true);
    setFailure(null);
    try {
      const code = country.trim().toUpperCase();
      const params = new URLSearchParams({ q: text });
      if (/^[A-Z]{2}$/.test(code)) params.set('country', code);
      setResult(await adminApi<PreviewResult>(`/search/preview?${params.toString()}`));
    } catch (cause) {
      setResult(null);
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title={tx('순위 미리 보기', 'Ranking preview')} testId="search-preview">
      <div className="flex flex-col gap-4 p-4">
        <p className="text-sm text-muted">
          {tx(
            '저장된 규칙으로 실제 검색을 실행해 결과마다 점수를 보여줍니다. 저장하지 않은 변경은 반영되지 않으며, 보관된 결과가 없으면 할당량을 사용합니다.',
            'Runs a real search with the saved rules and shows the score of every result. Unsaved changes are not included, and quota is used when no cached answer exists.',
          )}
        </p>
        <form
          className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <TextInput label={tx('검색어', 'Search text')} value={query} onChange={setQuery} testId="preview-query" />
          <TextInput label={tx('국가 코드', 'Country code')} value={country} onChange={setCountry} placeholder="KR" testId="preview-country" />
          <Button type="submit" variant="primary" icon="search" disabled={busy || !query.trim()} data-testid="preview-run">
            {tx('미리 보기', 'Preview')}
          </Button>
        </form>

        {busy ? <Spinner label={tx('검색 중…', 'Searching…')} /> : null}
        {failure ? (
          <Notice tone="danger" testId="preview-error">
            {failure}
          </Notice>
        ) : null}

        {result && !busy ? (
          <div className="flex flex-col gap-3" data-testid="preview-result" data-query={result.query} data-country={result.country ?? ''}>
            <ul className="flex flex-col gap-1 text-sm text-muted" data-testid="preview-steps">
              {result.steps.map((step, index) => (
                <li key={index}>
                  {tx('제공자에 보낸 검색어', 'Sent to the provider')}: <span className="font-mono text-fg">{step.query}</span> → {tx(`영상 ${step.count}개`, `${step.count} videos`)}{' '}
                  {step.cached ? <Badge>{tx('보관된 결과', 'Cached')}</Badge> : <Badge tone="warning">{tx('할당량 사용', 'Used quota')}</Badge>}
                </li>
              ))}
            </ul>
            {result.partial ? <Notice tone="warning">{tx('일부 호출이 생략되었거나 실패했습니다. 결과가 더 있을 수 있습니다.', 'A planned call was skipped or failed, so more results may exist.')}</Notice> : null}
            {result.results.length === 0 ? (
              <EmptyState icon="search" title={tx('결과가 없습니다', 'No results')} testId="preview-empty" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-start text-sm" data-testid="preview-table">
                  <thead className="text-muted">
                    <tr className="border-b border-line">
                      <th className="p-2 text-end font-semibold">#</th>
                      <th className="p-2 text-start font-semibold">{tx('영상', 'Video')}</th>
                      <th className="p-2 text-start font-semibold">{tx('유형', 'Type')}</th>
                      <th className="p-2 text-end font-semibold">{tx('점수', 'Score')}</th>
                      <th className="p-2 text-end font-semibold">{tx('유형', 'Type')}</th>
                      <th className="p-2 text-end font-semibold">{tx('제목', 'Title')}</th>
                      <th className="p-2 text-end font-semibold">{tx('가수', 'Artist')}</th>
                      <th className="p-2 text-end font-semibold">{tx('지역', 'Region')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.results.map((row, index) => (
                      <tr key={row.video.videoId} className="border-b border-line last:border-b-0" data-testid="preview-row" data-video-id={row.video.videoId} data-kind={row.video.kind}>
                        <td className="p-2 text-end tabular-nums text-muted">{index + 1}</td>
                        <td className="p-2">
                          <p className="font-semibold" data-testid="preview-title">
                            {row.video.title}
                          </p>
                          <p className="text-muted">
                            {row.video.channelTitle}
                            {row.video.durationSec ? ` · ${formatDuration(row.video.durationSec)}` : ''}
                          </p>
                        </td>
                        <td className="p-2">
                          <span className="inline-flex flex-wrap gap-1">
                            <Badge tone={row.video.kind === 'karaoke' ? 'primary' : 'neutral'}>{tx(KIND_LABELS[row.video.kind][0], KIND_LABELS[row.video.kind][1])}</Badge>
                            {row.video.trusted ? <Badge tone="success">{tx('신뢰 채널', 'Trusted')}</Badge> : null}
                            {row.video.playback === 'blocked' ? <Badge tone="danger">{tx('재생 불가', 'Does not play')}</Badge> : null}
                            {row.video.playback === 'suspect' ? <Badge tone="warning">{tx('막혔을 수 있음', 'May not play')}</Badge> : null}
                            {row.video.playback === 'ok' ? <Badge tone="success">{tx('재생 확인', 'Played')}</Badge> : null}
                          </span>
                        </td>
                        <td className="p-2 text-end font-bold tabular-nums" data-testid="preview-score">
                          {row.score}
                        </td>
                        <td className="p-2 text-end tabular-nums">{row.parts.tier}</td>
                        <td className="p-2 text-end tabular-nums">{row.parts.title}</td>
                        <td className="p-2 text-end tabular-nums">{row.parts.artist}</td>
                        <td className="p-2 text-end tabular-nums">{row.parts.region}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function countryName(code: string, lang: string, tx: Tx): string {
  if (code === DEFAULT_PROFILE) return tx('기본 (프로필이 없는 모든 국가)', 'Default (every country without a profile)');
  try {
    const name = new Intl.DisplayNames([lang], { type: 'region' }).of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/** Per-country keywords: one profile is edited at a time. */
function ProfilesForm({ profiles, onChange }: { profiles: KeywordProfile[]; onChange: (next: KeywordProfile[]) => void }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [selected, setSelected] = useState(DEFAULT_PROFILE);
  const [newCountry, setNewCountry] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const current = profiles.find((profile) => profile.country === selected) ?? profiles[0];
  const update = (patch: Partial<KeywordProfile>) => {
    if (!current) return;
    onChange(profiles.map((profile) => (profile.country === current.country ? { ...profile, ...patch } : profile)));
  };

  const add = () => {
    const code = newCountry.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) {
      setAddError(tx('KR처럼 두 글자 국가 코드를 입력하세요.', 'Enter a 2-letter country code such as KR.'));
      return;
    }
    if (profiles.some((profile) => profile.country === code)) {
      setAddError(tx('이미 있는 국가입니다.', 'This country already has a profile.'));
      setSelected(code);
      return;
    }
    const base = profiles.find((profile) => profile.country === DEFAULT_PROFILE);
    onChange([...profiles, { country: code, karaoke: base ? [...base.karaoke] : ['karaoke'], brands: [], lyrics: base ? [...base.lyrics] : [], quickSearches: [] }]);
    setSelected(code);
    setNewCountry('');
    setAddError(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-end gap-3 lg:grid-cols-2">
        <SelectInput
          label={tx('편집할 국가', 'Country to edit')}
          hint={tx(`프로필 ${profiles.length}개`, `${profiles.length} profiles`)}
          value={current?.country ?? ''}
          onChange={setSelected}
          testId="profiles-country"
          options={profiles.map((profile) => ({ value: profile.country, label: countryName(profile.country, lang, tx) }))}
        />
        <FieldRow label={tx('국가 프로필 추가', 'Add a country profile')} hint={addError ?? tx('기본 프로필의 키워드로 시작합니다.', 'Starts with the keywords of the default profile.')}>
          <div className="flex gap-2">
            <input
              type="text"
              className={INPUT}
              value={newCountry}
              maxLength={2}
              placeholder="NL"
              aria-label={tx('국가 코드', 'Country code')}
              data-testid="profiles-new-country"
              onChange={(event) => {
                setNewCountry(event.target.value);
                setAddError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  add();
                }
              }}
            />
            <Button icon="plus" onClick={add} data-testid="profiles-add">
              {tx('추가', 'Add')}
            </Button>
          </div>
        </FieldRow>
      </div>

      {current ? (
        <Group title={countryName(current.country, lang, tx)}>
          <div data-testid="profile-editor" data-country={current.country} className="flex flex-col gap-4">
            <TagListInput
              label={tx('노래방·반주 키워드', 'Noraebang / backing-track keywords')}
              hint={tx(
                '맨 앞 단어가 검색어 뒤에 붙고, 모든 단어가 노래방 영상 판별에 쓰입니다. 순서를 바꾸려면 지우고 다시 추가하세요. 최소 1개.',
                'The first word is added to the search text and every word is used to recognise noraebang videos. To change the order, remove and add again. At least one.',
              )}
              values={current.karaoke}
              onChange={(karaoke) => update({ karaoke })}
              maxItems={10}
              testId="profile-karaoke"
            />
            <TagListInput
              label={tx('브랜드 키워드', 'Brand keywords')}
              hint={tx(
                '브랜드명은 검색·순위 조정을 위한 키워드일 뿐입니다. 이 서비스는 해당 업체의 데이터베이스와 연결되어 있지 않습니다.',
                "Brand names are keywords for searching and ranking only. This service is not connected to those companies' databases.",
              )}
              values={current.brands}
              onChange={(brands) => update({ brands })}
              maxItems={10}
              testId="profile-brands"
            />
            <TagListInput label={tx('가사 영상 키워드', 'Lyrics-video keywords')} values={current.lyrics} onChange={(lyrics) => update({ lyrics })} maxItems={10} testId="profile-lyrics" />
            <TagListInput
              label={tx('첫 화면 빠른 검색', 'Quick searches on the start screen')}
              values={current.quickSearches}
              onChange={(quickSearches) => update({ quickSearches })}
              maxItems={12}
              testId="profile-quick"
            />
            {current.country !== DEFAULT_PROFILE ? (
              <div>
                <Button
                  variant="ghost"
                  icon="trash"
                  data-testid="profile-remove"
                  onClick={() => {
                    onChange(profiles.filter((profile) => profile.country !== current.country));
                    setSelected(DEFAULT_PROFILE);
                  }}
                >
                  {tx('이 국가 프로필 삭제 (기본 프로필 사용)', 'Remove this profile (use the default)')}
                </Button>
              </div>
            ) : null}
          </div>
        </Group>
      ) : null}
    </div>
  );
}

/** §4 + §17 검색 설정: 제공자 상태, 우선순위·제외 규칙, 국가별 키워드, 순위 미리 보기. */
/** Same shape as the server's PlaybackAdminView (apps/server/src/services/playback.ts). */
interface PlaybackView {
  videos: Array<{
    videoId: string;
    channelId: string;
    country: string;
    okCount: number;
    blockedCount: number;
    lastOkAt: number | null;
    lastBlockedAt: number | null;
    lastCode: string;
    blockedReporters: number;
    status: 'ok' | 'suspect' | 'blocked' | null;
  }>;
  channels: Array<{ channelId: string; country: string; status: 'ok' | 'blocked'; okVideos: number; blockedVideos: number }>;
  blockedTtlDays: number;
  okTtlDays: number;
}

/** What the players of real visitors reported: which videos / channels played and which were refused. */
function PlaybackPanel({ state }: { state: Loaded<PlaybackView> }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const clear = async (videoId?: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await adminApi<{ removed: number }>('/playback/clear', { method: 'POST', body: videoId ? { videoId } : {} });
      await state.reload();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const badge = (status: 'ok' | 'suspect' | 'blocked' | null) =>
    status === 'blocked' ? <Badge tone="danger">{tx('재생 불가', 'Does not play')}</Badge> : status === 'suspect' ? <Badge tone="warning">{tx('신고 1명 (확정 전)', 'One report (not confirmed)')}</Badge> : status === 'ok' ? <Badge tone="success">{tx('재생 확인', 'Played')}</Badge> : <Badge>{tx('기간 지남', 'Expired')}</Badge>;

  return (
    <Panel
      title={tx('재생 결과 기록', 'Playback reports')}
      testId="playback-reports"
      actions={
        <Button size="md" variant="ghost" icon="restart" onClick={() => void state.reload()} data-testid="playback-reload">
          {tx('새로고침', 'Refresh')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <Loadable state={state}>
          {(view) => (
            <>
              <p className="text-sm text-muted">
                {tx(
                  `방문자의 플레이어가 알려 준 실제 재생 결과입니다. 영상 ID·채널 ID·국가·횟수만 저장하며 방문자 정보는 저장하지 않습니다. "재생 불가"는 ${view.blockedTtlDays}일, "재생 확인"은 ${view.okTtlDays}일 동안 검색 순위에 반영된 뒤 자동으로 만료됩니다. 한 채널에서 2개 이상의 영상이 거부되고 재생된 영상이 없으면 그 채널의 다른 영상을 "막혔을 수 있음"으로 표시해 아래로 내립니다(재생 버튼은 유지).`,
                  `Real playback results reported by visitors’ players. Only video id, channel id, country and counters are stored, nothing about the visitor. "Does not play" counts for ${view.blockedTtlDays} days and "Played" for ${view.okTtlDays} days in the ranking, then expires. Once two or more videos of a channel were refused and none played, its other videos are marked "may not play" and listed lower (the play button stays).`,
                )}
              </p>
              {failure ? <Notice tone="danger">{failure}</Notice> : null}
              {view.videos.length === 0 ? (
                <EmptyState icon="play" title={tx('아직 기록이 없습니다', 'No reports yet')} testId="playback-empty" />
              ) : (
                <>
                  {view.channels.length > 0 ? (
                    <div className={`overflow-x-auto ${LIST_BOX}`}>
                      <table className="w-full min-w-[28rem] text-sm" data-testid="playback-channels">
                        <thead>
                          <tr className="border-b border-line text-start text-muted">
                            <th className="p-2 text-start">{tx('채널 ID', 'Channel id')}</th>
                            <th className="p-2 text-start">{tx('국가', 'Country')}</th>
                            <th className="p-2 text-start">{tx('상태', 'Status')}</th>
                            <th className="p-2 text-end">{tx('재생된 영상', 'Played videos')}</th>
                            <th className="p-2 text-end">{tx('거부된 영상', 'Refused videos')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {view.channels.map((channel) => (
                            <tr key={`${channel.country}|${channel.channelId}`} className="border-b border-line" data-testid="playback-channel-row">
                              <td className="break-all p-2 font-mono text-xs">{channel.channelId}</td>
                              <td className="p-2">{channel.country || '—'}</td>
                              <td className="p-2">{channel.status === 'blocked' ? <Badge tone="warning">{tx('막혔을 수 있음 (추정)', 'May not play (guess)')}</Badge> : badge(channel.status)}</td>
                              <td className="p-2 text-end tabular-nums">{channel.okVideos}</td>
                              <td className="p-2 text-end tabular-nums">{channel.blockedVideos}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                  <div className={`overflow-x-auto ${LIST_BOX}`}>
                    <table className="w-full min-w-[40rem] text-sm" data-testid="playback-videos">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="p-2 text-start">{tx('영상 ID', 'Video id')}</th>
                          <th className="p-2 text-start">{tx('국가', 'Country')}</th>
                          <th className="p-2 text-start">{tx('상태', 'Status')}</th>
                          <th className="p-2 text-end">{tx('재생', 'Played')}</th>
                          <th className="p-2 text-end">{tx('거부', 'Refused')}</th>
                          <th className="p-2 text-start">{tx('마지막 보고', 'Last report')}</th>
                          <th className="p-2" />
                        </tr>
                      </thead>
                      <tbody>
                        {view.videos.map((video) => {
                          const last = Math.max(video.lastOkAt ?? 0, video.lastBlockedAt ?? 0);
                          return (
                            <tr key={`${video.country}|${video.videoId}`} className="border-b border-line" data-testid="playback-video-row" data-status={video.status ?? 'expired'}>
                              <td className="p-2 font-mono text-xs">
                                <a className="underline" href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`} target="_blank" rel="noreferrer noopener">
                                  {video.videoId}
                                </a>
                              </td>
                              <td className="p-2">{video.country || '—'}</td>
                              <td className="p-2">
                                <span className="inline-flex flex-wrap items-center gap-1">
                                  {badge(video.status)}
                                  {(video.status === 'blocked' || video.status === 'suspect') && video.lastCode ? <span className="text-xs text-muted">{video.lastCode}</span> : null}
                                </span>
                              </td>
                              <td className="p-2 text-end tabular-nums">{video.okCount}</td>
                              <td className="p-2 text-end tabular-nums">{video.blockedCount}</td>
                              <td className="p-2">{last ? formatDateTime(new Date(last).toISOString(), lang) : '—'}</td>
                              <td className="p-2 text-end">
                                <Button
                                  variant="ghost"
                                  icon="trash"
                                  iconOnly
                                  disabled={busy}
                                  aria-label={`${tx('기록 지우기', 'Forget')}: ${video.videoId}`}
                                  title={tx('기록 지우기', 'Forget')}
                                  data-testid="playback-video-clear"
                                  onClick={() => void clear(video.videoId)}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {confirm ? (
                      <>
                        <span className="text-sm">{tx('모든 재생 결과 기록을 지울까요?', 'Forget every playback report?')}</span>
                        <Button variant="danger" disabled={busy} onClick={() => void clear()} data-testid="playback-clear-confirm">
                          {tx('모두 지우기', 'Forget all')}
                        </Button>
                        <Button variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
                          {tx('취소', 'Cancel')}
                        </Button>
                      </>
                    ) : (
                      <Button icon="trash" onClick={() => setConfirm(true)} data-testid="playback-clear">
                        {tx('기록 모두 지우기', 'Forget all reports')}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </Loadable>
      </div>
    </Panel>
  );
}

/** Same shape as SuggestService.adminView (apps/server/src/services/suggest.ts). */
interface TermsView {
  total: number;
  minCount: number;
  ttlDays: number;
  terms: Array<{ text: string; count: number; offered: boolean }>;
}

/** Searches remembered for the suggestions shown while typing. */
function TermsPanel({ state }: { state: Loaded<TermsView> }) {
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const clear = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await adminApi<{ removed: number }>('/search/terms/clear', { method: 'POST', body: {} });
      await state.reload();
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  return (
    <Panel title={tx('추천 검색어 기록', 'Remembered searches (suggestions)')} testId="search-terms">
      <div className="flex flex-col gap-3 p-4">
        <Loadable state={state}>
          {(view) => (
            <>
              <p className="text-sm text-muted">
                {tx(
                  `결과가 있었던 검색어를 글자와 횟수만 저장합니다 (누가 검색했는지는 저장하지 않음). 같은 검색어가 ${view.minCount}번 이상 검색된 뒤에만 다른 방문자에게 추천으로 보이고, ${view.ttlDays}일 동안 다시 검색되지 않으면 삭제됩니다. 입력 중에는 YouTube에 묻지 않으므로 할당량을 쓰지 않습니다.`,
                  `Searches that found something are stored as text and a counter only (not who searched). A text is offered to other visitors only after it was searched ${view.minCount} times, and is removed when it is not searched again for ${view.ttlDays} days. Nothing is asked from YouTube while typing, so no quota is used.`,
                )}
              </p>
              <Facts items={[{ label: tx('저장된 검색어', 'Stored searches'), value: view.total.toLocaleString(), testId: 'search-terms-total' }]} />
              {view.terms.length > 0 ? (
                <ul className={`flex flex-wrap gap-2 ${LIST_BOX}`} data-testid="search-terms-list">
                  {view.terms.map((term) => (
                    <li key={term.text} className="rounded-skin-md border border-line px-2 py-1 text-sm" data-testid="search-term" data-offered={term.offered ? 'true' : 'false'}>
                      <span dir="auto">{term.text}</span> <span className="tabular-nums text-muted">×{term.count}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {failure ? <Notice tone="danger">{failure}</Notice> : null}
              {view.total > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {confirm ? (
                    <>
                      <span className="text-sm">{tx('저장된 검색어를 모두 지울까요?', 'Forget every stored search?')}</span>
                      <Button variant="danger" disabled={busy} onClick={() => void clear()} data-testid="search-terms-clear-yes">
                        {tx('모두 지우기', 'Forget all')}
                      </Button>
                      <Button variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
                        {tx('취소', 'Cancel')}
                      </Button>
                    </>
                  ) : (
                    <Button icon="trash" onClick={() => setConfirm(true)} data-testid="search-terms-clear">
                      {tx('검색어 기록 지우기', 'Forget stored searches')}
                    </Button>
                  )}
                </div>
              ) : null}
            </>
          )}
        </Loadable>
      </div>
    </Panel>
  );
}

export function SearchSection() {
  const tx = useTx();
  const status = useAdminData<SearchStatus>('/search/status');
  const playback = useAdminData<PlaybackView>('/playback');
  const terms = useAdminData<TermsView>('/search/terms');
  const refused = playback.data?.videos.filter((video) => video.status === 'blocked').length ?? 0;
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title={tx('노래 검색', 'Song search')}
        description={tx(
          '검색 제공자의 상태와 결과의 우선순위·제외 규칙, 국가별 검색 키워드를 관리합니다. 저장하면 다음 검색부터 바로 적용됩니다.',
          'Provider status, the ranking and exclusion rules of results, and the per-country search keywords. Saved changes apply from the next search.',
        )}
      />
      <WorkPaste elsewhere />
      <Board
        cards={[
          {
            id: 'status',
            title: tx('유튜브 검색 상태', 'YouTube search'),
            value: status.data ? stateBadge(status.data, tx) : '—',
            detail: status.data ? tx(`오늘 ${status.data.unitsToday.toLocaleString()} / ${status.data.dailyUnitBudget.toLocaleString()} 사용`, `${status.data.unitsToday.toLocaleString()} / ${status.data.dailyUnitBudget.toLocaleString()} used today`) : undefined,
            content: <StatusPanel state={status} />,
          },
          {
            id: 'playback',
            title: tx('재생 결과 기록', 'Playback reports'),
            value: playback.data ? tx(`${playback.data.videos.length}개`, `${playback.data.videos.length}`) : '—',
            detail: tx(`재생 불가 ${refused}개`, `${refused} do not play`),
            tone: refused > 0 ? 'warning' : undefined,
            content: <PlaybackPanel state={playback} />,
          },
          {
            id: 'terms',
            title: tx('추천 검색어', 'Suggestions'),
            value: terms.data ? tx(`${terms.data.total.toLocaleString()}개`, terms.data.total.toLocaleString()) : '—',
            detail: tx('손님이 많이 찾은 말', 'What visitors search for'),
            content: <TermsPanel state={terms} />,
          },
          {
            id: 'rules',
            title: tx('순서·제외 규칙', 'Order and exclusions'),
            value: tx('설정', 'Settings'),
            detail: tx('무엇이 먼저 나올지', 'What comes first'),
            content: <SettingCard settingKey="search.rules">{({ draft, patch }) => <RulesForm draft={draft} patch={patch} />}</SettingCard>,
          },
          { id: 'preview', title: tx('순위 미리 보기', 'Ranking preview'), value: tx('해 보기', 'Try'), detail: tx('검색 결과 순서 확인', 'See the order of results'), content: <PreviewPanel /> },
          {
            id: 'profiles',
            title: tx('국가별 키워드', 'Keywords by country'),
            value: tx('설정', 'Settings'),
            detail: tx('노래방·가사 영상 찾는 말', 'Words that find karaoke videos'),
            content: <SettingCard settingKey="search.keywordProfiles">{({ draft, patch }) => <ProfilesForm profiles={draft.profiles} onChange={(profiles) => patch({ profiles })} />}</SettingCard>,
          },
        ]}
      />
    </div>
  );
}
