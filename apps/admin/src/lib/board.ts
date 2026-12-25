import { isUnfit, type FindSong } from './learn/finds';
import { motionItems, type MotionItem } from './learn/motion';
import { buildMap, type MapIssue, type MapNode, type MapSources, type MapTone } from './map';

type Text = [string, string];

/** The steps a dance song goes through, in order: the columns of the line. */
export const STEPS = ['karaoke', 'dance', 'timing', 'scan', 'check', 'shown'] as const;
export type StepId = (typeof STEPS)[number];
/** What a song is at one step. */
export type Cell = 'done' | 'problem' | 'you' | 'waiting' | 'none';

export interface SongRow {
  id: string;
  name: string;
  href: string;
  cells: Record<StepId, Cell>;
  /** What holds it up, or null. */
  text: Text | null;
}
export interface Station {
  id: StepId;
  title: Text;
  href: string;
  /** Songs that are past this step, of all. */
  done: number;
  total: number;
  problem: number;
  you: number;
  waiting: number;
  tone: MapTone;
}
/** The same problem on several songs, said once. */
export interface Stuck {
  tone: MapIssue['tone'];
  text: Text;
  count: number;
  example: string;
  href: string;
  where: Text;
}
export interface Line {
  stations: Station[];
  rows: SongRow[];
  songs: number;
  finished: number;
}

const TITLES: Record<StepId, Text> = {
  karaoke: ['노래방 영상', 'Karaoke video'],
  dance: ['안무 영상', 'Dance video'],
  timing: ['시간 맞추기', 'Timing'],
  scan: ['모션 스캔', 'Motion scan'],
  check: ['모션 검사', 'Motion check'],
  shown: ['손님에게 보임', 'Shown to visitors'],
};
const HREFS: Record<StepId, string> = { karaoke: '#/dance-videos/check', dance: '#/dance-videos', timing: '#/dance-videos/check', scan: '#/dance', check: '#/dance', shown: '#/dance-songs' };

const HOLD: Partial<Record<StepId, Partial<Record<Cell, Text>>>> = {
  karaoke: { problem: ['노래방 영상이 재생 안 됨', 'karaoke video does not play'] },
  dance: { waiting: ['안무 영상 찾는 차례', 'dance video to be found'] },
  timing: { you: ['듣고 O·X 누르기', 'hear it, press O or X'], waiting: ['시간 맞출 차례', 'to be timed'] },
  scan: { problem: ['동작을 읽지 못함', 'moves could not be read'], waiting: ['스캔할 차례', 'to be scanned'] },
  check: { you: ['동작 보고 O 누르기', 'see the moves, press O'] },
};

function rowOf(song: FindSong, items: readonly MotionItem[]): SongRow {
  const dances = song.finds.filter((find) => find.kind === 'dance' && find.verdict !== 'drop' && !isUnfit(find));
  const own = items.filter((item) => item.song.songVideoId === song.songVideoId);
  const has = (state: MotionItem['state']) => own.some((item) => item.state === state);
  const cells: Record<StepId, Cell> = { karaoke: 'none', dance: 'none', timing: 'none', scan: 'none', check: 'none', shown: 'none' };
  const shown = has('shown');
  if (shown) for (const step of STEPS) cells[step] = 'done';
  if (!song.playable) cells.karaoke = 'problem';
  else {
    cells.karaoke = 'done';
    if (!shown) {
      cells.dance = dances.length > 0 ? 'done' : 'waiting';
      if (dances.length > 0) cells.timing = dances.some((find) => find.verdict === 'use') ? 'done' : dances.some((find) => find.sound !== '' && find.sound !== 'sure') ? 'you' : 'waiting';
      if (cells.timing === 'done') cells.scan = has('check') ? 'done' : has('failed') ? 'problem' : 'waiting';
      if (has('check')) [cells.scan, cells.check] = ['done', 'you'];
    }
  }
  const at = STEPS.find((step) => cells[step] !== 'done' && cells[step] !== 'none');
  const held = own.find((item) => item.state === 'failed' || item.state === 'check');
  return {
    id: song.songVideoId,
    name: song.title || song.songVideoId,
    href: (at === 'scan' || at === 'check') && held ? `#/dance/${held.song.songVideoId}/${held.find.danceVideoId}` : at ? `#/dance-videos/check/${song.songVideoId}/dance` : '#/dance-songs',
    cells,
    text: at ? (HOLD[at]?.[cells[at]] ?? null) : null,
  };
}

const steps = (row: SongRow) => STEPS.filter((step) => row.cells[step] === 'done').length;

export function danceLine({ finds, learned, links, attempts }: MapSources): Line | null {
  if (!finds || !learned || !links || !attempts) return null;
  const items = motionItems(finds, learned, links, attempts);
  const rows = finds.map((song) => rowOf(song, items));
  const stations = STEPS.map((id): Station => {
    const n = (cell: Cell) => rows.filter((row) => row.cells[id] === cell).length;
    const [done, problem, you, waiting] = [n('done'), n('problem'), n('you'), n('waiting')];
    return { id, title: TITLES[id], href: HREFS[id], done, total: rows.length, problem, you, waiting, tone: problem > 0 ? 'danger' : you > 0 ? 'warning' : waiting > 0 ? 'primary' : done > 0 ? 'success' : 'neutral' };
  });
  const finished = rows.filter((row) => row.cells.shown === 'done').length;
  // Furthest along first: the song nearest to its end is what to look at. Finished ones last.
  const order = (row: SongRow) => (row.cells.shown === 'done' ? -1 : steps(row));
  return { stations, rows: [...rows].sort((a, b) => order(b) - order(a)), songs: rows.length, finished };
}

/** Everything that holds something up, each reason once with how many it is about. */
export function stuckOf(sources: MapSources): Stuck[] {
  const out = new Map<string, Stuck>();
  for (const node of buildMap(sources).flatMap((lane) => lane.nodes)) {
    for (const issue of node.issues) {
      const key = `${node.id}>${issue.text[1]}`;
      const known = out.get(key);
      if (known) known.count += 1;
      else out.set(key, { tone: issue.tone, text: issue.text, count: 1, example: issue.name ?? '', href: issue.href, where: node.title });
    }
  }
  return [...out.values()].sort((a, b) => Number(b.tone === 'danger') - Number(a.tone === 'danger') || b.count - a.count);
}

export const nodeById = (sources: MapSources, id: string): MapNode => buildMap(sources).flatMap((lane) => lane.nodes).find((node) => node.id === id)!;
