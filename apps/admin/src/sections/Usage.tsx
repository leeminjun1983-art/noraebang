'use client';

import { EmptyState, Panel } from '@gk/ui';
import { Loadable, SectionHeader, useAdminData } from '@/components/Loadable';
import { useTx } from '@/lib/tx';

interface UsageRow {
  day: string;
  provider: string;
  endpoint: string;
  calls: number;
  units: number;
  errors: number;
}

/** D-203: what a kind of work spent: searches, and units of all other look-ups (two allowances, D-202). */
interface WorkRow {
  day: string;
  provider: string;
  work: string;
  searches: number;
  lookups: number;
}

/** Names of the works the server counts for (asWork in apps/server/src/services/api-usage.ts and where it is used). */
const WORKS: Record<string, [string, string]> = {
  visitor: ['손님의 노래 검색', 'Searches of visitors'],
  operator: ['관리자 화면에서 직접 누른 일', 'Pressed on the admin screens'],
  laptop: ['공장 작업 (노트북)', 'The factory (laptop)'],
  dance_find_mv: ['서버: 뮤직비디오 찾기', 'Server: music videos'],
  dance_find: ['서버: 안무 찾기', 'Server: dances'],
  dance_list: ['서버: 채널 목록에서 노래방·안무 찾기', 'Server: karaoke and dances from the channel lists'],
  dance_list_solo: ['서버: 1인 안무 채널 목록에서 찾기', 'Server: solo dances from the channel lists'],
  dance_find_words: ['서버: 안무를 다른 말로 찾기', 'Server: dances in other words'],
  dance_swap: ['서버: 노래방 영상 바꾸기', 'Server: another karaoke video'],
  dance_swap_words: ['서버: 노래방 영상을 다른 말로 찾기', 'Server: karaoke videos in other words'],
  dance_videos: ['저장한 영상 확인', 'Looking after stored videos'],
  dance_channels: ['등록한 안무 채널 읽기', 'Reading the dance channels'],
  karaoke_review: ['노래방 채널 읽기', 'Reading the karaoke channels'],
  songbook: ['노래방 책 조회수 읽기', 'Views for the songbook'],
  popular: ['나라별 인기 음악 읽기', 'Popular music of each country'],
  chart: ['인기차트 곡 찾기', 'Songs of the charts'],
  other: ['그 밖', 'Other'],
};

/** §17 API 사용량. */
export function UsageSection() {
  const tx = useTx();
  const state = useAdminData<{ rows: UsageRow[]; works?: WorkRow[] }>('/usage?days=30');
  return (
    <div>
      <SectionHeader
        title={tx('API 사용량', 'API usage')}
        description={tx(
          '외부 서비스 호출 횟수와 할당량 사용 단위입니다. YouTube Data API의 하루 기준일은 미국 태평양 시간입니다.',
          'Calls to external services and quota units used. The YouTube Data API quota day follows US Pacific time.',
        )}
      />
      <Loadable state={state}>
        {({ rows, works = [] }) =>
          rows.length === 0 ? (
            <EmptyState icon="info" title={tx('아직 외부 API 호출이 없습니다', 'No external API calls yet')} testId="usage-empty" />
          ) : (
            <div className="flex flex-col gap-4">
              {works.length > 0 ? (
                <Panel testId="usage-works" title={tx('어떤 일이 썼나', 'What spent it')}>
                  <table className="w-full text-start text-sm">
                    <thead className="text-muted">
                      <tr className="border-b border-line">
                        <th className="p-2 text-start font-semibold sm:p-3">{tx('날짜', 'Day')}</th>
                        <th className="p-2 text-start font-semibold sm:p-3">{tx('일', 'Work')}</th>
                        <th className="p-2 text-end font-semibold sm:p-3">{tx('검색 (번)', 'Searches')}</th>
                        <th className="p-2 text-end font-semibold sm:p-3">{tx('조회 (단위)', 'Look-ups (units)')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {works.map((row) => (
                        <tr key={`${row.day}-${row.provider}-${row.work}`} className="border-b border-line last:border-b-0" data-work={row.work}>
                          <td className="whitespace-nowrap p-2 tabular-nums sm:p-3">{row.day}</td>
                          <td className="p-2 sm:p-3">{WORKS[row.work] ? tx(...WORKS[row.work]!) : row.work}</td>
                          <td className="p-2 text-end tabular-nums sm:p-3">{row.searches}</td>
                          <td className="p-2 text-end tabular-nums sm:p-3">{row.lookups}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>
              ) : null}
              <Panel testId="usage-table">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[32rem] text-start text-sm">
                    <thead className="text-muted">
                      <tr className="border-b border-line">
                        <th className="p-3 text-start font-semibold">{tx('날짜', 'Day')}</th>
                        <th className="p-3 text-start font-semibold">{tx('서비스', 'Provider')}</th>
                        <th className="p-3 text-start font-semibold">{tx('기능', 'Endpoint')}</th>
                        <th className="p-3 text-end font-semibold">{tx('호출', 'Calls')}</th>
                        <th className="p-3 text-end font-semibold">{tx('할당량 단위', 'Quota units')}</th>
                        <th className="p-3 text-end font-semibold">{tx('실패', 'Errors')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={`${row.day}-${row.provider}-${row.endpoint}`} className="border-b border-line last:border-b-0">
                          <td className="p-3 tabular-nums">{row.day}</td>
                          <td className="p-3">{row.provider}</td>
                          <td className="p-3 font-mono">{row.endpoint}</td>
                          <td className="p-3 text-end tabular-nums">{row.calls}</td>
                          <td className="p-3 text-end tabular-nums">{row.units}</td>
                          <td className="p-3 text-end tabular-nums">{row.errors}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
          )
        }
      </Loadable>
    </div>
  );
}
