'use client';

import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode, type SVGProps } from 'react';
import { createPortal } from 'react-dom';
import { Notice, cn } from '@gk/ui';
import { adminApi } from '@/lib/api';
import { EMPTY_STATIONS, PARTS, STEPS, factoryLine, faultCounts, fittedText, tankLevel, type FactoryLine, type PartId, type PartState, type Product, type Station, type StepId } from '@/lib/board';
import { buildMap, countIssues, type MapNode, type MapSources, type MapTone } from '@/lib/map';
import { canShareTab, notShared, shareThisTab } from '@/lib/learn-capture';
import { workingHere } from '@/lib/running';
import { SHARING_EVENT, passSharing, runLog } from '@/lib/learn/run-log';
import { formatDateTime, useAdminLang, useTx } from '@/lib/tx';
import { useSiteMap } from './map-context';
import './factory.css';

type Text = [string, string];
const color = (name: string) => `rgb(var(--gk-color-${name}))`;
export const INK: Record<MapTone, string> = { danger: color('danger'), warning: color('warning'), primary: color('primary-text'), success: color('success'), neutral: color('muted') };
const FG = color('fg');
export const MUTED = color('muted');
const LINE = color('line');
export const CANVAS = color('canvas');
const SURFACE = color('surface');
const PART: Record<PartId, { mark: string; label: Text }> = {
  karaoke: { mark: '♪', label: ['노래방 영상', 'Karaoke video'] },
  mv: { mark: '▶', label: ['뮤직비디오', 'Music video'] },
  dance: { mark: '♬', label: ['검수된 춤', 'Checked dance'] },
};
const PART_INK: Record<PartState, string> = { ok: INK.success, weak: INK.warning, missing: INK.danger };
/** D-245: a set is whole without its music video: one that is not there yet is no fault. */
const partInk = (one: Product, part: PartId): string => (part === 'mv' && one.film ? INK.neutral : PART_INK[one.parts[part]]);
const KEY: Array<[MapTone, string, string]> = [['success', '돌아감·정상', 'Running, fine'], ['primary', '시작을 기다림', 'To be started'], ['warning', '내가 볼 것', 'For you'], ['danger', '막힘', 'Stuck'], ['neutral', '쉬는 중·꺼짐', 'Idle, off']];

/** Drawing units: the first machine, from one to the next (also in factory.css), the top of the belt. */
const FIRST = 112;
const STEP = 158;
const BELT = 420;
/** Behind the machines: where a set is packed, and the two stores. */
const PACK = FIRST + STEPS.length * STEP;
const STORE = 1162;
/** Songs named in the box beside the mouse; crates on the belt before and behind a machine that runs. */
const NAMED = 6;
const RIDING = 2;
/** While the board is seen, who works is asked this often. */
const ASK_MS = 10_000;

/** One line of text that always fits into `width`. */
function Line({ text: full, width, size, ...rest }: { text: string; width: number; size: number } & Omit<SVGProps<SVGTextElement>, 'width' | 'children' | 'fontSize'>) {
  const { text, fontSize } = fittedText(full, width, size);
  return (
    <text {...rest} fontSize={fontSize}>
      {text}
    </text>
  );
}

interface Tip {
  title: Text;
  rows: Array<{ name: string; text: Text; ink: string }>;
  note?: Text;
  /** Whether the machine runs, or why not. */
  state?: Text | null;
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

/** Asks who works while the board is open and seen. */
export function useRunningWatch() {
  const { askRunning } = useSiteMap();
  useEffect(() => {
    void askRunning();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void askRunning();
    }, ASK_MS);
    return () => clearInterval(timer);
  }, [askRunning]);
}

const PACKED_MS = 9_000;
/** The set that was finished since the board was last read: shown being packed for a moment. */
const placeOf = (one: Product): string => `${one.faults.length > 0 ? 'review' : 'products'} ${one.id}`;

