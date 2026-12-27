'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, EmptyState, Notice, Panel, Spinner } from '@gk/ui';
import type { PlayTestOutcome } from '@gk/youtube-player';
import { ConfirmButton, NumberInput } from '@/components/fields';
import { Board, LIST_BOX } from '@/components/Board';
import { SettingCard } from '@/components/SettingCard';
import { Help, Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { adminApi } from '@/lib/api';
import { nextBatch } from '@/lib/review-batch';
import { formatDateTime, useAdminLang, useTx, type AdminLang } from '@/lib/tx';
import { usePlayRunner } from '@/lib/usePlayRunner';
import { KY_CHANNEL, parsePlayTestSource } from './PlayTest';

interface Counts {
  total: number;
  verified: number;
  unverified: number;
  refused: number;
  newToday: number;
  songs: number;
  noStandard: number;
  standardUnverified: number;
}

type Version = 'standard' | 'no_melody' | 'chorus' | 'male_key' | 'female_key';
const VERSION_NAMES: Record<Version, [string, string]> = {
  standard: ['일반', 'Standard'],
  no_melody: ['멜로디 제거', 'No melody'],
  chorus: ['코러스', 'Chorus'],
  male_key: ['남자 키', 'Male key'],
  female_key: ['여자 키', 'Female key'],
};

/** Songs and their ordinary versions: versions of one song count as one song. */
function SongLine({ counts }: { counts: Counts }) {
  const tx = useTx();
  return (
    <p className="text-sm text-muted" data-testid="review-songs" data-songs={counts.songs} data-no-standard={counts.noStandard} data-standard-unverified={counts.standardUnverified}>
      {tx(`곡 ${counts.songs}개 (버전 포함 영상 ${counts.total}개)`, `${counts.songs} songs (${counts.total} videos with all versions)`)}
      {counts.standardUnverified > 0 ? tx(` · 일반 반주 미검수 ${counts.standardUnverified}개`, ` · ${counts.standardUnverified} standard versions unverified`) : ''}
      {counts.noStandard > 0 ? tx(` · 일반 반주가 목록에 없는 곡 ${counts.noStandard}개`, ` · ${counts.noStandard} songs without a listed standard version`) : ''}
    </p>
  );
}

interface Pace {
  dailyMax: number;
  gapSeconds: number;
  doneToday: number;
  remaining: number;
  /** When the maximum is reached: when one more video may be reviewed again. */
  resumeAt?: number | null;
}

/** What an unattended run waits for: a place under the day's maximum, or the next part of the channels. */
type Waiting = { reason: 'cap' | 'next' | 'budget'; until: number };
/** How long a run waits before asking again for the next part of the channels. */
const NEXT_CHUNK_RETRY_MS = 30 * 60 * 1000;
/** Longest single wait: the day's maximum is asked again at least this often. */
const CAP_POLL_MS = 10 * 60 * 1000;

export interface ReviewPayload {
  provider: { configured: boolean; sample: boolean };
  pace: Pace;
  lastRunAt: number | null;
  totals: Counts;
  countries: Array<Counts & { country: string; channels: number }>;
  channels: Array<Counts & { channelId: string; title: string; country: string; gone: number; notSongs: number; lastSyncedAt: number | null; lastError: string; warning: boolean; backlogPending: boolean; listed?: number; end?: boolean }>;
  candidates: Array<{ channelId: string; country: string; okVideos: number }>;
}

interface QueuePayload {
  country: string;
  total: number;
  videos: Array<{ videoId: string; title: string; channelId: string; channelTitle: string; durationSec: number | null; addedAt: number; isNew: boolean; version: Version; chartRank?: number | null }>;
  chart?: ChartPayload | null;
}

/** D-177: the popularity chart the queue follows, with how far the review of each song is. */
interface ChartPayload {
  source: string;
  fetchedAt: number;
  failed: boolean;
  songs: Array<{ rank: number; title: string; artist: string; state: 'verified' | 'unverified' | 'refused' | 'missing' }>;
}

/** The flag of a country as two regional-indicator characters (shown as letters where a system has no flag pictures). */
export function flagOf(country: string): string {
  const code = country.toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)) : '';
}

export function countryName(country: string, lang: AdminLang): string {
  try {
    return new Intl.DisplayNames([lang], { type: 'region' }).of(country.toUpperCase()) ?? country;
  } catch {
    return country;
  }
}

/** Flag, name and code of a country — the name is always written out, the flag is decoration. */
export function CountryLabel({ country, lang }: { country: string; lang: AdminLang }) {
  return (
    <span className="inline-flex items-center gap-1.5" data-testid="country-label" data-country={country}>
      <span aria-hidden="true">{flagOf(country)}</span>
      <span>{countryName(country, lang)}</span>
      <span className="text-xs text-muted">{country}</span>
    </span>
  );
}

const percent = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

/** Verified / unverified / refused as one bar, with the numbers next to it. */
export function ReviewBar({ counts }: { counts: Counts }) {
  const tx = useTx();
  const width = (value: number) => `${counts.total > 0 ? (value / counts.total) * 100 : 0}%`;
  return (
    <div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-skin-pill bg-surface-alt" role="img" aria-label={tx(`검수율 ${percent(counts.verified, counts.total)}%`, `${percent(counts.verified, counts.total)}% verified`)}>
        <span className="bg-success" style={{ width: width(counts.verified) }} />
        <span className="bg-warning" style={{ width: width(counts.unverified) }} />
        <span className="bg-danger" style={{ width: width(counts.refused) }} />
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
        <span>
          <span className="text-success">●</span> {tx('검수 완료', 'Verified')} <b className="tabular-nums" data-testid="review-verified">{counts.verified}</b>
        </span>
        <span>
          <span className="text-warning">●</span> {tx('미검수', 'Unverified')} <b className="tabular-nums" data-testid="review-unverified">{counts.unverified}</b>
        </span>
        <span>
          <span className="text-danger">●</span> {tx('거부', 'Refused')} <b className="tabular-nums" data-testid="review-refused">{counts.refused}</b>
        </span>
      </p>
    </div>
  );
}

const SYNC_ERRORS: Record<string, [string, string]> = {
  budget: ['오늘 할당량 예산을 다 써서 읽지 못함', 'not read: today’s quota budget is used up'],
  paused: ['검색 제공자가 잠시 멈춰 있어 읽지 못함', 'not read: the search provider is paused'],
  not_configured: ['검색 제공자가 연결되지 않음', 'the search provider is not connected'],
  channel_not_found: ['채널을 찾을 수 없음', 'channel not found'],
};

