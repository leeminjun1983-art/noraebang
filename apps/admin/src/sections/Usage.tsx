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

/** §17 API 사용량. */
export function UsageSection() {
  const tx = useTx();
  const state = useAdminData<{ rows: UsageRow[] }>('/usage?days=30');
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
        {({ rows }) =>
          rows.length === 0 ? (
            <EmptyState icon="info" title={tx('아직 외부 API 호출이 없습니다', 'No external API calls yet')} testId="usage-empty" />
          ) : (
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
          )
        }
      </Loadable>
    </div>
  );
}