function useJustPacked(line: FactoryLine | null): Product | null {
  const known = useRef<ReadonlySet<string> | null>(null);
  const [packed, setPacked] = useState<Product | null>(null);
  const products = line?.products;
  // One that is not whole is seen to go to the other store.
  const weak = line?.review.filter((one) => one.shown);
  const ids = products && [...products, null, ...weak!].map((one) => one?.id ?? '|').join(' ');
  useEffect(() => {
    if (!products) return;
    const now = [...products, ...weak!];
    const fresh = known.current && now.find((one) => !known.current!.has(placeOf(one)));
    known.current = new Set(now.map(placeOf));
    if (!fresh) return;
    setPacked(fresh);
    const timer = setTimeout(() => setPacked(null), PACKED_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by what is in the store, not by each reading of it
  }, [ids]);
  return packed;
}

/** What is seen at work in the window of each machine. */
export const WINDOWS: Record<StepId, ReactNode> = {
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
  mv: (
    <>
      <rect x="-38" y="-24" width="76" height="48" rx="4" fill={CANVAS} stroke={FG} strokeWidth="3" />
      <path className="f-film" d="M-32-17H32M-32 17H32" stroke={INK.warning} strokeWidth="5" strokeDasharray="6 6" />
      <path d="M-7-9V9L9 0z" fill={FG} />
    </>
  ),
};

const TANKS = ['work', 'search', 'review', 'pronunciation'];

/** A whole set, packed: the three marks on it are what is inside. */
function Parcel({ x, y, size = 1, ink = INK.success }: { x: number; y: number; size?: number; ink?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <rect x="-17" y="-34" width="34" height="34" rx="4" fill={ink} />
      <path d="M0-34V0M-17-21H17" stroke={CANVAS} strokeOpacity="0.45" strokeWidth="4" />
      <path d="M0-34C-10-46-16-36 0-34C16-36 10-46 0-34" fill="none" stroke={ink} strokeWidth="3" />
    </g>
  );
}

/** The last machine: the parts of a set come together, the lid goes on, and the parcel leaves for the store. */
function Packing({ packed }: { packed: Product | null }) {
  const tx = useTx();
  const ink = !packed ? INK.neutral : packed.faults.length > 0 ? INK.warning : INK.success;
  return (
    <g data-testid="factory-packing" data-packed={packed?.id ?? ''}>
      <rect x={PACK - 68} y="240" width="136" height="188" rx="16" fill={SURFACE} stroke={ink} strokeWidth="3" />
      <Line x={PACK} y="266" text={tx('세트 포장', 'Packing')} width={120} size={19} fontWeight="700" textAnchor="middle" fill={FG} />
      <rect x={PACK - 56} y="276" width="112" height="92" rx="10" fill={CANVAS} />
      {packed ? (
        <g key={packed.id}>
          {PARTS.map((part, k) => (
            <text key={part} className="f-part" style={{ '--f-wait': `${k * 0.7}s` } as CSSProperties} x={PACK - 32 + k * 32} y="304" fontSize="22" fontWeight="700" textAnchor="middle" fill={partInk(packed, part)}>{PART[part].mark}</text>
          ))}
          <g className={packed.faults.length > 0 ? 'f-parcel f-astray' : 'f-parcel'}>{packed.faults.length > 0 ? <Crate x={PACK} y={362} ink={ink} size={34} /> : <Parcel x={PACK} y={362} size={1.1} />}</g>
        </g>
      ) : (
        <text x={PACK} y="328" fontSize="14" fontWeight="600" textAnchor="middle" fill={MUTED}>{tx('노래방·춤이 되면', 'Karaoke and dance')}</text>
      )}
      {!packed ? <text x={PACK} y="347" fontSize="14" fontWeight="600" textAnchor="middle" fill={MUTED}>{tx('포장', 'make a set')}</text> : null}
      {PARTS.map((part, k) => (
        <g key={part}>
          <text x={PACK - 58} y={386 + k * 17} fontSize="13" fill={packed ? partInk(packed, part) : MUTED} fontWeight="600">{PART[part].mark} {tx(...PART[part].label)}</text>
          {packed ? <text x={PACK + 56} y={386 + k * 17} fontSize="13" fontWeight="700" textAnchor="end" fill={partInk(packed, part)}>{packed.parts[part] === 'ok' ? '✓' : part === 'mv' ? '–' : '!'}</text> : null}
        </g>
      ))}
    </g>
  );
}

const ROOM = ['server', 'rooms', 'errors', 'microphone', 'skins', 'ads'];

/**
 * D-164 — 전체 현황판: dance songs ride a belt through five machines to the stage of the visitors.
 * What did not get through lies in the bins under its machine. D-166: only a machine that a program
 * works at this moment moves, with the belt at it; the others stand still and say why.
 */
export function Factory({ sources, onStop }: { sources: MapSources; /** This window does the work: the switch stops it at once. */ onStop?: () => void }) {
  const tx = useTx();
  useRunningWatch();
  const [said, setSaid] = useState<Text | null>(null);
  const [tip, setTip] = useState<{ tip: Tip; at: DOMRect } | null>(null);
  const line: FactoryLine | null = factoryLine(sources);
  const nodes = new Map(buildMap(sources).flatMap((lane) => lane.nodes).map((node) => [node.id, node]));
  const stations = line?.stations ?? EMPTY_STATIONS;
  /** Karaoke videos are being played one after another in the review. */
  const reviewing = sources.running?.some((one) => one.step === 'review') ?? false;
  const packed = useJustPacked(line);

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
  const more = (n: number): Text | undefined => (n > NAMED ? [`${n - NAMED}곡 더 있음`, `${n - NAMED} more songs`] : undefined);
  const heldTip = (station: Station): Tip => ({
    title: station.title,
    rows: station.held.slice(0, NAMED).map((song) => ({ name: song.name, text: song.text, ink: INK.primary })),
    note: more(station.held.length) ?? (station.held.length > 0 ? undefined : line ? ['여기서 기다리는 노래가 없습니다', 'No song waits here'] : ['불러오지 못함', 'Not read']),
  });

  const machine = (station: Station, i: number) => {
    const x = FIRST + i * STEP;
    const ink = INK[station.tone];
    const runs = station.state === 'running';
    const [top, below] = station.sign ? [tx(station.sign[0][0], station.sign[1][0]), tx(station.sign[0][1], station.sign[1][1])] : ['', ''];
    const word = runs ? tx('돌아가는 중', 'Running') : station.state === 'stopped' ? tx('■ 멈춤', '■ Stopped') : station.state === 'queued' ? tx('다음 차례', 'In turn') : station.state === 'idle' ? tx('쉬는 중', 'Idle') : tx('모름', 'Not known');
    const songs = station.held;
    return (
      <g key={station.id}>
        <a {...spot(`#/map/${station.id}`, station.id, `${tx(...station.title)}: ${word} ${runs ? station.now : `${top} ${below}`}`.trim(), { ...heldTip(station), state: runs ? [`돌아가는 중${station.now && ` · ${station.now}`}`, `Running${station.now && ` · ${station.now}`}`] : station.sign && [station.sign[0].join(' '), station.sign[1].join(' ')] })} data-tone={station.tone} data-passed={station.passed} data-state={station.state}>
          <rect x={x - 52} y="226" width="18" height="14" rx="3" fill={ink} />
          <circle cx={x - 43} cy="226" r="11" fill={ink} className={runs ? 'f-blink' : undefined} />
          {runs ? <text x={x + 14} y="230" fontSize="16" fontWeight="700" textAnchor="middle" fill={ink}>{word}</text> : null}
          <rect className="f-body" x={x - 68} y="240" width="136" height="188" rx="16" fill={SURFACE} stroke={ink} strokeWidth="3" />
          <Line x={x} y="266" text={tx(...station.title)} width={120} size={19} fontWeight="700" textAnchor="middle" fill={FG} />
          <rect x={x - 56} y="276" width="112" height="72" rx="10" fill={CANVAS} />
          {runs ? (
            <g transform={`translate(${x} 312)`}>{WINDOWS[station.id]}</g>
          ) : (
            <g fontWeight="700" textAnchor="middle">
              <rect x={x - 56} y="276" width="112" height="24" rx="8" fill={ink} />
              <text x={x} y="294" fontSize="16" fill={CANVAS}>{word}</text>
              <Line x={x} y="320" text={top} width={106} size={14} fill={FG} />
              <Line x={x} y="339" text={below} width={106} size={14} fill={FG} />
            </g>
          )}
          <text x={x - 54} y="385" fontSize="28" fontWeight="700" fill={FG}>
            {line ? station.passed : '–'}
            <tspan fontSize="14" fontWeight="500" fill={MUTED} dx="3">
              {tx('통과', 'through')}
            </tspan>
          </text>
          <Gear x={x + 46} y={376} ink={runs ? INK.success : LINE} turns={runs} />
          <path d={`M${x - 50} 414H${x + 50}`} stroke={LINE} strokeWidth="6" strokeLinecap="round" strokeDasharray="10 8" />
        </a>
        {songs.length > 0 ? (
          <a {...spot(songs[0]!.href, `${station.id}-waiting`, `${tx(...station.title)}: ${tx('차례 기다림', 'Waiting')} ${songs.length}`, heldTip(station))} data-count={songs.length}>
            <path d={`M${x} 442V460`} stroke={INK.primary} strokeWidth="4" strokeDasharray="5 5" />
            <rect className="f-body" x={x - 66} y="466" width="132" height="102" rx="10" fill={CANVAS} fillOpacity="0.5" />
            {songs.slice(0, 15).map((song, k) => (
              <Crate key={song.id} x={x - 44 + (k % 5) * 22} y={538 - Math.floor(k / 5) * 21} ink={INK.primary} size={19} />
            ))}
            <path d={`M${x - 64} 480V533a8 8 0 0 0 8 8H${x + 56}a8 8 0 0 0 8-8V480`} fill="none" stroke={INK.primary} strokeWidth="4" strokeLinecap="round" />
            <text x={x} y="561" fontSize="15" fontWeight="700" textAnchor="middle" fill={INK.primary}>
              {tx('차례 기다림', 'Waiting')} {songs.length}
            </text>
          </a>
        ) : null}
      </g>
    );
  };

  const products = line?.products ?? [];
  const review = line?.review ?? [];
  const working = (sources.running?.length ?? 0) > 0;
  const faults = faultCounts(review);
  const productTip = (title: Text, list: readonly Product[], empty: Text): Tip => ({
    title,
    rows: list.slice(0, NAMED).map((one) => ({ name: one.name, text: one.faults[0] ? [one.faults.map((fault) => fault.text[0]).join(', '), one.faults.map((fault) => fault.text[1]).join(', ')] : ['한 세트 완성', 'a whole set'], ink: one.faults[0] ? INK.warning : INK.success })),
    note: !line ? ['불러오지 못함', 'Not read'] : (more(list.length) ?? (list.length === 0 ? empty : undefined)),
  });

  return (
    <div className="relative" data-testid="factory">
      <div className="overflow-x-auto rounded-skin-lg border border-line bg-surface/50">
        <svg className="factory block h-auto w-full min-w-[56rem]" viewBox="0 0 1400 730" role="group" aria-label={tx('노래가 벨트를 타고 단계를 지나는 현황판', 'Songs riding a belt through the steps')}>
          <path d="M0 178H1400M0 616H1400" stroke={LINE} strokeWidth="2" />
          <rect y="617" width="1400" height="113" fill={CANVAS} />
          <text x="24" y="640" fontSize="16" fill={MUTED}>{tx('기계실', 'Engine room')}</text>

          {/* The tanks: what the line is fed from. */}
          <path d={`M330 160H1210M330 160H26V${BELT - 6}`} fill="none" stroke={LINE} strokeWidth="14" strokeLinejoin="round" />
          <path className={reviewing ? 'f-pipe' : undefined} d={`M1210 160H26V${BELT - 6}`} fill="none" stroke={reviewing ? INK.success : MUTED} strokeWidth="5" strokeDasharray="4 14" strokeLinecap="round" opacity={reviewing ? 1 : 0.5} />
          {TANKS.map((id, i) => {
            const node = nodes.get(id)!;
            const x = 356 + i * 262;
            const fill = 84 * (tankLevel(id, sources) ?? (node.tone === 'success' ? 1 : 0));
            const ink = INK[node.tone];
            return (
              <a key={id} {...spot(node.href, id, `${tx(...node.title)}: ${tx(...node.value)}`, nodeTip(node))} data-tone={node.tone}>
                <path d={`M${x + 45} 124V156`} stroke={LINE} strokeWidth="16" />
                <rect className="f-body" x={x} y="34" width="90" height="94" rx="18" fill={CANVAS} stroke={ink} strokeWidth="3" />
                <rect x={x + 6} y={122 - fill} width="78" height={fill} rx={Math.min(12, fill / 2)} fill={ink} opacity="0.5" />
                <Line x={x + 102} y="74" text={tx(...node.title)} width={152} size={17} fontWeight="700" fill={FG} />
                <Line x={x + 102} y="98" text={tx(...node.value)} width={152} size={15} fontWeight="600" fill={ink} />
                {id === 'review' && reviewing ? <text x={x + 102} y="120" fontSize="14" fontWeight="700" fill={INK.success}>{tx('돌아가는 중', 'Running')}</text> : null}
              </a>
            );
          })}
          <Power onStop={onStop} on={working} known={sources.running !== null} left={line?.waiting ?? 0} onSay={setSaid} />

          {/* The belt moves, with songs on it, only at a machine that runs. */}
          <rect x="16" y={BELT} width={PACK - 16} height="20" rx="10" fill={CANVAS} stroke={LINE} strokeWidth="3" />
          <path d={`M28 ${BELT + 10}H${PACK - 12}`} stroke={LINE} strokeWidth="5" strokeDasharray="14 10" />
          {stations.map((station, i) => {
            if (station.state !== 'running') return null;
            const x = FIRST + i * STEP;
            const from = x - (i > 0 ? STEP : 84);
            return (
              <g key={station.id} data-testid="factory-moving">
                <path d={`M${from} ${BELT + 10}H${x + STEP - 20}`} stroke={CANVAS} strokeWidth="8" />
                <path className="f-belt" d={`M${from} ${BELT + 10}H${x + STEP - 20}`} stroke={INK.success} strokeWidth="5" />
                {(i > 0 ? [x - STEP, x] : [x]).flatMap((start) =>
                  Array.from({ length: RIDING }, (_, k) => (
                    <g key={`${start}${k}`} className="f-crate" style={{ '--f-wait': `${-7 * (k / RIDING + 0.45)}s` } as CSSProperties}>
                      <Crate x={start} y={BELT - 1} ink={INK.success} dancer={i > 2} />
                    </g>
                  )),
                )}
              </g>
            );
          })}

          {/* What the program cannot go on with leaves the line for the review store. */}
          <path d={`M${FIRST - 60} 590H${STORE}`} stroke={LINE} strokeWidth="12" strokeLinecap="round" />
          <path className={working ? 'f-pipe' : undefined} d={`M${FIRST - 60} 590H${STORE}`} stroke={review.length > 0 ? INK.warning : MUTED} strokeWidth="4" strokeDasharray="4 14" strokeLinecap="round" />
          <path d={`M${PACK + 66} 330H${STORE + 8}M${PACK} 428V590`} stroke={LINE} strokeWidth="12" fill="none" />
          <path className={packed?.faults.length === 0 ? 'f-pipe' : undefined} d={`M${PACK + 66} 330H${STORE + 8}`} stroke={INK.success} strokeWidth="4" strokeDasharray="4 14" strokeLinecap="round" fill="none" />
          <path className={working ? 'f-pipe' : undefined} d={`M${PACK} 428V590`} stroke={INK.warning} strokeWidth="4" strokeDasharray="4 14" strokeLinecap="round" fill="none" />
          {stations.map(machine)}
          <Packing packed={packed} />

          <a {...spot('#/map', 'products', `${tx('제품 창고', 'Finished sets')}: ${products.length}`, productTip(['제품 창고', 'Finished sets'], products, ['아직 완성된 세트가 없습니다', 'No whole set yet']))} data-count={products.length}>
            <path d={`M${STORE - 4} 232L${STORE + 110} 182L${STORE + 224} 232z`} fill={SURFACE} stroke={INK.success} strokeWidth="3" strokeLinejoin="round" />
            <rect className="f-body" x={STORE} y="230" width="220" height="172" rx="8" fill={CANVAS} stroke={INK.success} strokeWidth="3" />
            <text x={STORE + 110} y="223" fontSize="17" fontWeight="700" textAnchor="middle" fill={FG}>{tx('제품 창고', 'Finished sets')}</text>
            <text x={STORE + 14} y="268" fontSize="30" fontWeight="700" fill={INK.success}>{line ? products.length : '–'}<tspan fontSize="15" fill={MUTED} dx="4">{tx(`세트 / ${line?.total ?? 0}곡`, `of ${line?.total ?? 0}`)}</tspan></text>
            <path d={`M${STORE + 10} 332H${STORE + 210}M${STORE + 10} 390H${STORE + 210}`} stroke={LINE} strokeWidth="5" />
            {products.slice(0, 10).map((one, k) => <Parcel key={one.id} x={STORE + 32 + (k % 5) * 39} y={(k < 5 ? 388 : 330)} />)}
            {line && products.length === 0 ? <text x={STORE + 110} y="366" fontSize="14" textAnchor="middle" fill={MUTED}>{tx('아직 완성된 세트가 없음', 'No whole set yet')}</text> : null}
          </a>
          <a {...spot('#/map', 'review-store', `${tx('검수 대상 창고', 'To be looked at')}: ${review.length}`, productTip(['검수 대상 창고', 'To be looked at'], review, ['검수할 것이 없습니다', 'Nothing to look at']))} data-count={review.length}>
            <rect className="f-body" x={STORE} y="420" width="220" height="184" rx="8" fill={CANVAS} stroke={review.length > 0 ? INK.warning : INK.neutral} strokeWidth="3" />
            <text x={STORE + 14} y="446" fontSize="18" fontWeight="700" fill={FG}>{tx('검수 대상 창고', 'To be looked at')}</text>
            <text x={STORE + 14} y="480" fontSize="28" fontWeight="700" fill={review.length > 0 ? INK.warning : MUTED}>{line ? review.length : '–'}<tspan fontSize="15" fill={MUTED} dx="4">{tx('곡', 'songs')}</tspan></text>
            {review.slice(0, 5).map((one, k) => <Crate key={one.id} x={STORE + 104 + k * 24} y={480} ink={INK.warning} size={20} />)}
            {faults.slice(0, faults.length > 5 ? 4 : 5).map(({ text, songs }, k) => (
              <g key={text[0]}>
                <Line x={STORE + 14} y={504 + k * 20} text={tx(...text)} width={168} size={14} fill={FG} />
                <text x={STORE + 206} y={504 + k * 20} fontSize="14" fontWeight="700" textAnchor="end" fill={INK.warning}>{songs}</text>
              </g>
            ))}
            {faults.length > 5 ? <text x={STORE + 14} y="584" fontSize="14" fill={MUTED}>{tx(`그 밖의 이유 ${faults.length - 4}가지`, `${faults.length - 4} other reasons`)}</text> : null}
          </a>

          <path d="M40 690H1360" stroke={LINE} strokeWidth="8" />
          {ROOM.map((id, i) => {
            const node = nodes.get(id)!;
            const x = 110 + i * 213;
            return (
              <a key={id} {...spot(node.href, id, `${tx(...node.title)}: ${tx(...node.value)}`, nodeTip(node))} data-tone={node.tone}>
                <rect className="f-body" x={x} y="652" width="196" height="64" rx="12" fill={SURFACE} stroke={node.tone === 'success' ? LINE : INK[node.tone]} strokeWidth="2" />
                <Gear x={x + 34} y={684} ink={INK[node.tone]} turns={id === 'server' ? node.tone === 'success' : id === 'rooms' && (sources.rooms?.total ?? 0) > 0} />
                <Line x={x + 62} y="680" text={tx(...node.title)} width={128} size={16} fontWeight="700" fill={FG} />
                <Line x={x + 62} y="702" text={tx(...node.value)} width={128} size={14} fontWeight="600" fill={INK[node.tone]} />
              </a>
            );
          })}
        </svg>
      </div>
      {said ? (
        <div className="mt-2">
          <Notice tone="warning" testId="factory-said">{tx(...said)}</Notice>
        </div>
      ) : null}
      {tip ? <TipBox {...tip} /> : null}
    </div>
  );
}

const NO_SOUND: Text = ['탭의 소리가 공유되지 않아 시간을 맞출 수 없습니다. 다시 눌러 공유 창에서 "탭 오디오도 공유"를 켜 주세요.', 'The sound of the tab is not shared, so nothing can be timed. Press again and tick "Also share tab audio".'];

/**
 * D-193 — the switch of the whole factory. On: this tab is shared (the browser asks, only on a press),
 * and the factory screen does everything in turn, with the video it works on in it (D-196). Off: the window that works hears it within seconds.
 * D-223: it is the switch of this computer. While only another one works it switches this one on too;
 * a device that cannot work itself (a tablet) switches all of them off.
 */
function Power({ on, known, left, onSay, onStop }: { on: boolean; known: boolean; left: number; onSay: (text: Text | null) => void; onStop?: () => void }) {
  const tx = useTx();
  const { askRunning } = useSiteMap();
  const [busy, setBusy] = useState(false);
  const can = canShareTab();
  const here = onStop ? null : workingHere();
  const join = on && can && !onStop && here === null;
  const ink = join ? INK.primary : on ? INK.success : known && can ? INK.danger : INK.neutral;
  useEffect(() => setBusy(false), [on]);
  const press = async () => {
    if (busy || !known) return;
    onSay(null);
    setBusy(true);
    if (on && onStop) return onStop();
    if (on && !join) {
      await adminApi('/running/stop', { method: 'POST', body: can && here ? { window: here } : {} }).catch(() => {
        setBusy(false);
        onSay(['멈추라는 말을 전하지 못했습니다. 다시 눌러 주세요.', 'It could not be told to stop. Press again.']);
      });
      return void askRunning();
    }
    const stream = can ? await shareThisTab().catch(() => null) : null;
    setBusy(false);
    if (!stream) return onSay(notShared());
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((track) => track.stop());
      return onSay(NO_SOUND);
    }
    runLog.begin();
    passSharing(stream, 'factory');
    window.location.hash = '#/map';
  };
  const below: Text = busy ? (on && !join ? ['멈추는 중', 'Stopping'] : ['공유 창에서 허용', 'Allow the sharing']) : join ? ['다른 PC가 도는 중', 'Another PC runs'] : on ? (can ? ['누르면 멈춤', 'Press to stop'] : ['누르면 모두 멈춤', 'Press to stop all']) : !known ? ['상태 모름', 'Not known'] : can ? ['지금 꺼져 있음', 'It is off now'] : ['PC에서 켜 주세요', 'Switch on at a PC'];
  return (
    <g
      role="button"
      tabIndex={0}
      aria-pressed={on && !join}
      data-join={join || undefined}
      aria-label={`${tx('공장 전원', 'Factory power')}: ${join ? tx('다른 PC에서 켜짐, 이 PC는 꺼짐', 'on at another PC, off at this one') : on ? tx('켜짐', 'on') : tx('꺼짐', 'off')}`}
      data-testid="factory-power"
      className="f-power"
      onClick={() => void press()}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        void press();
      }}
    >
      <rect className="f-body" x="50" y="20" width="270" height="120" rx="20" fill={SURFACE} stroke={ink} strokeWidth="3" />
      <circle cx="112" cy="80" r="46" fill={CANVAS} stroke={LINE} strokeWidth="6" />
      <circle cx="112" cy="80" r="35" fill={ink} />
      <path d="M112 58V78M99 66A18 18 0 1 0 125 66" fill="none" stroke={CANVAS} strokeWidth="6" strokeLinecap="round" />
      <text x="172" y="66" fontSize="22" fontWeight="700" fill={FG}>{join ? tx('이 PC도 켜기', 'This PC too') : on ? tx('공장 도는 중', 'Running') : tx('공장 켜기', 'Switch on')}</text>
      <text x="172" y="92" fontSize="15" fontWeight="600" fill={ink}>{tx(...below)}</text>
      <text x="172" y="114" fontSize="14" fill={MUTED}>{tx(`차례 기다림 ${left}곡`, `${left} songs wait`)}</text>
    </g>
  );
}