/** The device's country as far as the browser tells (the region of its language setting). */
function deviceCountry(): string {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    return region && /^[A-Z]{2}$/.test(region) ? region : '';
  } catch {
    return '';
  }
}

/**
 * Review engine. Registered channels are read once a day for new uploads; a video counts as
 * verified in a country once a real player there played it — a visitor's, or this device through
 * the queue below. Nothing is ever shown as verified without that.
 */
export function ReviewSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const state = useAdminData<ReviewPayload>('/review');
  // Today's YouTube quota, shown next to the button that spends it.
  const quota = useAdminData<{ unitsToday: number; dailyUnitBudget: number; configured: boolean }>('/search/status');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await work());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
      await Promise.all([state.reload(), quota.reload()]);
    }
  };

  const run = () =>
    act(async () => {
      const result = await adminApi<{ channels: number; newVideos: number }>('/review/run', { method: 'POST' });
      return tx(`채널 ${result.channels}개를 읽었고 새 영상 ${result.newVideos}곡을 찾았습니다.`, `${result.channels} channels read, ${result.newVideos} new videos found.`);
    });

  // After registering: the back catalog (up to 5,000 of the newest videos) is read by a run of its own.
  const readBacklog = () => {
    adminApi('/review/run', { method: 'POST' }).then(
      () => void state.reload(),
      () => undefined, // it goes on at the server; the hourly run picks it up otherwise
    );
  };

  return (
    <div>
      <SectionHeader
        title={tx('노래방영상검수', 'Karaoke video review')}
        description={tx(
          '등록한 채널의 새 영상을 하루 한 번 YouTube 공식 API로 가져오고, 나라별로 실제 플레이어에서 재생된 것만 "검수 완료"로 올립니다. 검수 완료 영상이 검색에서 먼저 나오고, 미검수는 뒤로, 거부된 것은 맨 끝으로 갑니다.',
          'New uploads of the registered channels are read once a day through the official YouTube API. A video is “verified” for a country only after a real player there played it. Verified videos come first in search, unverified ones after them, refused ones last.',
        )}
        actions={
          <Button icon="restart" onClick={() => void run()} disabled={busy} data-testid="review-run">
            {tx('지금 새 영상 가져오기', 'Read new uploads now')}
          </Button>
        }
      />
      {message ? (
        <Notice tone="success" className="mb-4" testId="review-message">
          {message}
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="danger" className="mb-4" testId="review-error">
          {error}
        </Notice>
      ) : null}
      <Loadable state={state}>
        {(data) => (
          <div className="flex flex-col gap-4">
            {data.provider.sample ? (
              <Notice tone="warning" testId="review-sample">
                {tx('샘플 데이터입니다. 실제 YouTube 채널이 아닙니다.', 'Sample data — not real YouTube channels.')}
              </Notice>
            ) : null}
            {!data.provider.configured ? <Notice tone="warning">{tx('검색 제공자(YouTube Data API)가 연결되지 않아 새 영상을 가져올 수 없습니다.', 'The search provider (YouTube Data API) is not connected: new uploads cannot be read.')}</Notice> : null}

            <Board
              key={data.countries.length === 0 ? 'empty' : 'ready'}
              initial={data.countries.length === 0 ? 'channels' : 'queue'}
              cards={[
                {
                  id: 'queue',
                  title: tx('검수함', 'Review queue'),
                  value: tx(`미검수 ${data.totals.unverified.toLocaleString()}곡`, `${data.totals.unverified.toLocaleString()} to review`),
                  detail: tx(`오늘 새 영상 ${data.totals.newToday}곡`, `${data.totals.newToday} new today`),
                  tone: data.totals.unverified > 0 ? 'warning' : 'success',
                  content: <ReviewQueue data={data} lang={lang} onRecorded={() => void state.reload()} />,
                },
                {
                  id: 'countries',
                  title: tx('나라별 현황', 'By country'),
                  value: `${percent(data.totals.verified, data.totals.total)}%`,
                  detail: data.countries.map((entry) => `${countryName(entry.country, lang)} ${percent(entry.verified, entry.total)}%`).join(' · ') || tx('아직 없음', 'none yet'),
                  content: (
                    <>
                      <ReviewToday data={data} />
                      <CountryCards data={data} lang={lang} />
                    </>
                  ),
                },
                {
                  id: 'channels',
                  title: tx('채널 등록부', 'Channels'),
                  value: tx(`${data.channels.length}개`, `${data.channels.length}`),
                  detail: data.channels.some((channel) => channel.warning || channel.lastError) ? tx('확인할 채널 있음', 'One needs a look') : data.candidates.length > 0 ? tx(`등록 후보 ${data.candidates.length}개`, `${data.candidates.length} candidates`) : tx('등록·빼기', 'Add or remove'),
                  tone: data.channels.some((channel) => channel.warning || channel.lastError) ? 'danger' : undefined,
                  content: (
                    <>
                      <Channels data={data} lang={lang} busy={busy} act={act} onRegistered={readBacklog} />
                      <Candidates data={data} lang={lang} />
                    </>
                  ),
                },
                {
                  id: 'pace',
                  title: tx('검수 속도', 'Pace'),
                  value: tx('설정', 'Settings'),
                  detail: tx('하루 곡 수·쉬는 시간', 'Videos a day, pauses'),
                  content: <PaceCard />,
                },
                {
                  id: 'cost',
                  title: tx('유튜브 사용량', 'YouTube quota'),
                  value: quota.data?.configured ? `${Math.round((quota.data.unitsToday / Math.max(1, quota.data.dailyUnitBudget)) * 100)}%` : '—',
                  detail: quota.data?.configured ? `${quota.data.unitsToday.toLocaleString()} / ${quota.data.dailyUnitBudget.toLocaleString()}` : tx('연결 안 됨', 'not connected'),
                  content: (
                  <p className="rounded-skin-md border border-line bg-surface p-4 text-sm text-muted" data-testid="review-run-cost">
                    {tx(
                      '"지금 새 영상 가져오기"를 누를 때마다 YouTube 사용량이 듭니다: 채널당 약 3단위, 등록된 영상 다시 확인에 최대 약 20단위, 그리고 최신 5,000곡을 아직 다 가져오지 못한 채널은 한 번에 최대 3개까지 채널당 약 200단위(남은 사용량이 300단위 이상일 때만). 하루 한 번은 자동으로 실행되므로 보통은 누를 필요가 없습니다.',
                      '“Read new uploads now” spends YouTube quota each time: about 3 units per channel, up to about 20 units to look listed videos up again, and about 200 units for each channel (up to 3 at a time) whose newest 5,000 videos are not read yet (only while at least 300 units are left). It also runs by itself once a day, so pressing it is rarely needed.',
                    )}
                    {quota.data?.configured ? (
                      <span className="ms-1 font-semibold text-fg" data-testid="review-quota" data-used={quota.data.unitsToday} data-budget={quota.data.dailyUnitBudget}>
                        {tx(`오늘 사용 ${quota.data.unitsToday.toLocaleString()} / ${quota.data.dailyUnitBudget.toLocaleString()}단위.`, `Used today: ${quota.data.unitsToday.toLocaleString()} of ${quota.data.dailyUnitBudget.toLocaleString()} units.`)}
                      </span>
                    ) : null}
                  </p>
                  ),
                },
              ]}
            />
          </div>
        )}
      </Loadable>
    </div>
  );
}

