'use client';

import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@gk/ui';
import { EMPTY_STATIONS, HOLDS, STEPS, factoryLine, tankLevel, type FactoryLine, type Hold, type Station, type StepId } from '@/lib/board';
import { buildMap, countIssues, type MapNode, type MapSources, type MapTone } from '@/lib/map';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import './factory.css';

type Text = [string, string];
const color = (name: string) => `rgb(var(--gk-color-${name}))`;
const INK: Record<MapTone, string> = { danger: color('danger'), warning: color('warning'), primary: color('primary-text'), success: color('success'), neutral: color('muted') };
const FG = color('fg');
const MUTED = color('muted');
const LINE = color('line');
const CANVAS = color('canvas');
const SURFACE = color('surface');
const HOLD: Record<Hold, { ink: string; label: Text }> = {
  stuck: { ink: INK.danger, label: ['막힘', 'Stuck'] },
  you: { ink: INK.warning, label: ['내가 볼 것', 'For you'] },
  waiting: { ink: INK.primary, label: ['차례 기다림', 'Waiting'] },
};
const KEY: Array<[MapTone, string, string]> = [['success', '정상', 'Fine'], ['primary', '차례 기다림', 'Waiting'], ['warning', '내가 볼 것', 'For you'], ['danger', '막힘', 'Stuck'], ['neutral', '없음·꺼짐', 'Nothing, off']];

/** Drawing units: the first machine, from one to the next (also in factory.css), the top of the belt. */
const FIRST = 150;
const STEP = 215;
const BELT = 440;
const STAGE = FIRST + STEPS.length * STEP;
/** Songs named in the box beside the mouse, and drawn on one piece of belt. */
const NAMED = 6;
const RIDING = 4;

/** The size at which `text` fits into `width`: Hangul is about as wide as it is high, Latin half of that. */
const fitted = (text: string, width: number, size: number) => Math.min(size, width / [...text].reduce((sum, char) => sum + (char > '\u1100' ? 0.95 : 0.6), 0));

interface Tip {
  title: Text;
  rows: Array<{ name: string; text: Text; ink: string }>;
  note?: Text;
}

function Crate({ x, y, ink, size = 32, dancer = false }: { x: number; y: number; ink: string; size?: number; dancer?: boolean }) {
  return (
    <g transform={`translate(${x - size / 2} ${y - size})`}>
      <rect width={size} height={size} rx="5" fill={ink} />
      <path d={`M0 ${size * 0.28}H${size}`} stroke={CANVAS} strokeOpacity="0.4" strokeWidth="2" />
      <text x={size / 2} y={size * 0.84} fontSize={size * 0.52} textAnchor="middle" fill={CANVAS} fontWeight="700">
        {dancer ? '♬' : '♪'}
      </text>
    </g>
  );
}

