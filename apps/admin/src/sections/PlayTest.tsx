'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Notice, Panel } from '@gk/ui';
import {
  createPlayerController,
  judgePlayTest,
  summarizePlayTest,
  type PlayerController,
  type PlayTestOutcome,
} from '@gk/youtube-player';
import { SectionHeader } from '@/components/Loadable';
import { adminApi } from '@/lib/api';
import { useAdminLang, useTx } from '@/lib/tx';

interface ListedVideo {
  videoId: string;
  title: string;
  durationSec: number | null;
  viewCount: number | null;
  embeddable: boolean | null;
  blockedIn: string[] | null;
  allowedIn: string[] | null;
}

interface ListPayload {
  channelId: string;
  channelTitle: string;
  cached: boolean;
  sample: boolean;
  unitsToday: number;
  dailyUnitBudget: number;
  videos: ListedVideo[];
}

type Results = Record<string, PlayTestOutcome>;

/** The official channel of Kumyoung karaoke (channel id as the YouTube Data API reports it). */
const KY_CHANNEL = 'UCDqaUIUSJP5EVMEI178Zfag';
const STORAGE_KEY = 'gk.admin.playtest.v1';
const TICK_MS = 250;
const COUNTS = [10, 30, 50, 100] as const;

/** A channel id, or the id of one of the channel's videos (a link or the bare id). */
export function parsePlayTestSource(input: string): { channel: string } | { video: string } | null {
  const text = input.trim();
  if (/^UC[A-Za-z0-9_-]{6,30}$/.test(text)) return { channel: text };
  const inChannelLink = /\/channel\/(UC[A-Za-z0-9_-]{6,30})/.exec(text);
  if (inChannelLink?.[1]) return { channel: inChannelLink[1] };
  const inLink = /(?:[?&]v=|youtu\.be\/|\/embed\/|\/shorts\/)([A-Za-z0-9_-]{11})/.exec(text);
  if (inLink?.[1]) return { video: inLink[1] };
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return { video: text };
  return null;
}

function readSaved(channelId: string): Results {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as { channelId?: string; results?: Results } | null;
    return saved && saved.channelId === channelId && saved.results && typeof saved.results === 'object' ? saved.results : {};
  } catch {
    return {};
  }
}

function writeSaved(channelId: string, results: Results): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ channelId, results }));
  } catch {
    // Storage may be unavailable: the results stay on the screen.
  }
}

/**
 * M03 — playback test. Lists a channel's most viewed videos (official Data API) and plays them
 * one after another for a few seconds in the unmodified official player, on this device, and
 * notes what the player reported. Nothing of the player is hidden; nothing is downloaded.
 * The result is true for this device, network and country only.
 */