/** "Today": what came in and what is waiting. Also shown on the first page of the dashboard. */
export function ReviewToday({ data }: { data: ReviewPayload }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  if (data.channels.length === 0) return null;
  return (
    <Notice tone={data.totals.unverified > 0 ? 'info' : 'success'} title={tx('오늘의 검수', 'Review today')} testId="review-today">
      <span data-testid="review-today-text" data-new={data.totals.newToday} data-unverified={data.totals.unverified}>
        {tx(
          `새 영상 ${data.totals.newToday}곡 · 미검수 ${data.totals.unverified}곡 · 검수 완료 ${data.totals.verified}곡 (전체 ${data.totals.total}곡, 검수율 ${percent(data.totals.verified, data.totals.total)}%)`,
          `${data.totals.newToday} new · ${data.totals.unverified} unverified · ${data.totals.verified} verified (${data.totals.total} in all, ${percent(data.totals.verified, data.totals.total)}% verified)`,
        )}
      </span>
      <span className="mt-1 block text-xs text-muted">
        {tx('마지막 수집', 'Last run')}: {data.lastRunAt ? formatDateTime(data.lastRunAt, lang) : tx('서버 시작 후 아직 없음', 'none since the server started')}
      </span>
    </Notice>
  );
}

function CountryCards({ data, lang }: { data: ReviewPayload; lang: AdminLang }) {
  const tx = useTx();
  if (data.countries.length === 0) {
    return <EmptyState icon="globe" title={tx('등록된 채널이 없습니다', 'No channels registered')} body={tx('아래에서 채널을 등록하면 나라별 검수 현황이 여기에 나옵니다.', 'Register a channel below and the review state per country appears here.')} testId="review-empty" />;
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="review-countries">
      {data.countries.map((entry) => (
        <Panel key={entry.country} testId="review-country">
          <div className="flex flex-col gap-2 p-4" data-country={entry.country}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-bold">
                <CountryLabel country={entry.country} lang={lang} />
              </h2>
              <span className="text-sm text-muted">
                {tx(`채널 ${entry.channels}개 · ${entry.total}곡`, `${entry.channels} channels · ${entry.total} videos`)}
              </span>
            </div>
            <p className="font-display text-2xl font-bold tabular-nums" data-testid="review-rate">
              {percent(entry.verified, entry.total)}%<span className="ms-2 text-sm font-normal text-muted">{tx('검수율', 'verified')}</span>
            </p>
            <ReviewBar counts={entry} />
            <SongLine counts={entry} />
            {entry.newToday > 0 ? <Badge tone="primary">{tx(`오늘 새 영상 ${entry.newToday}곡`, `${entry.newToday} new today`)}</Badge> : null}
          </div>
        </Panel>
      ))}
    </div>
  );
}

/** Pace of the queue: the operator's to choose, within fixed bounds. */
function PaceCard() {
  const tx = useTx();
  return (
    <SettingCard settingKey="review.config">
      {({ draft, patch }) => (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <NumberInput
              label={tx('하루 최대 검수 곡 수', 'Videos reviewed per day at most')}
              hint={tx('24시간 동안 검수함이 틀어 볼 수 있는 곡 수 (100~10,000). 넘으면 서버가 더 받지 않습니다.', 'Videos the queue may play within 24 hours (100–10,000). The server takes no more than that.')}
              value={draft.dailyMax}
              min={100}
              max={10000}
              testId="review-pace-daily"
              onChange={(dailyMax) => patch({ dailyMax })}
            />
            <NumberInput
              label={tx('곡 사이 쉬는 시간 (초)', 'Pause between two videos (seconds)')}
              hint={tx('한 곡을 확인한 뒤 다음 곡을 틀기까지 (1~30초)', 'After one video, before the next starts (1–30 s)')}
              value={draft.gapSeconds}
              min={1}
              max={30}
              testId="review-pace-gap"
              onChange={(gapSeconds) => patch({ gapSeconds })}
            />
          </div>
          <Notice tone="warning">
            {tx(
              '수치를 올릴수록 짧은 재생이 한 기기에서 많이 일어납니다. YouTube가 어느 정도까지 허용하는지는 공개된 기준이 없어 알 수 없습니다. 재생 거부가 갑자기 늘면 멈추고 수치를 낮추세요.',
              'Higher numbers mean many short plays from one device. YouTube publishes no threshold for that, so how much is tolerated is not known. If refusals suddenly increase, stop and lower the numbers.',
            )}
          </Notice>
        </div>
      )}
    </SettingCard>
  );
}

const QUEUE_BATCH = 100;
/** The most the server lists in one answer. */
const QUEUE_PAGE = 200;

const CHART_STATES: Record<ChartPayload['songs'][number]['state'], { tone: 'success' | 'primary' | 'danger' | 'neutral'; text: [string, string] }> = {
  verified: { tone: 'success', text: ['검수 완료', 'Verified'] },
  unverified: { tone: 'primary', text: ['미검수', 'Unverified'] },
  refused: { tone: 'danger', text: ['거부', 'Refused'] },
  missing: { tone: 'neutral', text: ['등록 채널에 없음', 'Not in the channels'] },
};