function Dancer({ x, y, ink, size = 1 }: { x: number; y: number; ink: string; size?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`} stroke={ink} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none">
      <circle cy="-22" r="6" fill={ink} />
      <path d="M0-14V4M-14-18L0-10L14-20M0 4L-9 20M0 4L10 18" />
    </g>
  );
}

function Gear({ x, y, ink, turns }: { x: number; y: number; ink: string; turns: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={turns ? 'f-spin' : undefined} fill="none" stroke={ink}>
        <circle r="11" strokeWidth="5" />
        <circle r="14" strokeWidth="4.4" strokeDasharray="5.7 5.3" />
      </g>
    </g>
  );
}

/** What is seen at work in the window of each machine. */
const WINDOWS: Record<StepId, ReactNode> = {
  karaoke: (
    <>
      <rect x="-34" y="-24" width="68" height="44" rx="6" fill={CANVAS} stroke={MUTED} strokeWidth="3" />
      <path d="M-8-13V11L13-1z" fill={FG} />
      <path d="M-14 27H14" stroke={MUTED} strokeWidth="4" />
    </>
  ),
  dance: (
    <>
      <Dancer x={0} y={4} ink={MUTED} />
      <g className="f-look" stroke={FG} fill="none">
        <circle r="17" strokeWidth="4" />
        <path d="M12 12L25 25" strokeWidth="6" strokeLinecap="round" />
      </g>
    </>
  ),
  timing: (
    <>
      <circle r="27" fill={CANVAS} stroke={FG} strokeWidth="4" />
      <path d="M0-21V-17M0 21V17M-21 0H-17M21 0H17" stroke={MUTED} strokeWidth="3" />
      <path className="f-hand" d="M0 0V-17" stroke={INK.warning} strokeWidth="4" strokeLinecap="round" />
      <path d="M0 0L9 6" stroke={FG} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  scan: (
    <>
      <Dancer x={0} y={4} ink={FG} size={1.05} />
      <g className="f-scan">
        <path d="M-44-25H44" stroke={INK.success} strokeWidth="4" />
        <path d="M-44-25H44V-14H-44z" fill={INK.success} opacity="0.22" />
      </g>
    </>
  ),
  check: (
    <>
      <Dancer x={-22} y={4} ink={FG} size={0.95} />
      <g transform="translate(24 -6)">
        <g className="f-press">
          <path d="M0-24V-6" stroke={MUTED} strokeWidth="7" />
          <rect x="-15" y="-7" width="30" height="13" rx="3" fill={INK.success} />
        </g>
        <path d="M-17 31H17" stroke={MUTED} strokeWidth="4" />
      </g>
    </>
  ),
};

const TANKS = ['work', 'search', 'review', 'pronunciation', 'mv'];
const ROOM = ['server', 'rooms', 'errors', 'microphone', 'skins', 'ads'];

/**
 * D-164 — 전체 현황판: dance songs ride a belt through five machines to the stage of the visitors.
 * What did not get through lies in the bins under its machine. The belt moves where songs have
 * passed; it does not say that a program is at work this moment.
 */
export function Factory({ sources }: { sources: MapSources }) {
  const tx = useTx();
  const [tip, setTip] = useState<{ tip: Tip; at: DOMRect } | null>(null);
  const line: FactoryLine | null = factoryLine(sources);
  const nodes = new Map(buildMap(sources).flatMap((lane) => lane.nodes).map((node) => [node.id, node]));
  const stations = line?.stations ?? EMPTY_STATIONS;
  const danceOn = sources.visitors?.dance !== false;

  /** A link of the drawing; the mouse or the keyboard on it opens its box. */
  const spot = (href: string, id: string, label: string, content: Tip) => {
    const show = (event: PointerEvent<Element> | FocusEvent<Element>) => {
      if ('pointerType' in event && event.pointerType === 'touch') return;
      const body = event.currentTarget.querySelector('.f-body') ?? event.currentTarget;
      setTip({ tip: content, at: body.getBoundingClientRect() });
    };
    return { href, 'aria-label': label, 'data-testid': `factory-${id}`, onPointerEnter: show, onFocus: show, onPointerLeave: () => setTip(null), onBlur: () => setTip(null), onClick: () => setTip(null) };
  };
  const nodeTip = (node: MapNode): Tip => ({
    title: node.title,
    rows: node.issues.length > 0 ? node.issues.slice(0, NAMED).map((issue) => ({ name: issue.name ?? '', text: issue.text, ink: INK[issue.tone] })) : [{ name: '', text: node.value, ink: INK[node.tone] }],
    note: node.issues.length > NAMED ? [`${node.issues.length - NAMED}개 더 있음`, `${node.issues.length - NAMED} more`] : undefined,
  });
  const heldTip = (station: Station, holds: readonly Hold[]): Tip => {
    const songs = station.held.filter((song) => holds.includes(song.hold));
    const more = songs.length - NAMED;
    return {
      title: station.title,
      rows: songs.slice(0, NAMED).map((song) => ({ name: song.name, text: song.text, ink: HOLD[song.hold].ink })),
      note: more > 0 ? [`${more}곡 더 있음`, `${more} more songs`] : songs.length === 0 ? (line ? ['여기서 기다리는 노래가 없습니다', 'No song waits here'] : ['불러오지 못함', 'Not read']) : undefined,
    };
  };

  const machine = (station: Station, i: number) => {
    const x = FIRST + i * STEP;
    const ink = INK[station.tone];
    const bins = HOLDS.map((hold) => ({ hold, songs: station.held.filter((song) => song.hold === hold) })).filter((bin) => bin.songs.length > 0);
    // Up to three bins of one machine share its place.
    const width = bins.length > 2 ? 64 : bins.length > 1 ? 94 : 150;
    const start = x - (bins.length * width + (bins.length - 1) * 8) / 2;
    const row = Math.floor((width - 14) / 21);
    return (
      <g key={station.id}>
        <a {...spot(station.href, station.id, tx(...station.title), heldTip(station, HOLDS))} data-tone={station.tone} data-passed={station.passed}>
          <rect x={x - 52} y="246" width="18" height="14" rx="3" fill={ink} />
          <circle cx={x - 43} cy="246" r="11" fill={ink} className={station.tone === 'danger' || station.tone === 'warning' ? 'f-blink' : undefined} />
          <rect className="f-body" x={x - 68} y="260" width="136" height="188" rx="16" fill={SURFACE} stroke={ink} strokeWidth="3" />
          <text x={x} y="286" fontSize={fitted(tx(...station.title), 120, 19)} fontWeight="700" textAnchor="middle" fill={FG}>
            {tx(...station.title)}
          </text>
          <rect x={x - 56} y="296" width="112" height="72" rx="10" fill={CANVAS} />
          <g transform={`translate(${x} 332)`}>{WINDOWS[station.id]}</g>
          <text x={x - 54} y="405" fontSize="28" fontWeight="700" fill={FG}>
            {line ? station.passed : '–'}
            <tspan fontSize="14" fontWeight="500" fill={MUTED} dx="3">
              {tx('곡 통과', 'through')}
            </tspan>
          </text>
          <Gear x={x + 46} y={396} ink={MUTED} turns={station.passed > 0} />
          <path d={`M${x - 50} 434H${x + 50}`} stroke={LINE} strokeWidth="6" strokeLinecap="round" strokeDasharray="10 8" />
        </a>
        {bins.map(({ hold, songs }, j) => {
          const left = start + j * (width + 8);
          const { ink: own, label } = HOLD[hold];
          return (
            <a key={hold} {...spot(songs[0]!.href, `${station.id}-${hold}`, `${tx(...station.title)}: ${tx(...label)} ${songs.length}`, heldTip(station, [hold]))} data-count={songs.length}>
              <path d={`M${left + width / 2} 462V484`} stroke={own} strokeWidth="4" strokeDasharray="5 5" />
              <rect className="f-body" x={left} y="500" width={width} height="106" rx="10" fill={CANVAS} fillOpacity="0.5" />
              {songs.slice(0, row * 3).map((song, k) => (
                <Crate key={song.id} x={left + 18 + (k % row) * 21} y={575 - Math.floor(k / row) * 21} ink={own} size={19} />
              ))}
              <path d={`M${left} 520V570a8 8 0 0 0 8 8H${left + width - 8}a8 8 0 0 0 8-8V520`} fill="none" stroke={own} strokeWidth="4" strokeLinecap="round" />
              <text x={left + width / 2} y="599" fontSize={bins.length > 2 ? 12 : 15} fontWeight="700" textAnchor="middle" fill={own}>
                {tx(...label)} {songs.length}
              </text>
            </a>
          );
        })}
      </g>
    );
  };

  const finished = line?.finished.length ?? 0;
  const total = line?.total ?? 0;
  const stageInk = line && danceOn && finished > 0 ? INK.success : INK.neutral;
  const stage = STAGE + 58;
  const stageTip: Tip = {
    title: ['손님에게 보임', 'Shown to visitors'],
    rows: (line?.finished ?? []).slice(0, NAMED).map((name) => ({ name, text: danceOn ? ['공개 중', 'shown'] : ['꺼짐', 'off'], ink: stageInk })),
    note: !line ? ['불러오지 못함', 'Not read'] : !danceOn ? ['춤 기능이 꺼져 있어 손님에게 안 보입니다', 'Dancing is switched off: visitors see none'] : finished > NAMED ? [`${finished - NAMED}곡 더 있음`, `${finished - NAMED} more songs`] : finished === 0 ? ['아직 없습니다', 'None yet'] : undefined,
  };

  return (
    <div className="relative" data-testid="factory">
      <div className="overflow-x-auto rounded-skin-lg border border-line bg-surface/50">
        <svg className="factory block h-auto w-full min-w-[56rem]" viewBox="0 0 1400 730" role="group" aria-label={tx('노래가 벨트를 타고 단계를 지나는 현황판', 'Songs riding a belt through the steps')}>
          <path d="M0 178H1400M0 616H1400" stroke={LINE} strokeWidth="2" />
          <rect y="617" width="1400" height="113" fill={CANVAS} />
          <text x="24" y="28" fontSize="16" fill={MUTED}>{tx('노래 준비', 'Songs')}</text>
          <text x="24" y="640" fontSize="16" fill={MUTED}>{tx('기계실', 'Engine room')}</text>

          {/* The tanks: what the line is fed from. */}
          <path d={`M70 164H1195M70 164V${BELT - 10}`} fill="none" stroke={LINE} strokeWidth="16" strokeLinejoin="round" />
          <path className="f-pipe" d={`M1195 164H70V${BELT - 10}`} fill="none" stroke={MUTED} strokeWidth="5" />
          {TANKS.map((id, i) => {
            const node = nodes.get(id)!;
            const x = 100 + i * 262;
            const fill = 84 * (tankLevel(id, sources) ?? (node.tone === 'success' ? 1 : 0));
            const ink = INK[node.tone];
            return (
              <a key={id} {...spot(node.href, id, `${tx(...node.title)}: ${tx(...node.value)}`, nodeTip(node))} data-tone={node.tone}>
                <path d={`M${x + 45} 134V160`} stroke={LINE} strokeWidth="16" />
                <rect className="f-body" x={x} y="44" width="90" height="94" rx="18" fill={CANVAS} stroke={ink} strokeWidth="3" />
                <rect x={x + 6} y={132 - fill} width="78" height={fill} rx={Math.min(12, fill / 2)} fill={ink} opacity="0.5" />
                <text x={x + 102} y="84" fontSize={fitted(tx(...node.title), 152, 17)} fontWeight="700" fill={FG}>{tx(...node.title)}</text>
                <text x={x + 102} y="108" fontSize={fitted(tx(...node.value), 152, 15)} fontWeight="600" fill={ink}>{tx(...node.value)}</text>
              </a>
            );
          })}

          {/* The belt, and the songs on it: more of them where more got through. */}
          <rect x="40" y={BELT} width={STAGE - 20} height="20" rx="10" fill={CANVAS} stroke={LINE} strokeWidth="3" />
          <path className={total > 0 ? 'f-belt' : undefined} d={`M52 ${BELT + 10}H${STAGE + 8}`} stroke={MUTED} strokeWidth="5" strokeDasharray="14 10" />
          {stations.map((station, i) => {
            const riding = station.passed > 0 ? Math.ceil((station.passed / stations[0]!.passed) * RIDING) : 0;
            return Array.from({ length: riding }, (_, k) => (
              <g key={`${station.id}${k}`} className="f-crate" style={{ '--f-wait': `${-9 * (k / riding + i * 0.23 + 0.4)}s` } as CSSProperties}>
                <Crate x={FIRST + i * STEP} y={BELT - 1} ink={INK.success} dancer={i > 2} />
              </g>
            ));
          })}
          {stations.map(machine)}

          <a {...spot('#/dance-songs', 'shown', `${tx('손님에게 보임', 'Shown to visitors')}: ${finished}`, stageTip)} data-count={finished}>
            <rect className="f-body" x={stage - 82} y="232" width="172" height="228" rx="16" fill={CANVAS} stroke={stageInk} strokeWidth="3" />
            <text x={stage + 4} y="262" fontSize="19" fontWeight="700" textAnchor="middle" fill={FG}>{tx('손님에게 보임', 'Visitors')}</text>
            {finished > 0 && danceOn ? (
              <>
                <path d={`M${stage - 40} 292L${stage - 70} 412H${stage + 10}zM${stage + 48} 292L${stage - 2} 412H${stage + 78}z`} fill={INK.warning} opacity="0.13" />
                <g className="f-hop"><Dancer x={stage - 28} y={380} ink={FG} size={1.45} /></g>
                <g className="f-hop" style={{ animationDelay: '-0.3s' }}><Dancer x={stage + 38} y={380} ink={INK.success} size={1.45} /></g>
              </>
            ) : (
              <text x={stage + 4} y="350" fontSize="16" textAnchor="middle" fill={MUTED}>{!line ? tx('불러오지 못함', 'Not read') : danceOn ? tx('아직 없음', 'None yet') : tx('춤 기능 꺼짐', 'Dancing is off')}</text>
            )}
            <rect x={stage - 74} y="412" width="156" height="12" rx="4" fill={color('primary')} />
            {[-56, -28, 0, 28, 56].map((dx, i) => (
              <circle key={dx} cx={stage + 4 + dx} cy="446" r="8" fill={LINE} className={finished > 0 && danceOn ? 'f-hop' : undefined} style={{ animationDelay: `${-i * 0.17}s` }} />
            ))}
            <text x={stage + 4} y="506" fontSize="34" fontWeight="700" textAnchor="middle" fill={FG}>{line ? tx(`${finished}곡`, String(finished)) : '–'}</text>
            <text x={stage + 4} y="530" fontSize="15" textAnchor="middle" fill={MUTED}>{tx(`${total}곡 중 완성`, `of ${total} finished`)}</text>
            <rect x={stage - 66} y="544" width="140" height="10" rx="5" fill={LINE} />
            <rect x={stage - 66} y="544" width={total > 0 ? (140 * finished) / total : 0} height="10" rx="5" fill={INK.success} />
          </a>

          <path d="M40 690H1360" stroke={LINE} strokeWidth="8" />
          {ROOM.map((id, i) => {
            const node = nodes.get(id)!;
            const x = 110 + i * 213;
            return (
              <a key={id} {...spot(node.href, id, `${tx(...node.title)}: ${tx(...node.value)}`, nodeTip(node))} data-tone={node.tone}>
                <rect className="f-body" x={x} y="652" width="196" height="64" rx="12" fill={SURFACE} stroke={node.tone === 'success' ? LINE : INK[node.tone]} strokeWidth="2" />
                <Gear x={x + 34} y={684} ink={INK[node.tone]} turns={node.tone === 'success'} />
                <text x={x + 62} y="680" fontSize={fitted(tx(...node.title), 128, 16)} fontWeight="700" fill={FG}>{tx(...node.title)}</text>
                <text x={x + 62} y="702" fontSize={fitted(tx(...node.value), 128, 14)} fontWeight="600" fill={INK[node.tone]}>{tx(...node.value)}</text>
              </a>
            );
          })}
        </svg>
      </div>
      {tip ? <TipBox {...tip} /> : null}
    </div>
  );
}

const TIP_WIDTH = 304;
/** Beside what the mouse is on, always inside the window; it never takes the mouse itself. */
function TipBox({ tip, at }: { tip: Tip; at: DOMRect }) {
  const tx = useTx();
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(at.top);
  useEffect(() => {
    setTop(Math.max(8, Math.min(at.top, window.innerHeight - (ref.current?.offsetHeight ?? 0) - 8)));
  }, [at, tip]);
  const right = at.right + 10;
  const left = right + TIP_WIDTH > window.innerWidth - 8 ? Math.max(8, at.left - TIP_WIDTH - 10) : right;
  return (
    <div ref={ref} style={{ left, top, width: TIP_WIDTH }} className="pointer-events-none fixed z-50 rounded-skin-md border-2 border-primary bg-canvas p-3 text-sm shadow-skin-lg" data-testid="factory-tip">
      <p className="font-display text-base font-bold">{tx(...tip.title)}</p>
      <ul className="mt-1">
        {tip.rows.map((row, i) => (
          <li key={i} className="flex justify-between gap-3 border-t border-line py-1.5">
            {row.name ? <span className="min-w-0 truncate" translate="no">{row.name}</span> : null}
            <span className={cn('font-semibold', row.name && 'max-w-[60%] shrink-0 text-end')} style={{ color: row.ink }}>{tx(...row.text)}</span>
          </li>
        ))}
      </ul>
      {tip.note ? <p className="mt-1 text-muted">{tx(...tip.note)}</p> : null}
    </div>
  );
}

const OPEN_MS = 200;
const CLOSE_MS = 300;
/** A YouTube video must not be covered, and a scan reads it off the screen: then only a press opens the map. */
const videoOpen = () => [...document.querySelectorAll('iframe')].some((frame) => /youtube(-nocookie)?\.com/.test(frame.src) && frame.getClientRects().length > 0);

/** Shows the factory over the screen while the mouse is on `children` or on the factory itself. */
export function FactoryPop({ sources, readAt, children }: { sources: MapSources | null; readAt: number | null; children: ReactNode }) {
  const tx = useTx();
  const { lang } = useAdminLang();
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const turn = (to: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const covers = to && videoOpen();
      setBlocked(covers);
      setOpen(to && !covers);
    }, to ? OPEN_MS : CLOSE_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const close = () => {
      clearTimeout(timer.current);
      setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('hashchange', close);
    };
  }, [open]);
  const issues = sources && open ? countIssues(buildMap(sources)) : null;
  return (
    // A part of the page for React also where it is drawn elsewhere: the mouse on the factory is still "in" here.
    <div onPointerEnter={(event) => event.pointerType === 'mouse' && turn(true)} onPointerLeave={() => turn(false)}>
      {children}
      {blocked ? <p className="mt-1 px-1 text-xs text-muted" data-testid="factory-blocked">{tx('영상이 열려 있어 펼치지 않습니다. 누르면 열립니다.', 'A video is open, so this stays closed. Press to open it.')}</p> : null}
      {open && sources && issues
        ? createPortal(
            <div className="fixed bottom-3 end-3 start-64 top-[4.25rem] z-40 flex flex-col gap-3 overflow-y-auto rounded-skin-lg border-2 border-primary bg-canvas p-4 shadow-skin-lg" data-testid="factory-pop">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <p className="font-display text-xl font-bold">{tx('전체 현황판', 'Live board')}</p>
                {issues.danger > 0 ? <span className="font-bold text-danger">{tx(`문제 ${issues.danger}`, `${issues.danger} wrong`)}</span> : null}
                {issues.warning > 0 ? <span className="font-bold text-warning">{tx(`내가 볼 것 ${issues.warning}`, `${issues.warning} for you`)}</span> : null}
                {issues.danger + issues.warning === 0 ? <span className="font-bold text-success">{tx('문제 없음', 'Nothing wrong')}</span> : null}
                <span className="flex flex-wrap gap-x-3 text-xs text-muted">
                  {KEY.map(([tone, ko, en]) => (
                    <span key={tone} className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: INK[tone] }} aria-hidden="true" />
                      {tx(ko, en)}
                    </span>
                  ))}
                </span>
                {readAt ? <span className="ms-auto text-xs text-muted">{formatDateTime(readAt, lang)}</span> : null}
              </div>
              <Factory sources={sources} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
