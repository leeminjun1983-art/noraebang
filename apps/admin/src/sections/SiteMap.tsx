'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, Icon, Spinner, cn } from '@gk/ui';
import { Factory, MachineCount } from '@/components/Factory';
import { OldWindow } from '@/components/OldWindow';
import { FactoryStrip } from '@/components/FactoryStrip';
import { MachinePanel } from '@/components/MachinePanel';
import { Stores } from '@/components/Stores';
import { SectionHeader } from '@/components/Loadable';
import { DOTS } from '@/components/SiteMap';
import { useSiteMap } from '@/components/map-context';
import { countIssues, type MapNode, type MapTone } from '@/lib/map';
import { STEPS, type StepId } from '@/lib/board';
import { hashFocus } from '@/lib/focus';
import { SHARING_EVENT, factoryAsked } from '@/lib/learn/run-log';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { DanceWork } from './DanceMatch';

/** Issues written out in one box; the rest are counted. */
const ISSUES_SHOWN = 3;
const BORDERS: Record<MapTone, string> = { danger: 'border-danger', warning: 'border-warning', primary: 'border-primary', success: 'border-line', neutral: 'border-line' };
const VALUES: Record<MapTone, string> = { danger: 'text-danger', warning: 'text-warning', primary: 'text-primary-text', success: 'text-success', neutral: 'text-muted' };
const LEGEND: Array<[MapTone, string, string]> = [
  ['danger', '문제', 'Wrong'],
  ['warning', '내가 볼 것', 'For you'],
  ['primary', '할 일이 남음', 'Work left'],
  ['success', '정상', 'Fine'],
  ['neutral', '없음·꺼짐', 'Nothing, off'],
];
/** Screens without a state of their own, so that every menu can be reached from the map. */
const PLAIN: Array<[string, string, string]> = [
  ['playtest', '재생 테스트', 'Playback test'],
  ['lyrics', '가사', 'Lyrics'],
  ['features', '기능 켜기·끄기', 'Feature switches'],
  ['qa', '검수 결과', 'QA results'],
  ['usage', 'API 사용량', 'API usage'],
  ['audit', '변경 이력', 'Change history'],
  ['settings', '전체 설정', 'All settings'],
];