/** The popularity chart of the country and how much of it is reviewed. */
function ChartProgress({ chart, lang }: { chart: ChartPayload; lang: AdminLang }) {
  const tx = useTx();
  const count = (state: ChartPayload['songs'][number]['state']) => chart.songs.filter((song) => song.state === state).length;
  return (
    <details className="rounded-skin-md border border-line bg-surface-alt" data-testid="review-chart" data-source={chart.source}>
      <summary className="gk-focusable flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
        <span className="font-semibold">{tx(`인기차트 ${chart.songs.length}곡 (${chart.source})`, `Popularity chart, ${chart.songs.length} songs (${chart.source})`)}</span>
        <span data-testid="review-chart-counts">
          {tx(
            `검수 완료 ${count('verified')} · 미검수 ${count('unverified')} · 거부 ${count('refused')} · 등록 채널에 없음 ${count('missing')}`,
            `${count('verified')} verified · ${count('unverified')} unverified · ${count('refused')} refused · ${count('missing')} not in the channels`,
          )}
        </span>
        <span className="text-xs text-muted">
          {tx(`${formatDateTime(chart.fetchedAt, lang)}에 읽음`, `Read ${formatDateTime(chart.fetchedAt, lang)}`)}
          {chart.failed ? tx(' · 새로 읽지 못해 마지막 순위입니다', ' · could not be read again, this is the last one') : ''}
        </span>
        <span className="underline underline-offset-4">{tx('순위 보기', 'Show the ranking')}</span>
      </summary>
      <ol className={`flex flex-col divide-y divide-line border-t border-line px-3 ${LIST_BOX}`}>
        {chart.songs.map((song) => (
          <li key={song.rank} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="review-chart-song" data-state={song.state}>
            <span className="min-w-0 break-words">
              <span className="me-2 font-semibold tabular-nums">{song.rank}</span>
              {song.title} <span className="text-muted">{song.artist}</span>
            </span>
            <Badge tone={CHART_STATES[song.state].tone} className="shrink-0">{tx(...CHART_STATES[song.state].text)}</Badge>
          </li>
        ))}
      </ol>
    </details>
  );
}