export function PlayTestSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [source, setSource] = useState(KY_CHANNEL);
  const [count, setCount] = useState<number>(100);
  const [list, setList] = useState<ListPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Results>({});
  const [running, setRunning] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [needTap, setNeedTap] = useState(false);
  const [copied, setCopied] = useState(false);

  const container = useRef<HTMLDivElement | null>(null);
  const controller = useRef<PlayerController | null>(null);
  const resultsRef = useRef<Results>({});
  resultsRef.current = results;

  const load = async () => {
    const parsed = parsePlayTestSource(source);
    if (!parsed) {
      setError(tx('채널 ID(UC로 시작) 또는 그 채널 영상의 주소를 넣어 주세요.', 'Enter a channel id (starts with UC) or the address of one of the channel’s videos.'));
      return;
    }
    setRunning(false);
    setLoading(true);
    setError(null);
    try {
      const query = 'channel' in parsed ? `channel=${parsed.channel}` : `video=${parsed.video}`;
      const next = await adminApi<ListPayload>(`/playtest/list?${query}&max=${count}`);
      setList(next);
      setResults(readSaved(next.channelId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };

  const record = useCallback((channelId: string, videoId: string, outcome: PlayTestOutcome) => {
    setResults((previous) => {
      const next = { ...previous, [videoId]: outcome };
      writeSaved(channelId, next);
      return next;
    });
  }, []);

  // The test loop: one video at a time, judged from what the official player reports.
  useEffect(() => {
    if (!running || !list || !container.current) return;
    const player = createPlayerController({ container: container.current, locale: lang });
    controller.current = player;
    let current: string | null = null;
    let playedMs = 0;
    let waitedMs = 0;
    let last = Date.now();

    const next = () => {
      const video = list.videos.find((item) => !resultsRef.current[item.videoId] && item.videoId !== current);
      if (!video) {
        current = null;
        setCurrentId(null);
        setNeedTap(false);
        setRunning(false);
        return;
      }
      current = video.videoId;
      playedMs = 0;
      waitedMs = 0;
      setCurrentId(current);
      setNeedTap(false);
      player.load(current);
    };

    const timer = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.min(now - last, 1000); // a sleeping tab must not look like a long wait
      last = now;
      if (!current) return;
      const state = player.getState();
      if (state.videoId !== current) return;
      if (state.status === 'playing') playedMs += elapsed;
      if (state.status !== 'blocked') waitedMs += elapsed;
      const verdict = judgePlayTest(state, playedMs, waitedMs);
      if (verdict === 'wait') return;
      if (verdict === 'tap') {
        setNeedTap(true);
        return;
      }
      const finished = current;
      resultsRef.current = { ...resultsRef.current, [finished]: verdict };
      record(list.channelId, finished, verdict);
      next();
    }, TICK_MS);
    next();

    // Keep the screen on while the test runs, where the browser offers it.
    let lock: { release: () => Promise<void> } | null = null;
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    wakeLock?.request('screen').then(
      (value) => {
        lock = value;
      },
      () => undefined,
    );

    return () => {
      clearInterval(timer);
      void lock?.release().catch(() => undefined);
      player.destroy();
      controller.current = null;
      setCurrentId(null);
      setNeedTap(false);
    };
  }, [running, list, lang, record]);

  const summary = useMemo(
    () => summarizePlayTest(list?.videos.length ?? 0, (list?.videos ?? []).flatMap((video) => (results[video.videoId] ? [results[video.videoId]!] : []))),
    [list, results],
  );
  const remaining = summary.total - summary.tested;

  const clear = (only?: 'unknown') => {
    if (!list) return;
    setRunning(false);
    const next: Results = {};
    if (only) for (const [id, outcome] of Object.entries(results)) if (outcome.verdict !== only) next[id] = outcome;
    setResults(next);
    writeSaved(list.channelId, next);
  };

  const verdictShort = (outcome: PlayTestOutcome) =>
    `${outcome.verdict === 'played' ? tx('재생됨', 'Played') : outcome.verdict === 'refused' ? tx('거부됨', 'Refused') : tx('판정 불가', 'No verdict')}${outcome.ytCode !== null ? ` ${outcome.ytCode}` : ''}`;

  const verdictWhy = (outcome: PlayTestOutcome): string => {
    switch (outcome.reason) {
      case 'embed_blocked':
        return tx('다른 사이트 재생 차단', 'playback on other sites not allowed');
      case 'not_found':
        return tx('삭제·비공개', 'removed or private');
      case 'video_error':
        return tx('재생 오류', 'player error');
      case 'timeout':
        return tx('시간 안에 응답 없음', 'no answer in time');
      case 'player_setup':
        return tx('플레이어를 시작하지 못함', 'the player could not start');
      default:
        return '';
    }
  };

  const verdictLabel = (outcome: PlayTestOutcome) => {
    const why = verdictWhy(outcome);
    return why ? `${verdictShort(outcome)} — ${why}` : verdictShort(outcome);
  };

  const report = () => {
    if (!list) return '';
    const lines = [
      `${tx('재생 테스트', 'Playback test')} — ${list.channelTitle} (${list.channelId})`,
      `${tx('전체', 'Total')} ${summary.total} · ${tx('재생됨', 'Played')} ${summary.played} · ${tx('거부됨', 'Refused')} ${summary.refused} · ${tx('판정 불가', 'No verdict')} ${summary.unknown} · ${tx('남음', 'Left')} ${remaining}`,
      ...list.videos.map((video, index) => {
        const outcome = results[video.videoId];
        return `${index + 1}. [${outcome ? verdictLabel(outcome) : tx('아직 안 함', 'not tested')}] ${video.title} (${video.videoId})`;
      }),
    ];
    return lines.join('\n');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report());
      setCopied(true);
    } catch {
      setCopied(false);
      setError(tx('복사하지 못했습니다. 아래 표를 직접 선택해 복사해 주세요.', 'Could not copy. Please select the table below and copy it yourself.'));
    }
  };

  return (
    <div>
      <SectionHeader
        title={tx('재생 테스트', 'Playback test')}
        description={tx(
          '한 채널의 조회수 높은 영상을 이 기기에서 YouTube 공식 플레이어로 한 곡씩 몇 초만 틀어 보고, 플레이어가 알려 준 결과(재생됨·거부됨)를 적습니다. 결과는 이 기기·이 통신망·이 나라에서만 맞습니다.',
          'Plays a channel’s most viewed videos one after another for a few seconds in the official YouTube player on this device, and notes what the player reported. The result is true for this device, network and country only.',
        )}
      />

      <div className="flex flex-col gap-4">
        <Panel testId="playtest-setup">
          <div className="flex flex-col gap-3 p-4">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{tx('채널 ID 또는 그 채널 영상의 주소', 'Channel id, or the address of one of its videos')}</span>
              <input
                className="min-h-11 rounded-skin-md border border-line bg-surface-alt text-fg px-3 font-mono text-base"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                data-testid="playtest-source"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => setSource(KY_CHANNEL)} data-testid="playtest-preset-ky">
                {tx('금영 노래방 공식 채널', 'Kumyoung official channel')}
              </Button>
              <label className="flex items-center gap-2 text-sm">
                <span>{tx('곡 수', 'Songs')}</span>
                <select className="min-h-11 rounded-skin-md border border-line bg-surface-alt text-fg px-2" value={count} onChange={(event) => setCount(Number(event.target.value))} data-testid="playtest-count">
                  {COUNTS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="primary" onClick={() => void load()} disabled={loading} data-testid="playtest-load">
                {loading ? tx('가져오는 중…', 'Loading…') : tx('목록 가져오기', 'Get the list')}
              </Button>
            </div>
            <p className="text-sm text-muted">
              {tx(
                '목록은 YouTube Data API로 가져옵니다(100곡에 할당량 약 202 단위, 같은 목록은 저장해 둔 것을 다시 씁니다).',
                'The list comes from the YouTube Data API (about 202 quota units for 100 songs; the same list is reused from the cache).',
              )}
            </p>
          </div>
        </Panel>

        {error ? (
          <Notice tone="danger" testId="playtest-error">
            {error}
          </Notice>
        ) : null}

        {list ? (
          <>
            {list.sample ? (
              <Notice tone="warning" testId="playtest-sample">
                {tx('샘플 데이터입니다. 실제 YouTube 목록이 아닙니다.', 'Sample data — not a real YouTube list.')}
              </Notice>
            ) : null}

            <Panel testId="playtest-run">
              <div className="flex flex-col gap-3 p-4">
                <div>
                  <h2 className="font-display text-lg font-bold" data-testid="playtest-channel">
                    {list.channelTitle || list.channelId}
                  </h2>
                  <p className="text-sm text-muted" data-testid="playtest-summary" data-total={summary.total} data-played={summary.played} data-refused={summary.refused} data-unknown={summary.unknown} data-left={remaining}>
                    {tx(
                      `${summary.total}곡 중 재생됨 ${summary.played} · 거부됨 ${summary.refused} · 판정 불가 ${summary.unknown} · 남음 ${remaining}`,
                      `${summary.total} songs: played ${summary.played} · refused ${summary.refused} · no verdict ${summary.unknown} · left ${remaining}`,
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {running ? (
                    <Button onClick={() => setRunning(false)} data-testid="playtest-stop">
                      {tx('멈춤', 'Stop')}
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={() => setRunning(true)} disabled={remaining === 0} data-testid="playtest-start">
                      {summary.tested > 0 && remaining > 0 ? tx('이어서 테스트', 'Continue the test') : tx('테스트 시작', 'Start the test')}
                    </Button>
                  )}
                  <Button onClick={() => clear('unknown')} disabled={running || summary.unknown === 0} data-testid="playtest-retry-unknown">
                    {tx('판정 불가만 다시', 'Retry “no verdict” only')}
                  </Button>
                  <Button onClick={() => clear()} disabled={running || summary.tested === 0} data-testid="playtest-reset">
                    {tx('결과 지우기', 'Clear results')}
                  </Button>
                  <Button onClick={() => void copy()} disabled={summary.tested === 0} data-testid="playtest-copy">
                    {copied ? tx('복사됨', 'Copied') : tx('결과 복사', 'Copy results')}
                  </Button>
                </div>

                {running ? (
                  <Notice tone="info" testId="playtest-running">
                    {tx(
                      '테스트 중입니다. 화면을 켜 두고 이 화면을 벗어나지 마세요. 소리는 기기 음량으로 줄이면 됩니다. YouTube 광고가 나오면 그대로 두세요.',
                      'The test is running. Keep the screen on and stay on this page. Turn the sound down with the device volume. If YouTube shows an ad, leave it as it is.',
                    )}
                  </Notice>
                ) : null}
                {needTap ? (
                  <Notice
                    tone="warning"
                    testId="playtest-tap"
                    action={
                      <Button variant="primary" onClick={() => controller.current?.play()} data-testid="playtest-tap-play">
                        {tx('재생', 'Play')}
                      </Button>
                    }
                  >
                    {tx(
                      '브라우저가 자동 재생을 막았습니다. 아래 영상 화면을 한 번 눌러 재생해 주세요. 그 뒤로는 자동으로 넘어갑니다.',
                      'The browser did not start playback by itself. Tap the video below once to play it; the test then continues by itself.',
                    )}
                  </Notice>
                ) : null}

                {/* The official player, unmodified and fully visible (at least 200 × 200 px). */}
                <div className={running ? 'aspect-video min-h-[200px] w-full max-w-2xl overflow-hidden rounded-skin-md bg-black' : 'hidden'} data-testid="playtest-player" data-video={currentId ?? ''}>
                  <div ref={container} className="h-full w-full" />
                </div>
              </div>
            </Panel>

            <Panel testId="playtest-table">
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="text-muted">
                    <tr className="border-b border-line">
                      <th className="p-2 text-end font-semibold">#</th>
                      <th className="p-2 text-start font-semibold">{tx('제목', 'Title')}</th>
                      <th className="whitespace-nowrap p-2 text-end font-semibold">{tx('조회수', 'Views')}</th>
                      <th className="p-2 text-start font-semibold">{tx('결과', 'Result')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.videos.map((video, index) => {
                      const outcome = results[video.videoId];
                      return (
                        <tr
                          key={video.videoId}
                          className={`border-b border-line last:border-b-0 ${video.videoId === currentId ? 'bg-surface-alt' : ''}`}
                          data-testid="playtest-row"
                          data-video={video.videoId}
                          data-verdict={outcome?.verdict ?? (video.videoId === currentId ? 'testing' : 'none')}
                          data-code={outcome?.ytCode ?? ''}
                        >
                          <td className="p-2 text-end tabular-nums text-muted">{index + 1}</td>
                          <td className="p-2">
                            <span className="break-words">{video.title}</span>
                            {video.embeddable === false ? <span className="ms-2 text-xs text-muted">{tx('(API 표시: 퍼가기 불가)', '(API says: not embeddable)')}</span> : null}
                          </td>
                          <td className="p-2 text-end tabular-nums">{video.viewCount !== null ? video.viewCount.toLocaleString(lang) : '–'}</td>
                          <td className="p-2">
                            {outcome ? (
                              <>
                                <Badge tone={outcome.verdict === 'played' ? 'success' : outcome.verdict === 'refused' ? 'danger' : 'warning'}>{verdictShort(outcome)}</Badge>
                                {verdictWhy(outcome) ? <span className="mt-1 block text-xs text-muted">{verdictWhy(outcome)}</span> : null}
                              </>
                            ) : video.videoId === currentId ? (
                              <Badge tone="primary">{tx('테스트 중…', 'Testing…')}</Badge>
                            ) : (
                              <span className="text-muted">–</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        ) : null}
      </div>
    </div>
  );
}
