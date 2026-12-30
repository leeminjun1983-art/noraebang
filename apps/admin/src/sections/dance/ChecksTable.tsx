'use client';

import { CHECK_KEYS, CHECK_LIMITS, CUTS_JUDGED_SEC, checkLevels, type CheckKey, type CheckLevel, type ScanChecks } from '@gk/dance-coach';
import { Badge } from '@gk/ui';
import { useTx } from '@/lib/tx';

const pct = (value: number) => `${Math.round(value * 100)}%`;

export const CHECK_NAMES: Record<CheckKey, [string, string]> = {
  people: ['인원', 'People'],
  body: ['전신 (손·발 포함)', 'Whole body (hands, feet)'],
  size: ['크기', 'Size'],
  light: ['조명', 'Light'],
  angle: ['몸 방향', 'Body facing'],
  clothes: ['의상 (추정)', 'Clothes (estimate)'],
  picture: ['화질', 'Picture quality'],
  cuts: ['카메라 전환', 'Camera cuts'],
};

const LEVELS: Record<CheckLevel, { tone: 'success' | 'warning' | 'danger' | 'neutral'; ko: string; en: string }> = {
  ok: { tone: 'success', ko: '좋음', en: 'Good' },
  warn: { tone: 'warning', ko: '주의', en: 'Look' },
  bad: { tone: 'danger', ko: '나쁨', en: 'Poor' },
  unknown: { tone: 'neutral', ko: '모름', en: 'Unknown' },
  info: { tone: 'neutral', ko: '참고', en: 'Note' },
};

/** D-225: how many dance in it, as a number where they were counted (D-240: by who moves). */
export function peopleText(checks: ScanChecks, tx: (ko: string, en: string) => string): string {
  if (checks.many > CHECK_LIMITS.people.bad) return checks.moving && (checks.dancers ?? 0) > 1 ? tx(`${checks.dancers}명`, `${checks.dancers}`) : tx('2명 이상', 'two or more');
  return checks.one > 0 ? tx('1명', '1') : tx('0명', '0');
}

/** What was measured, in words, for one item of the sheet. */
function measured(key: CheckKey, c: ScanChecks, tx: (ko: string, en: string) => string): string {
  switch (key) {
    case 'people':
      return tx(`${peopleText(c, tx)} · 혼자 보인 장면 ${pct(c.one)}, 여럿 ${pct(c.many)}, 없음 ${pct(c.none)}`, `${peopleText(c, tx)} · pictures with one ${pct(c.one)}, several ${pct(c.many)}, nobody ${pct(c.none)}`);
    case 'body':
      return tx(`다 보임 ${pct(c.body)}`, `all seen ${pct(c.body)}`);
    case 'size':
      return c.height === null ? tx('잴 수 없음', 'not measured') : tx(`화면 높이의 ${pct(c.height)}`, `${pct(c.height)} of the height`);
    case 'light':
      return c.light === null ? tx('잴 수 없음', 'not measured') : tx(`밝기 ${c.light}/255 · 대비 ${c.contrast ?? 0}`, `brightness ${c.light}/255 · contrast ${c.contrast ?? 0}`);
    case 'angle':
      return tx(`정면 ${pct(c.front)} · 비스듬 ${pct(c.diagonal)} · 옆 ${pct(c.side)}${c.back === undefined ? '' : ` · 뒷모습 ${pct(c.back)}`}`, `front ${pct(c.front)} · half turned ${pct(c.diagonal)} · side ${pct(c.side)}${c.back === undefined ? '' : ` · from behind ${pct(c.back)}`}`);
    case 'clothes':
      return tx(`팔다리 가려짐 ${pct(c.covered)}`, `arms and legs hidden ${pct(c.covered)}`);
    case 'picture':
      return c.sharp === null ? tx('잴 수 없음', 'not measured') : tx(`선명도 ${c.sharp} · 읽은 화면 ${c.pixelsW}×${c.pixelsH}`, `sharpness ${c.sharp} · read at ${c.pixelsW}×${c.pixelsH}`);
    case 'cuts':
      return tx(`1분에 ${c.cutsPerMin}번`, `${c.cutsPerMin} a minute`);
  }
}

/** D-178: the figure beside the name while there is little room: what the verdict alone would leave to guess. */
function brief(key: CheckKey, c: ScanChecks, reading: boolean, tx: (ko: string, en: string) => string): string | null {
  if (key !== 'cuts') return null;
  const cuts = Math.round((c.cutsPerMin * c.seconds) / 60);
  return reading ? tx(`${cuts}번`, `${cuts} so far`) : measured('cuts', c, tx);
}