/** The review queue: unverified videos of one country, played on this device, batch after batch. */
function ReviewQueue({ data, lang, onRecorded }: { data: ReviewPayload; lang: AdminLang; onRecorded: () => void }) {
  const tx = useTx();
  const countries = useMemo(() => data.countries.map((entry) => entry.country), [data.countries]);
  const [country, setCountry] = useState('');
  const [queue, setQueue] = useState<QueuePayload | null>(null);
  /** The list of this country: still loading, loaded, or failed (then the count is unknown, not 0). */
  const [queueStatus, setQueueStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [results, setResults] = useState<Record<string, PlayTestOutcome>>({});
  /** Loading the list failed (cleared by the next successful load). */
  const [error, setError] = useState<string | null>(null);
  /** Storing a result failed (kept until the operator starts again: some results were not stored). */
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Only the newest request may change the list: a late answer for another country is dropped. */
  const loadSeq = useRef(0);
  const [pace, setPace] = useState<Pace>(data.pace);
  const [sessionDone, setSessionDone] = useState(0);
  const [noVerdict, setNoVerdict] = useState(0);
  /** Videos without a verdict in this session: they stay in the queue and are passed over. */
  const skipped = useRef(new Set<string>());
  /** The operator started a run and has not stopped it: the next batch follows by itself. */
  const auto = useRef(false);
  const capReached = useRef(false);
  const stopRunner = useRef<() => void>(() => undefined);

  useEffect(() => setPace(data.pace), [data.pace]);

  useEffect(() => {
    if (country && countries.includes(country)) return;
    const here = deviceCountry();
    setCountry(countries.includes(here) ? here : (countries[0] ?? ''));
  }, [countries, country]);

  /**
   * The list of a country. `leaveOut`: videos this run already passed over ("no verdict") — they
   * are skipped by id, not by counting from the top, because new uploads join the list at its top.
   */
  const load = useCallback(async (where: string, leaveOut: ReadonlySet<string> = new Set()): Promise<QueuePayload | null> => {
    if (!where) return null;
    const mine = ++loadSeq.current;
    setQueueStatus('loading');
    try {
      const next = await nextBatch((offset, limit) => adminApi<QueuePayload>(`/review/queue?country=${where}&limit=${limit}&offset=${offset}`), leaveOut, QUEUE_BATCH, QUEUE_PAGE);
      if (mine !== loadSeq.current) return null;
      setQueue(next);
      setResults({});
      setError(null);
      setQueueStatus('ready');
      return next;
    } catch (cause) {
      if (mine !== loadSeq.current) return null;
      setError(cause instanceof Error ? cause.message : String(cause));
      setQueueStatus('error');
      return null;
    }
  }, []);
  useEffect(() => {
    skipped.current.clear();
    setNoVerdict(0);
    // Another country: the numbers of the previous one are not shown while this one loads.
    setQueue(null);
    void load(country);
  }, [country, load]);

  const videos = useMemo(() => queue?.videos ?? [], [queue]);
  /** Results sent and not answered yet: the next batch is asked for only once they are stored. */
  const saving = useRef(new Set<Promise<unknown>>());
  const onResult = useCallback(
    (videoId: string, outcome: PlayTestOutcome) => {
      setResults((previous) => ({ ...previous, [videoId]: outcome }));
      // "No verdict" proves nothing: the video stays in the queue.
      if (outcome.verdict === 'unknown') {
        skipped.current.add(videoId);
        setNoVerdict(skipped.current.size);
        return;
      }
      const saved = adminApi<{ stored: number; pace: Pace }>('/review/results', { method: 'POST', body: { country, results: [{ videoId, verdict: outcome.verdict === 'played' ? 'verified' : 'refused', code: outcome.ytCode !== null ? `YT_${outcome.ytCode}` : '' }] } }).then(
        (answer) => {
          setPace(answer.pace);
          setSessionDone((count) => count + answer.stored);
          // The day's maximum is reached: the server takes no more, the run ends here.
          if (answer.pace.remaining <= 0) {
            capReached.current = true;
            stopRunner.current();
          }
        },
        (cause: unknown) => setSaveError(cause instanceof Error ? cause.message : String(cause)),
      );
      saving.current.add(saved);
      void saved.finally(() => saving.current.delete(saved));
    },
    [country],
  );
  const runner = usePlayRunner({ videos, isDone: (videoId) => !!results[videoId], onResult, locale: lang, gapMs: pace.gapSeconds * 1000 });
  stopRunner.current = runner.stop;
  const tested = Object.keys(results).length;
  const left = videos.length - tested;
  const wasRunning = runner.running;
  // Between two batches the player is idle while the next batch loads, or while the run waits for
  // the day's maximum or the next part of the channels: the run is still on, so "Stop" stays on
  // screen (stopping then means nothing more is started).
  const [continuing, setContinuing] = useState(false);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  /** Every channel of the country is listed to its end and nothing is left to review. */
  const [finished, setFinished] = useState(false);
  const active = runner.running || continuing;
  /** Ends a wait at once (the operator pressed "Stop"). */
  const wakeUp = useRef<() => void>(() => undefined);
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, Math.max(0, ms));
      wakeUp.current = () => {
        window.clearTimeout(timer);
        resolve();
      };
    });

  /**
   * After a batch: the next one, until the operator stops. When the day's maximum is reached the
   * run waits until a place opens (results older than 24 hours no longer count) and goes on; when
   * nothing is left, the next older part of the channels is listed (5,000 videos each) and the run
   * goes on with it — so a device can be left on its own.
   */
  const carryOn = async () => {
    setContinuing(true);
    try {
      while (auto.current) {
        if (capReached.current) {
          const fresh = await adminApi<ReviewPayload>('/review').catch(() => null);
          if (!auto.current) break;
          if (fresh) setPace(fresh.pace);
          if (fresh && fresh.pace.remaining > 0) {
            capReached.current = false;
            setWaiting(null);
            continue;
          }
          const until = fresh?.pace.resumeAt ?? Date.now() + CAP_POLL_MS;
          setWaiting({ reason: 'cap', until });
          await sleep(Math.min(Math.max(until - Date.now(), 30_000), CAP_POLL_MS));
          continue;
        }
        // A result still on its way would leave its video in the list: it would be played again.
        await Promise.allSettled([...saving.current]);
        if (!auto.current) break;
        const next = await load(country, skipped.current);
        if (!auto.current) break;
        if (next && next.videos.length > 0) {
          setWaiting(null);
          runner.start();
          return;
        }
        if (next) {
          // Nothing left here: the next older part of the channels (videos already listed are not added again).
          const chunk = await adminApi<{ added: number; state: 'added' | 'end' | 'waiting' | 'budget' | 'failed' }>('/review/next-chunk', {
            method: 'POST',
            body: { country, skipped: skipped.current.size },
          }).catch(() => null);
          if (!auto.current) break;
          if (chunk?.state === 'added') {
            onRecorded();
            continue;
          }
          if (chunk?.state === 'end') {
            setFinished(true);
            break;
          }
          setWaiting({ reason: chunk?.state === 'budget' ? 'budget' : 'next', until: Date.now() + NEXT_CHUNK_RETRY_MS });
        } else {
          // The list could not be loaded (the server restarts, the network is away): try again later.
          setWaiting({ reason: 'next', until: Date.now() + NEXT_CHUNK_RETRY_MS });
        }
        await sleep(NEXT_CHUNK_RETRY_MS);
      }
      const stoppedHere = !auto.current;
      auto.current = false;
      setWaiting(null);
      if (!stoppedHere) await load(country);
      onRecorded();
    } finally {
      setContinuing(false);
    }
  };

  useEffect(() => {
    if (wasRunning) return;
    if (!auto.current) {
      // Stopped by the operator: the numbers above are read again.
      if (tested > 0) onRecorded();
      return;
    }
    void carryOn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wasRunning]);

  // Leaving the page ends the run: nothing goes on unseen in the background.
  useEffect(
    () => () => {
      auto.current = false;
      wakeUp.current();
    },
    [],
  );

  // The screen stays on while a run waits too (between videos the player keeps it on itself).
  useEffect(() => {
    if (!waiting) return;
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    const ask = () => {
      if (gone || document.visibilityState !== 'visible') return;
      wakeLock?.request('screen').then(
        (value) => {
          if (gone) void value.release().catch(() => undefined);
          else lock = value;
        },
        () => undefined,
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release().catch(() => undefined);
    };
  }, [waiting]);

  const start = () => {
    setSaveError(null);
    setFinished(false);
    auto.current = true;
    capReached.current = pace.remaining <= 0;
    // Nothing to play right now (the day's maximum, or the list is through): the run waits and goes on by itself.
    if (capReached.current || left === 0) void carryOn();
    else runner.start();
  };
  const stop = () => {
    auto.current = false;
    runner.stop();
    wakeUp.current();
    setWaiting(null);
  };

  // The video being played stays in sight inside the list; the page itself does not move.
  const listBox = useRef<HTMLUListElement | null>(null);
  useEffect(() => {
    const box = listBox.current;
    const row = runner.currentId ? box?.querySelector<HTMLElement>(`[data-video="${CSS.escape(runner.currentId)}"]`) : null;
    if (box && row) box.scrollTop = row.offsetTop - box.clientHeight / 3;
  }, [runner.currentId]);

  if (countries.length === 0) return <EmptyState icon="globe" title={tx('등록된 채널이 없습니다', 'No channels registered')} body={tx('"채널 등록부"에서 채널을 먼저 등록하세요.', 'Register a channel under "Channels" first.')} />;
  return (
    <Panel title={tx('검수함 — 이 기기에서 틀어 보기', 'Review queue — play on this device')} testId="review-queue">
      <div className="flex flex-col gap-3 p-4">
        <Help>
          {tx(
            '미검수 영상을 이 기기의 YouTube 공식 플레이어로 한 곡씩 몇 초만 틀어 보고 결과를 기록합니다. 결과는 아래에서 고른 나라의 검수로 기록되므로, 이 기기가 지금 실제로 있는 나라를 고르세요. 다른 나라는 그 나라 손님이 재생하면 자동으로 검수됩니다.',
            'Plays unverified videos one by one for a few seconds in the official YouTube player on this device and records the result. It is recorded for the country chosen below, so choose the country this device is really in. Other countries are verified automatically when visitors there play the videos.',
          )}
        </Help>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span>{tx('이 기기가 있는 나라', 'Country of this device')}</span>
            <select className="gk-focusable min-h-11 rounded-skin-md border border-line bg-surface-alt px-2 text-fg" value={country} onChange={(event) => setCountry(event.target.value)} disabled={active} data-testid="review-queue-country">
              {countries.map((code) => (
                <option key={code} value={code}>
                  {flagOf(code)} {countryName(code, lang)} ({code})
                </option>
              ))}
            </select>
          </label>
          <span className="text-sm" data-testid="review-queue-total" data-total={queueStatus === 'error' && !queue ? '' : (queue?.total ?? 0)} data-status={queueStatus}>
            {queueStatus === 'loading' && !queue ? (
              <Spinner label={tx('미검수 목록을 불러오는 중…', 'Loading the unverified videos…')} />
            ) : queueStatus === 'error' && !queue ? (
              tx('미검수 곡 수를 알 수 없음', 'Number of unverified videos unknown')
            ) : (
              <>
                {tx(`미검수 ${queue?.total ?? 0}곡`, `${queue?.total ?? 0} unverified`)}
                {queue && queue.total > videos.length ? tx(` (한 번에 ${videos.length}곡씩 이어서)`, ` (${videos.length} at a time, one batch after another)`) : ''}
              </>
            )}
          </span>
        </div>
        <p className="text-xs text-muted">
          {tx('순서: 인기차트에 있는 곡을 순위대로 먼저, 그다음 나머지 곡. 각각 일반 반주부터, 그다음 멜로디 제거·코러스·남자 키·여자 키. 차트에 없는 곡은 새 영상부터.', 'Order: the songs of the popularity chart by rank, then all others. In both, the standard version first, then no melody, chorus, male key, female key; songs outside the chart: new uploads first.')}
        </p>
        {queue?.chart ? <ChartProgress chart={queue.chart} lang={lang} /> : null}
        <p className="text-sm" data-testid="review-queue-pace" data-done={pace.doneToday} data-max={pace.dailyMax} data-session={sessionDone}>
          {tx(
            `오늘 검수 ${pace.doneToday} / 하루 최대 ${pace.dailyMax}곡 · 곡 사이 ${pace.gapSeconds}초 · 이번에 ${sessionDone}곡`,
            `Reviewed today ${pace.doneToday} / ${pace.dailyMax} at most · ${pace.gapSeconds} s between videos · ${sessionDone} in this run`,
          )}
          {noVerdict > 0 ? tx(` · 판정 불가 ${noVerdict}곡은 남겨 둠`, ` · ${noVerdict} without a verdict left in the queue`) : ''}
        </p>
        {pace.remaining <= 0 ? (
          <Notice tone="warning" testId="review-queue-cap">
            {tx(
              '오늘 하루 최대 곡 수를 다 채웠습니다. "검수 시작"을 눌러 두면 자리가 생기는 대로(24시간 전 검수분부터) 자동으로 이어서 합니다. 한도는 아래 "검수 속도"에서 바꿀 수 있습니다.',
              'Today’s maximum is reached. Press “Start reviewing” and the run goes on by itself as soon as places open (as results become 24 hours old). The maximum can be changed under “Review queue pace” below.',
            )}
          </Notice>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {active ? (
            <Button onClick={stop} data-testid="review-queue-stop">
              {tx('멈춤', 'Stop')}
            </Button>
          ) : (
            <Button variant="primary" icon="play" onClick={start} disabled={queueStatus !== 'ready' || finished} data-testid="review-queue-start">
              {tested > 0 && left > 0 ? tx('이어서 검수', 'Continue') : tx('검수 시작', 'Start reviewing')}
            </Button>
          )}
          <Button onClick={() => void load(country)} disabled={active} data-testid="review-queue-reload">
            {tx('목록 새로 고침', 'Reload the list')}
          </Button>
        </div>
        {error ? (
          <Notice
            tone="danger"
            title={queueStatus === 'error' ? tx('미검수 목록을 불러오지 못했습니다', 'Could not load the unverified videos') : undefined}
            testId="review-queue-error"
            action={
              queueStatus === 'error' && !active ? (
                <Button onClick={() => void load(country)} data-testid="review-queue-retry">
                  {tx('다시 시도', 'Try again')}
                </Button>
              ) : undefined
            }
          >
            {error}
          </Notice>
        ) : null}
        {saveError ? (
          <Notice tone="danger" title={tx('일부 결과를 저장하지 못했습니다', 'Some results were not stored')} testId="review-queue-save-error">
            {tx('저장되지 않은 영상은 미검수로 남아 다음에 다시 틀어 봅니다.', 'Videos whose result was not stored stay unverified and are played again next time.')} ({saveError})
          </Notice>
        ) : null}
        {active ? (
          <Notice tone="info" testId="review-queue-running">
            {tx(
              '검수 중입니다. 멈춤을 누를 때까지 이어서 진행합니다. 미검수 곡이 없어지면 채널의 다음 5,000곡(이미 목록에 있는 곡은 빼고)을 가져와 이어 가고, 하루 최대에 닿으면 자리가 생길 때까지 기다렸다가 이어 갑니다. 화면을 켜 두고 이 화면을 벗어나지 마세요. PC 절전 모드는 꺼 두세요. YouTube 광고가 나오면 그대로 두세요.',
              'Reviewing — it goes on until you stop it. When nothing is unverified, the next 5,000 videos of the channels (without those already listed) are fetched; at the day’s maximum it waits for places to open and goes on. Keep the screen on and stay on this page; turn off sleep mode. If YouTube shows an ad, leave it as it is.',
            )}
          </Notice>
        ) : null}
        {waiting ? (
          <div data-testid="review-queue-waiting" data-reason={waiting.reason}>
            <Notice tone="warning">
              {waiting.reason === 'cap'
                ? tx(`하루 최대에 닿아 기다리는 중입니다. ${formatDateTime(waiting.until, lang)}쯤 자동으로 이어서 합니다.`, `Waiting: the day’s maximum is reached. It goes on by itself around ${formatDateTime(waiting.until, lang)}.`)
                : waiting.reason === 'budget'
                  ? tx(`오늘 YouTube 사용량이 모자라 다음 곡 목록을 아직 못 가져왔습니다. ${formatDateTime(waiting.until, lang)}에 다시 시도합니다.`, `Waiting: not enough YouTube quota left today to fetch the next videos. Trying again at ${formatDateTime(waiting.until, lang)}.`)
                  : tx(`다음 곡 목록을 기다리는 중입니다. ${formatDateTime(waiting.until, lang)}에 다시 확인합니다.`, `Waiting for the next videos. Checking again at ${formatDateTime(waiting.until, lang)}.`)}
            </Notice>
          </div>
        ) : null}
        {finished ? (
          <Notice tone="success" testId="review-queue-finished">
            {tx('이 나라 채널에서 더 가져올 영상이 없고(채널 끝, 또는 YouTube가 주는 목록의 끝), 남은 미검수 곡도 없습니다. 새 영상은 하루 한 번 자동으로 들어옵니다.', 'There is nothing more to fetch from this country’s channels (the end of the channel, or of what YouTube lists) and nothing is left to review. New uploads come in once a day by themselves.')}
          </Notice>
        ) : null}
        {runner.held ? (
          <Notice tone="warning" testId="review-queue-held">
            {tx('잠시 멈췄습니다. 영상 화면이 절반 이상 보이고 이 탭이 앞에 있어야 다음 곡을 틉니다.', 'Waiting: the next video starts only while more than half of the player is on screen and this tab is in front.')}
          </Notice>
        ) : null}
        {runner.needTap ? (
          <Notice
            tone="warning"
            testId="review-queue-tap"
            action={
              <Button variant="primary" onClick={runner.play} data-testid="review-queue-tap-play">
                {tx('재생', 'Play')}
              </Button>
            }
          >
            {tx('브라우저가 자동 재생을 막았습니다. 아래 영상 화면을 한 번 눌러 재생해 주세요.', 'The browser did not start playback by itself. Tap the video below once to play it.')}
          </Notice>
        ) : null}
        {/* The official player, unmodified and fully visible (at least 200 × 200 px). */}
        <div className={runner.running ? 'aspect-video min-h-[200px] w-full max-w-2xl overflow-hidden rounded-skin-md bg-black' : 'hidden'} data-testid="review-queue-player" data-video={runner.currentId ?? ''}>
          <div ref={runner.container} className="h-full w-full" />
        </div>
        {videos.length > 0 ? (
          <ul ref={listBox} className={`relative flex flex-col divide-y divide-line ${LIST_BOX}`} data-testid="review-queue-list">
            {videos.map((video) => {
              const outcome = results[video.videoId];
              return (
                <li key={video.videoId} className={`flex items-start justify-between gap-3 py-2 ${video.videoId === runner.currentId ? 'bg-surface-alt' : ''}`} data-testid="review-queue-item" data-video={video.videoId} data-verdict={outcome?.verdict ?? 'none'}>
                  <span className="min-w-0 text-sm">
                    <span className="break-words">{video.title}</span>
                    <Badge tone={video.version === 'standard' ? 'success' : 'neutral'} className="ms-2" data-testid="review-queue-version" data-version={video.version}>
                      {tx(...(VERSION_NAMES[video.version] ?? VERSION_NAMES.standard))}
                    </Badge>
                    {video.chartRank ? <Badge tone="warning" className="ms-2" data-testid="review-queue-chart-rank">{tx(`차트 ${video.chartRank}위`, `Chart no. ${video.chartRank}`)}</Badge> : null}
                    {video.isNew ? <Badge tone="primary" className="ms-2">{tx('새 영상', 'New')}</Badge> : null}
                    <span className="block text-xs text-muted">{video.channelTitle}</span>
                  </span>
                  <span className="shrink-0">
                    {outcome ? (
                      <Badge tone={outcome.verdict === 'played' ? 'success' : outcome.verdict === 'refused' ? 'danger' : 'warning'}>
                        {outcome.verdict === 'played' ? tx('검수 완료', 'Verified') : outcome.verdict === 'refused' ? `${tx('거부', 'Refused')}${outcome.ytCode !== null ? ` ${outcome.ytCode}` : ''}` : tx('판정 불가', 'No verdict')}
                      </Badge>
                    ) : video.videoId === runner.currentId ? (
                      <Badge tone="primary">{tx('재생 중…', 'Playing…')}</Badge>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : queueStatus === 'ready' ? (
          // Only a list that really came back empty says so: loading or failing is not "nothing to review".
          <p className="text-sm text-muted" data-testid="review-queue-empty">
            {tx('이 나라에는 미검수 영상이 없습니다.', 'No unverified videos for this country.')}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

function Channels({ data, lang, busy, act, onRegistered }: { data: ReviewPayload; lang: AdminLang; busy: boolean; act: (work: () => Promise<string | null>) => Promise<void>; onRegistered: () => void }) {
  const tx = useTx();
  const [source, setSource] = useState('');
  const [country, setCountry] = useState('KR');
  const code = country.trim().toUpperCase();
  const valid = /^[A-Z]{2}$/.test(code);

  const add = () =>
    act(async () => {
      const parsed = parsePlayTestSource(source);
      if (!parsed) throw new Error(tx('채널 ID(UC로 시작) 또는 그 채널 영상의 주소를 넣어 주세요.', 'Enter a channel id (starts with UC) or the address of one of the channel’s videos.'));
      const answer = await adminApi<{ channel: { title: string; channelId: string } }>('/review/channels', { method: 'POST', body: { ...parsed, country: code } });
      setSource('');
      onRegistered();
      return tx(
        `"${answer.channel.title || answer.channel.channelId}" 채널을 등록했습니다. 최신 200곡은 바로 올라왔고, 최신 5,000곡까지는 지금 이어서 가져오는 중입니다(1~2분).`,
        `Channel “${answer.channel.title || answer.channel.channelId}” registered. The newest 200 videos are listed; the newest 5,000 are being read now (1–2 minutes).`,
      );
    });
  const remove = (channelId: string) =>
    act(async () => {
      await adminApi(`/review/channels/${channelId}`, { method: 'DELETE' });
      return tx('채널을 등록부에서 뺐습니다.', 'Channel removed.');
    });

  return (
    <Panel title={tx('채널 등록부', 'Registered channels')} testId="review-channels">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 basis-64 flex-col gap-1 text-sm">
            <span className="font-semibold">{tx('채널 ID 또는 그 채널 영상의 주소', 'Channel id, or the address of one of its videos')}</span>
            <input className="gk-focusable min-h-11 rounded-skin-md border border-line bg-surface-alt px-3 font-mono text-base text-fg" value={source} onChange={(event) => setSource(event.target.value)} spellCheck={false} autoComplete="off" data-testid="review-channel-source" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{tx('나라 (2글자)', 'Country (2 letters)')}</span>
            <span className="flex items-center gap-2">
              <input className="gk-focusable min-h-11 w-20 rounded-skin-md border border-line bg-surface-alt px-3 font-mono text-base uppercase text-fg" value={country} maxLength={2} onChange={(event) => setCountry(event.target.value)} data-testid="review-channel-country" />
              <span className="text-sm" data-testid="review-channel-country-name">
                {valid ? `${flagOf(code)} ${countryName(code, lang)}` : tx('예: KR, JP, US', 'e.g. KR, JP, US')}
              </span>
            </span>
          </label>
          <Button variant="primary" icon="plus" onClick={() => void add()} disabled={busy || !source.trim() || !valid} data-testid="review-channel-add">
            {tx('등록', 'Register')}
          </Button>
        </div>
        <div>
          <Button
            size="sm"
            onClick={() => {
              setSource(KY_CHANNEL);
              setCountry('KR');
            }}
            data-testid="review-preset-ky"
          >
            {tx('금영 노래방 공식 채널 채우기', 'Fill in: Kumyoung official channel')}
          </Button>
        </div>
        <p className="text-sm text-muted">
          {tx(
            '등록하면 최신 영상 200개를 바로, 이어서 최신 5,000개까지 가져옵니다(한 번만, 할당량 약 200단위). 이후 하루 한 번 새 영상을 확인합니다(채널당 하루 약 3단위). 무료 서버는 쉬는 동안 돌지 않으므로 그날 처음 접속할 때 실행됩니다.',
            'Registering lists the newest 200 videos at once and then up to the newest 5,000 (once, about 200 quota units). After that new uploads are checked once a day (about 3 units per channel and day). A free server does not run while it sleeps, so the run happens at the first visit of the day.',
          )}
        </p>
        {data.channels.length > 0 ? (
          <ul className="flex flex-col divide-y divide-line">
            {data.channels.map((channel) => (
              <li key={channel.channelId} className="flex flex-col gap-2 py-3" data-testid="review-channel" data-channel={channel.channelId}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      <span className="break-words">{channel.title || channel.channelId}</span>
                      {channel.warning ? <Badge tone="danger" className="ms-2">{tx('주의: 거부가 많음', 'Warning: many refused')}</Badge> : null}
                      {channel.backlogPending ? <Badge tone="warning" className="ms-2" data-testid="review-channel-backlog">{tx('최신 5,000곡 가져오기 대기 중', 'Newest 5,000 still to be read')}</Badge> : null}
                    </p>
                    <p className="text-sm text-muted">
                      <CountryLabel country={channel.country} lang={lang} /> · {tx(`${channel.total}곡`, `${channel.total} videos`)}
                      {channel.newToday > 0 ? ` · ${tx(`오늘 새 영상 ${channel.newToday}곡`, `${channel.newToday} new today`)}` : ''}
                      {channel.end
                        ? ` · ${tx('더 가져올 영상 없음 (채널 끝, 또는 YouTube가 주는 목록의 끝)', 'nothing more to fetch (the end of the channel, or of what YouTube lists)')}`
                        : !channel.backlogPending && channel.listed
                          ? ` · ${tx(`최신 ${channel.listed.toLocaleString()}곡까지 가져옴 (검수가 끝나면 다음 5,000곡)`, `newest ${channel.listed.toLocaleString()} listed (the next 5,000 once these are reviewed)`)}`
                          : ''}
                      {channel.gone > 0 ? ` · ${tx(`삭제·비공개 ${channel.gone}곡 제외`, `${channel.gone} removed or private left out`)}` : ''}
                      {channel.notSongs > 0 ? ` · ${tx(`노래가 아닌 영상(홍보·이벤트·쇼츠) ${channel.notSongs}개 제외`, `${channel.notSongs} videos that are not songs (announcements, contests, shorts) left out`)}` : ''}
                    </p>
                    <p className="text-xs text-muted">
                      {tx('마지막 수집', 'Last read')}: {formatDateTime(channel.lastSyncedAt, lang)}
                      {channel.lastError ? <span className="ms-2 text-danger" data-testid="review-channel-error">{tx(SYNC_ERRORS[channel.lastError]?.[0] ?? `읽기 실패 (${channel.lastError})`, SYNC_ERRORS[channel.lastError]?.[1] ?? `reading failed (${channel.lastError})`)}</span> : null}
                    </p>
                  </div>
                  <ConfirmButton label={tx('빼기', 'Remove')} confirmLabel={tx('등록부에서 빼기', 'Remove from the list')} onConfirm={() => void remove(channel.channelId)} disabled={busy} testId="review-channel-remove" />
                </div>
                <ReviewBar counts={channel} />
                <SongLine counts={channel} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}

function Candidates({ data, lang }: { data: ReviewPayload; lang: AdminLang }) {
  const tx = useTx();
  if (data.candidates.length === 0) return null;
  return (
    <Panel title={tx('등록 후보 채널', 'Channels you may want to register')} testId="review-candidates">
      <div className="flex flex-col gap-2 p-4">
        <p className="text-sm text-muted">{tx('손님 기기에서 영상이 여러 번 재생된, 아직 등록되지 않은 채널입니다. 어떤 채널인지 YouTube에서 확인한 뒤 위에서 등록하세요.', 'Channels that are not registered yet and whose videos played on visitors’ devices. Look at the channel on YouTube before registering it above.')}</p>
        <ul className="flex flex-col divide-y divide-line">
          {data.candidates.map((entry) => (
            <li key={`${entry.country}-${entry.channelId}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="review-candidate">
              <span>
                <CountryLabel country={entry.country} lang={lang} /> · <span className="font-mono">{entry.channelId}</span> · {tx(`재생된 영상 ${entry.okVideos}곡`, `${entry.okVideos} videos played`)}
              </span>
              <a className="gk-focusable text-primary-text underline" href={`https://www.youtube.com/channel/${entry.channelId}`} target="_blank" rel="noreferrer">
                {tx('YouTube에서 보기', 'Open on YouTube')}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