/** How many machines run, stand still and have nothing to do. */
export function MachineCount({ sources }: { sources: MapSources }) {
  const tx = useTx();
  const stations = factoryLine(sources)?.stations;
  if (!stations || !sources.running) return <span className="font-bold text-muted" data-testid="factory-count">{tx('기계 상태를 불러오지 못함', 'Machines not read')}</span>;
  const n = (state: Station['state']) => stations.filter((station) => station.state === state).length;
  const packing = sources.running.some((one) => one.step === 'pack');
  const [runs, queued, stopped, idle] = [n('running'), n('queued'), n('stopped'), n('idle')];
  return (
    <span className={cn('rounded-skin-pill border px-3 py-1 text-sm font-bold', runs > 0 || packing ? 'border-success text-success' : stopped > 0 ? 'border-danger text-danger' : 'border-line text-muted')} data-testid="factory-count" data-running={runs} data-stopped={stopped}>
      {[packing ? tx('끝난 곡을 창고로 보내는 중', 'Finished work goes to its store') : runs > 0 ? tx(`돌아가는 기계 ${runs}대`, `${runs} running`) : tx('돌아가는 기계 없음', 'None running'), queued > 0 ? tx(`다음 차례 ${queued}대`, `${queued} in turn`) : '', stopped > 0 ? tx(`멈춘 기계 ${stopped}대`, `${stopped} stopped`) : '', idle > 0 ? tx(`쉬는 기계 ${idle}대`, `${idle} idle`) : ''].filter(Boolean).join(' · ')}
    </span>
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
      {tip.state ? <p className="text-muted">{tx(...tip.state)}</p> : null}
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
    window.addEventListener(SHARING_EVENT, close);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('hashchange', close);
      window.removeEventListener(SHARING_EVENT, close);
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
                <MachineCount sources={sources} />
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