/** D-190 — the sheet in a line or two, for right above the videos: people and facing with the figure, the rest with the verdict. */
export function ChecksLine({ checks }: { checks: ScanChecks }) {
  const tx = useTx();
  const levels = checkLevels(checks);
  const turned = checks.back !== undefined && checks.back > Math.max(checks.front, checks.diagonal, checks.side);
  return (
    <ul className="flex flex-wrap gap-1" aria-label={tx('검토 상황표 요약', 'Check sheet in short')} data-testid="checks-line">
      {CHECK_KEYS.map((key) => {
        const level = LEVELS[levels[key]];
        const [ko, en] = CHECK_NAMES[key];
        const value =
          key === 'people'
            ? peopleText(checks, tx)
            : key === 'angle'
              ? turned ? tx(`뒷모습 ${pct(checks.back ?? 0)}`, `from behind ${pct(checks.back ?? 0)}`) : tx(`정면 ${pct(checks.front)}`, `front ${pct(checks.front)}`)
              : tx(level.ko, level.en);
        return (
          <li key={key} title={measured(key, checks, tx)} data-check={key} data-level={levels[key]}>
            <Badge tone={level.tone}>{`${tx(ko.replace(/ \(.*\)/, ''), en.replace(/ \(.*\)/, ''))} ${value}`}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * D-135 — the check sheet of a dance video: each item with what was measured and whether it is
 * good. It only shows: a video the operator put in is learned whatever it says (D-134).
 * `reading`: the video is still being read, so its cuts are not judged in the first minute (D-178).
 */
export function ChecksTable({ checks, live = false, reading = false, figures = false, testId = 'checks-table' }: { checks: ScanChecks | null | undefined; live?: boolean; reading?: boolean; /** D-190: what was measured stands under every item. */ figures?: boolean; testId?: string }) {
  const tx = useTx();
  if (!checks || checks.pictures === 0) {
    return (
      <p className="text-sm text-muted" data-testid={testId} data-empty="true">
        {live ? tx('검토 상황표: 화면을 읽는 대로 채워집니다.', 'Check sheet: filled in as the picture is read.') : tx('검토 상황표 없음 (이 기능 전에 익혔거나 아직 읽지 않음).', 'No check sheet (learned before it existed, or not read yet).')}
      </p>
    );
  }
  const levels = checkLevels(checks);
  if (live) {
    // Beside the player while it is read: one short line per item, what was measured on hover.
    return (
      <section className="flex w-full flex-col gap-1" data-testid={testId} data-pictures={checks.pictures} aria-label={tx('검토 상황표', 'Check sheet')}>
        <h4 className="text-sm font-bold">{tx(`검토 상황표 · ${checks.pictures}장`, `Check sheet · ${checks.pictures} pictures`)}</h4>
        <ul className="flex flex-col gap-1 text-xs">
          {CHECK_KEYS.map((key) => {
            const early = reading && key === 'cuts' && checks.seconds < CUTS_JUDGED_SEC;
            const level = LEVELS[early ? 'unknown' : levels[key]];
            const figure = figures && key !== 'cuts' ? null : brief(key, checks, reading, tx);
            return (
              <li key={key} className="flex items-center justify-between gap-2" title={early ? tx('1분을 읽은 뒤에 판정합니다', 'Judged after the first minute') : measured(key, checks, tx)} data-testid="checks-row" data-check={key} data-level={early ? 'early' : levels[key]}>
                <span className="min-w-0 truncate">
                  {tx(...CHECK_NAMES[key])}
                  {figure ? <span className="text-muted"> · {figure}</span> : null}
                  {figures && key !== 'cuts' ? <span className="block whitespace-normal text-muted">{measured(key, checks, tx)}</span> : null}
                </span>
                {/* D-179: turning is dancing: the figure stands where a verdict would. */}
                {levels[key] === 'info' ? figures ? null : <span className="text-muted">{tx(`정면 ${pct(checks.front)}`, `front ${pct(checks.front)}`)}</span> : <Badge tone={level.tone}>{early ? tx('확인 중', 'Checking') : tx(level.ko, level.en)}</Badge>}
              </li>
            );
          })}
        </ul>
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-2" data-testid={testId} data-pictures={checks.pictures}>
      <h4 className="font-bold">
        {tx('검토 상황표', 'Check sheet')}
        <span className="ms-2 text-sm font-normal text-muted">{tx(`${checks.pictures}장 · ${checks.seconds}초 분량`, `${checks.pictures} pictures · ${checks.seconds} s`)}</span>
      </h4>
      <table className="w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th>{tx('항목', 'Item')}</th>
            <th>{tx('잰 값', 'Measured')}</th>
            <th>{tx('판정', 'Verdict')}</th>
          </tr>
        </thead>
        <tbody>
          {CHECK_KEYS.map((key) => {
            const level = LEVELS[levels[key]];
            return (
              <tr key={key} className="border-t border-line" data-testid="checks-row" data-check={key} data-level={levels[key]}>
                <th scope="row" className="py-1.5 pe-3 text-start font-semibold sm:whitespace-nowrap">
                  {tx(...CHECK_NAMES[key])}
                </th>
                <td className="py-1.5 pe-3 text-muted">{measured(key, checks, tx)}</td>
                <td className="py-1.5 text-end">
                  {levels[key] !== 'info' && <Badge tone={level.tone}>{tx(level.ko, level.en)}</Badge>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted">{tx('보여 주기만 합니다. 직접 넣은 영상은 이 표 때문에 걸러지지 않습니다.', 'For information only: videos you put in are never left out because of it.')}</p>
    </section>
  );
}