function NodeBox({ node }: { node: MapNode }) {
  const tx = useTx();
  const more = node.issues.length - ISSUES_SHOWN;
  return (
    <div className={cn('flex h-full w-full flex-col rounded-skin-md border-2 bg-surface', BORDERS[node.tone])} data-testid="map-node" data-node={node.id} data-tone={node.tone} data-issues={node.issues.length}>
      <a href={node.href} className="gk-focusable flex min-h-16 flex-col justify-center gap-0.5 rounded-skin-md px-3 py-2 hover:bg-surface-alt" data-testid={`map-open-${node.id}`}>
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', DOTS[node.tone])} aria-hidden="true" />
          {tx(...node.title)}
        </span>
        <span className={cn('font-display text-lg font-bold tabular-nums', VALUES[node.tone])}>{tx(...node.value)}</span>
      </a>
      {node.issues.length > 0 ? (
        <ul className="flex flex-col border-t border-line">
          {node.issues.slice(0, ISSUES_SHOWN).map((issue, i) => (
            <li key={i}>
              <a href={issue.href} className="gk-focusable flex min-h-11 flex-col justify-center px-3 py-1.5 text-sm hover:bg-surface-alt" data-testid="map-issue" data-tone={issue.tone}>
                {issue.name ? (
                  <span className="line-clamp-1 break-all font-semibold" translate="no">
                    {issue.name}
                  </span>
                ) : null}
                <span className={issue.tone === 'danger' ? 'text-danger' : 'text-warning'}>{tx(...issue.text)}</span>
              </a>
            </li>
          ))}
          {more > 0 ? (
            <li>
              <a href={node.href} className="gk-focusable flex min-h-11 items-center px-3 text-sm text-muted underline">
                {tx(`${more}개 더 보기`, `${more} more`)}
              </a>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/** D-197: the machine the address names: `#/map/scan`. */
function useOpened(): StepId | null {
  const read = () => STEPS.find((id) => id === hashFocus('map')[0]) ?? null;
  const [opened, setOpened] = useState(read);
  useEffect(() => {
    const sync = () => {
      setOpened(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  return opened;
}

/** D-148 — 전체 맵: every step of the site in order, its state, and what needs the operator; a press opens the screen it is dealt with on. */
export function SiteMapSection() {
  const tx = useTx();
  const { lang } = useAdminLang();
  const { sources, lanes, readAt, loading, reload } = useSiteMap();
  /** D-196: the power was switched on in this window: the work goes on here, on the factory's own screen. */
  const [started, setStarted] = useState(factoryAsked);
  const [works, setWorks] = useState(false);
  const opened = useOpened();
  useEffect(() => {
    const asked = () => setStarted((before) => before || factoryAsked());
    window.addEventListener(SHARING_EVENT, asked);
    return () => window.removeEventListener(SHARING_EVENT, asked);
  }, []);
  const issues = lanes ? countIssues(lanes) : null;
  return (
    <div data-testid="site-map" data-works={works}>
      <OldWindow className="mb-3" />
      {started ? (
        <div className={works ? undefined : 'mb-4'}>
          <DanceWork factory opened={opened} onRunning={setWorks} />
        </div>
      ) : null}
      {!works && opened && sources ? (
        <div className="flex flex-col gap-3">
          <FactoryStrip sources={sources} opened={opened} />
          <MachinePanel key={opened} step={opened} sources={sources} />
        </div>
      ) : null}
      {!works && opened && !sources ? <Spinner label={tx('불러오는 중…', 'Loading…')} /> : null}
      {works || opened ? null : (<>
      <SectionHeader
        title={tx('전체 맵', 'Site map')}
        description={tx('칸이나 문제를 누르면 그 화면이 열립니다.', 'Press a box or a problem to open its screen.')}
        actions={
          <Button icon="restart" disabled={loading} onClick={() => void reload()} data-testid="map-reload">
            {tx('새로고침', 'Refresh')}
          </Button>
        }
      />
      {lanes && issues ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            {issues.danger + issues.warning === 0 ? <Badge tone="success">{tx('지금 볼 문제가 없습니다', 'Nothing needs you now')}</Badge> : null}
            {issues.danger > 0 ? <Badge tone="danger">{tx(`문제 ${issues.danger}개`, `${issues.danger} wrong`)}</Badge> : null}
            {issues.warning > 0 ? <Badge tone="warning">{tx(`내가 볼 것 ${issues.warning}개`, `${issues.warning} for you`)}</Badge> : null}
            <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              {LEGEND.map(([tone, ko, en]) => (
                <span key={tone} className="inline-flex items-center gap-1">
                  <span className={cn('h-2.5 w-2.5 rounded-full', DOTS[tone])} aria-hidden="true" />
                  {tx(ko, en)}
                </span>
              ))}
            </span>
            {readAt ? <span className="text-xs text-muted">{formatDateTime(readAt, lang)}</span> : null}
          </div>
          {/* D-164: the factory needs a wide screen; on a phone the boxes below say the same. */}
          {sources ? (
            <div className="hidden lg:block">
              <div className="mb-2">
                <MachineCount sources={sources} />
              </div>
              <Factory sources={sources} />
            </div>
          ) : null}
          {/* D-197: on a phone the machines in a row, to be pressed. */}
          {sources ? (
            <div className="lg:hidden">
              <FactoryStrip sources={sources} />
            </div>
          ) : null}
          {sources ? <Stores sources={sources} /> : null}
          {lanes.map((lane) => (
            <section key={lane.id} aria-label={tx(...lane.title)} className="rounded-skin-md border border-line p-3" data-testid={`map-lane-${lane.id}`}>
              <h2 className="mb-3 font-display text-lg font-bold">{tx(...lane.title)}</h2>
              {/* Clipped at the sides: the arrow after the last box of a row is not shown. */}
              <ol className="-mx-1 grid px-1 [overflow-x:clip] gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {lane.nodes.map((node, i) => (
                  <li key={node.id} className="relative flex min-w-0">
                    <NodeBox node={node} />
                    {/* The next step: to the right of the box. */}
                    {(lane.id === 'dance' || lane.id === 'songs') && i < lane.nodes.length - 1 ? (
                      <span className="absolute -end-5 top-6 hidden text-muted sm:block" aria-hidden="true">
                        <Icon name="chevronRight" className="h-4 w-4" />
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            </section>
          ))}
          <nav aria-label={tx('다른 화면', 'Other screens')} className="flex flex-wrap gap-2">
            {PLAIN.map(([id, ko, en]) => (
              <a key={id} href={`#/${id}`} className="gk-focusable inline-flex min-h-11 items-center rounded-skin-pill border border-line bg-surface px-4 text-sm font-semibold hover:bg-surface-alt">
                {tx(ko, en)}
              </a>
            ))}
          </nav>
        </div>
      ) : (
        <Spinner label={tx('불러오는 중…', 'Loading…')} />
      )}
      </>)}
    </div>
  );
}
