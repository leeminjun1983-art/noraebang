import { describe, expect, it } from 'vitest';
import { DIFFICULTIES, STANCE, completePose, mirrorRig, practiceTimeline, solvePose, timelinePose, type RigState } from '@gk/dance-coach';
import {
  BASIC_CHARACTER,
  BASIC_CHARACTER_ID,
  CHARACTERS,
  CHARACTER_IDS,
  CharacterStage,
  DEFAULT_RENDER_OPTIONS,
  SLOW_FRAME_MS,
  SLOW_WINDOW,
  buildFigure,
  VIEW,
  createProjection,
  shadowUnder,
  viewHeight,
  defaultCharacterCatalog,
  figureBounds,
  getCharacter,
  paintFigure,
  resolveCharacter,
  crewCharacters,
  sanitizeCharacterCatalog,
  shade,
  validateCharacter,
  type Canvas2dLike,
  type CharacterRenderer,
  type Part,
  type StageEnvironment,
  type StageNotice,
} from './index';

const REST = solvePose(STANCE);

describe('character definitions [F-M13-01]', () => {
  it('offers the five characters of the work order, the five of D-166 and the ten of D-205, all valid', () => {
    expect(CHARACTER_IDS).toEqual(['basic', 'idol', 'haru', 'ninja', 'animal', 'bella', 'robot', 'mori', 'cherry', 'rena', 'luna', 'kai', 'teo', 'ming', 'elia', 'leo', 'zara', 'momo', 'neo', 'hangyeol']);
    for (const spec of CHARACTERS) expect(validateCharacter(spec), spec.id).toEqual([]);
    expect(getCharacter('robot')!.sleeves).toBe('none');
    expect(getCharacter('nobody')).toBeNull();
    expect(BASIC_CHARACTER.id).toBe(BASIC_CHARACTER_ID);
    expect(validateCharacter({ ...BASIC_CHARACTER, id: 'Bad Id', colors: { ...BASIC_CHARACTER.colors, skin: 'red' }, build: { ...BASIC_CHARACTER.build, arm: 3 } })).toEqual(['id', 'build.arm', 'colors.skin']);
  });

  it('looks different from each other', () => {
    const looks = CHARACTERS.map((spec) => JSON.stringify(buildFigure(spec, REST).map((part) => [part.kind, part.color])));
    expect(new Set(looks).size).toBe(CHARACTERS.length);
  });
});

describe('appearance and motion are separate [F-M13-02]', () => {
  it('contains no motion: a character is drawn from the joints of the common rig only', () => {
    for (const spec of CHARACTERS) {
      expect(Object.keys(spec).sort(), spec.id).toEqual(['build', 'colors', 'extras', 'eyes', 'head', 'id', 'proportions', 'sleeves', 'torso', 'trousers']);
    }
  });

  it('lets every character dance every move of every difficulty', () => {
    for (const spec of CHARACTERS) {
      const signature = (parts: Part[]) => parts.map((part) => `${part.kind}:${part.color}`).join('|');
      const first = signature(buildFigure(spec, solvePose(STANCE, spec.proportions)));
      for (const difficulty of DIFFICULTIES) {
        const timeline = practiceTimeline(difficulty);
        for (let beat = 0; beat < timeline.beats; beat += 0.5) {
          const rig = solvePose(timelinePose(timeline, beat), spec.proportions);
          const parts = buildFigure(spec, rig);
          // the same shapes in the same order for every pose: a view can keep its objects
          expect(signature(parts)).toBe(first);
          const { min, max } = figureBounds(parts);
          for (const value of [...min, ...max]) expect(Number.isFinite(value)).toBe(true);
          // on or above the floor, and inside the slice the views show
          expect(min[1]).toBeGreaterThan(-0.03);
          expect(max[1]).toBeLessThan(1.42);
          expect(Math.max(Math.abs(min[0]), Math.abs(max[0]))).toBeLessThan(0.75);
        }
      }
    }
  });

  it('follows the joints: moving an arm moves the arm shapes, mirroring swaps the sides', () => {
    const up = solvePose(completePose({ armRaiseL: 170, elbowL: 0 }));
    const top = (rig: RigState) => figureBounds(buildFigure(BASIC_CHARACTER, rig)).max[1];
    expect(top(up)).toBeGreaterThan(top(REST) + 0.12);
    const bounds = figureBounds(buildFigure(BASIC_CHARACTER, solvePose(completePose({ armRaiseL: 90, elbowL: 0, armSwingL: 0 }))));
    const mirrored = figureBounds(buildFigure(BASIC_CHARACTER, mirrorRig(solvePose(completePose({ armRaiseL: 90, elbowL: 0, armSwingL: 0 })))));
    expect(bounds.max[0]).toBeGreaterThan(-bounds.min[0] + 0.15);
    expect(mirrored.min[0]).toBeCloseTo(-bounds.max[0], 6);
    expect(mirrored.max[0]).toBeCloseTo(-bounds.min[0], 6);
  });
});

describe('operator catalog and the saved choice [F-M13-03] [F-M13-04]', () => {
  it('reads a catalog safely; the basic dancer cannot be removed', () => {
    expect(defaultCharacterCatalog()).toEqual({ enabled: CHARACTER_IDS, defaultId: 'basic' });
    expect(sanitizeCharacterCatalog({ enabled: ['robot', 'ghost', 5], defaultId: 'robot' })).toEqual({ enabled: ['basic', 'robot'], defaultId: 'robot' });
    expect(sanitizeCharacterCatalog({ enabled: ['idol'], defaultId: 'ninja' })).toEqual({ enabled: ['basic', 'idol'], defaultId: 'basic' });
    expect(sanitizeCharacterCatalog(null)).toEqual(defaultCharacterCatalog());
    expect(sanitizeCharacterCatalog({ enabled: 'all' })).toEqual(defaultCharacterCatalog());
  });

  it('shows the choice, the default without a choice, and falls back when the choice is gone', () => {
    const all = defaultCharacterCatalog();
    expect(resolveCharacter('ninja', all)).toMatchObject({ spec: { id: 'ninja' }, fallback: null });
    expect(resolveCharacter(null, all)).toMatchObject({ spec: { id: 'basic' }, fallback: null });
    expect(resolveCharacter(null, { enabled: ['basic', 'robot'], defaultId: 'robot' })).toMatchObject({ spec: { id: 'robot' }, fallback: null });
    expect(resolveCharacter('ninja', { enabled: ['basic', 'robot'], defaultId: 'robot' })).toMatchObject({ spec: { id: 'robot' }, fallback: 'unavailable' });
    expect(resolveCharacter('deleted-character', all)).toMatchObject({ spec: { id: 'basic' }, fallback: 'unavailable' });
    expect(resolveCharacter('idol', { enabled: ['basic'], defaultId: 'gone' })).toMatchObject({ spec: { id: 'basic' }, fallback: 'unavailable' });
  });
});

/** A canvas context that only writes down what it is asked to paint. */
function recorder() {
  const calls: Array<[string, ...unknown[]]> = [];
  const fills: string[] = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
  } as unknown as Canvas2dLike;
  for (const name of ['setTransform', 'clearRect', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'arc', 'ellipse', 'stroke'] as const) {
    (ctx as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => void calls.push([name, ...args]);
  }
  (ctx as unknown as Record<string, unknown>).fill = () => {
    fills.push(String(ctx.fillStyle));
    calls.push(['fill']);
  };
  return { ctx, calls, fills };
}

describe('framing of the dancer [F-M13-05]', () => {
  it('raised hands fit the usual slice; only a jump widens it', () => {
    for (const spec of CHARACTERS) {
      const up = { armRaiseL: 175, armRaiseR: 175, elbowL: 0, elbowR: 0 };
      expect(viewHeight(solvePose(completePose(up), spec.proportions))).toBeCloseTo(VIEW.height, 6);
      const jump = solvePose(completePose({ ...up, rootY: 0.25 }), spec.proportions);
      expect(viewHeight(jump)).toBeGreaterThan(jump.joints.handL[1] + VIEW.floor);
    }
    expect(viewHeight()).toBe(VIEW.height);
  });

  it('the shadow lies under both feet of a wide stance and shrinks in a jump', () => {
    const wide = solvePose(completePose({ legSpreadL: 30, legSpreadR: 30 }));
    const under = shadowUnder(wide);
    for (const foot of [wide.joints.ankleL, wide.joints.ankleR]) expect(Math.hypot(foot[0] - under.x, foot[2] - under.z)).toBeLessThan(under.radius);
    expect(shadowUnder(solvePose(completePose({ rootY: 0.2 }))).radius).toBeLessThan(shadowUnder(REST).radius);
  });
});

describe('2D view [F-M13-05]', () => {
  const size = { width: 320, height: 400, pixelRatio: 2 };

  it('paints every character inside the canvas', () => {
    for (const spec of CHARACTERS) {
      const { ctx, calls } = recorder();
      const parts = buildFigure(spec, solvePose(completePose({ armRaiseL: 150, armRaiseR: 150, legSpreadL: 20, legSpreadR: 20 }), spec.proportions));
      paintFigure(ctx, parts, size, { ...DEFAULT_RENDER_OPTIONS, shadow: { x: 0, z: 0, radius: 0.2 } });
      expect(calls[0]).toEqual(['setTransform', 2, 0, 0, 2, 0, 0]);
      expect(calls[1]).toEqual(['clearRect', 0, 0, 320, 400]);
      expect(calls.filter(([name]) => name === 'ellipse')).toHaveLength(1);
      const painted = calls.filter(([name]) => name === 'stroke' || name === 'fill').length;
      expect(painted).toBeGreaterThanOrEqual(parts.length);
      for (const [name, x, y] of calls) {
        if (name !== 'moveTo' && name !== 'lineTo' && name !== 'arc') continue;
        expect(Number.isFinite(x as number) && Number.isFinite(y as number)).toBe(true);
        expect(x as number, spec.id).toBeGreaterThan(-5);
        expect(x as number, spec.id).toBeLessThan(325);
        expect(y as number, spec.id).toBeGreaterThan(-5);
        expect(y as number, spec.id).toBeLessThan(405);
      }
    }
  });

  it('paints what is further away first', () => {
    const { ctx, fills } = recorder();
    const parts: Part[] = [
      { kind: 'ball', at: [0, 0.5, 0.3], radius: 0.1, color: '#ff0000' },
      { kind: 'ball', at: [0, 0.5, -0.3], radius: 0.1, color: '#0000ff' },
    ];
    paintFigure(ctx, parts, size, DEFAULT_RENDER_OPTIONS);
    expect(fills).toHaveLength(2);
    expect(fills[0]).toMatch(/^rgb\(0, 0, /);
    expect(fills[1]).toMatch(/^rgb\(255, 0, 0\)|^rgb\(2\d\d, 0, 0\)/);
  });

  it('projects with the floor near the bottom and nearer things larger', () => {
    const projection = createProjection(300, 300);
    const floor = projection.project([0, 0, 0]);
    expect(floor.x).toBe(150);
    expect(floor.y).toBeCloseTo(300 - VIEW.floor * 200, 6);
    expect(projection.project([0, 1, 0]).y).toBeLessThan(floor.y - 150);
    expect(projection.project([0, 0, 0.3]).scale).toBeGreaterThan(projection.project([0, 0, -0.3]).scale);
    expect(projection.project([0.2, 0, 0]).x).toBeGreaterThan(150);
    expect(shade('#808080', 0.3)).not.toBe(shade('#808080', -0.3));
    expect(shade('blue', 0)).toBe('blue');
  });
});

/** A stage environment without a browser. */
function fakeEnv(options: { webgl?: boolean; create3dFails?: boolean; break3dOn?: string; break2dOn?: string; lighter?: number; busy?: () => boolean } = {}) {
  let lighter = options.lighter ?? 0;
  const log: string[] = [];
  let lost: (() => void) | null = null;
  const renderer = (kind: '3d' | '2d', breakOn: string | undefined): CharacterRenderer => ({
    kind,
    render(parts) {
      // A character is recognised by the color of its first torso part.
      if (breakOn && parts.some((part) => part.color === breakOn)) throw new Error('cannot draw');
      log.push(`render:${kind}`);
    },
    resize: (w, h, r) => void log.push(`resize:${kind}:${w}x${h}@${r}`),
    dispose: () => void log.push(`dispose:${kind}`),
    ...(kind === '3d' && options.busy ? { busy: options.busy } : {}),
    ...(kind === '3d' && options.lighter !== undefined ? { lighten: () => lighter > 0 && Boolean(log.push(`lighten:${(lighter -= 1)}`)) } : {}),
  });
  const env: StageEnvironment = {
    createCanvas: () => {
      log.push('canvas');
      return {} as HTMLCanvasElement;
    },
    supports3d: () => options.webgl ?? true,
    create3d: async (_canvas, hooks) => {
      if (options.create3dFails) throw new Error('no context');
      lost = hooks.onContextLost;
      return renderer('3d', options.break3dOn);
    },
    create2d: () => renderer('2d', options.break2dOn),
  };
  const notices: StageNotice[] = [];
  const changes: string[] = [];
  const stageOptions = { prefer3d: true, onNotice: (notice: StageNotice) => void notices.push(notice), onChange: (state: { view: string; characterId: string }) => void changes.push(`${state.view}:${state.characterId}`) };
  return { env, log, notices, changes, stageOptions, loseContext: () => lost?.() };
}

describe('stage fallbacks [F-M13-04] [F-M13-05]', () => {
  const ninja = getCharacter('ninja')!;
  const ninjaTop = ninja.colors.top;

  it('uses 3D when it is there', async () => {
    const t = fakeEnv();
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    expect(stage.view).toBe('3d');
    expect(stage.characterId).toBe('basic');
    stage.setCharacter(ninja);
    stage.draw(REST, true);
    expect(stage.characterId).toBe('ninja');
    expect(t.notices).toEqual([]);
    expect(t.changes).toEqual(['3d:basic', '3d:ninja']);
  });

  it('falls back to 2D without WebGL, when 3D cannot start, or when the user prefers 2D', async () => {
    const none = fakeEnv({ webgl: false });
    expect((await CharacterStage.create(none.env, none.stageOptions)).view).toBe('2d');
    expect(none.notices).toEqual(['engine']);

    const failing = fakeEnv({ create3dFails: true });
    expect((await CharacterStage.create(failing.env, failing.stageOptions)).view).toBe('2d');
    expect(failing.notices).toEqual(['engine']);

    const chosen = fakeEnv();
    expect((await CharacterStage.create(chosen.env, { ...chosen.stageOptions, prefer3d: false })).view).toBe('2d');
    expect(chosen.notices).toEqual([]);
  });

  it('shows the basic dancer when a character cannot be drawn', async () => {
    const t = fakeEnv({ break3dOn: ninjaTop });
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    stage.setCharacter(getCharacter('robot')!);
    stage.setCharacter(ninja);
    expect(stage.characterId).toBe('basic');
    expect(stage.view).toBe('3d');
    expect(t.notices).toEqual(['character']);
    expect(t.changes.at(-1)).toBe('3d:basic');
    stage.draw(REST, false);
    expect(t.log.at(-1)).toBe('render:3d');
  });

  it('goes on in 2D when 3D breaks while dancing or loses its surface', async () => {
    const t = fakeEnv({ break3dOn: BASIC_CHARACTER.colors.top });
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    stage.resize(200.4, 300, 3);
    stage.draw(REST, false);
    expect(stage.view).toBe('2d');
    expect(t.notices).toEqual(['engine']);
    expect(t.log).toContain('dispose:3d');
    // the new view has the size of the old one (pixel ratio capped at 2)
    expect(t.log).toContain('resize:2d:200x300@2');
    expect(t.log.at(-1)).toBe('render:2d');

    const lost = fakeEnv();
    const second = await CharacterStage.create(lost.env, lost.stageOptions);
    lost.loseContext();
    expect(second.view).toBe('2d');
    expect(lost.notices).toEqual(['engine']);
    second.use2d('engine');
    expect(lost.notices).toEqual(['engine']);
  });

  it('gives up 3D on a device that is too slow for it', async () => {
    const t = fakeEnv();
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    for (let i = 0; i < 30 + SLOW_WINDOW; i += 1) stage.reportFrame(16);
    expect(stage.view).toBe('3d');
    for (let i = 0; i < 30 + SLOW_WINDOW - 1; i += 1) stage.reportFrame(SLOW_FRAME_MS + 30);
    expect(stage.view).toBe('3d');
    stage.reportFrame(SLOW_FRAME_MS + 30);
    expect(stage.view).toBe('2d');
    expect(t.notices).toEqual(['slow']);
    // a tab that slept for a minute is not a slow device
    const idle = fakeEnv();
    const other = await CharacterStage.create(idle.env, idle.stageOptions);
    for (let i = 0; i < 400; i += 1) other.reportFrame(60_000);
    expect(other.view).toBe('3d');
  });

  it('a device that draws two frames a second, or less, gets the 2D view within seconds, not minutes (D-209)', async () => {
    for (const frame of [150, 500, 1500]) {
      const t = fakeEnv();
      const stage = await CharacterStage.create(t.env, t.stageOptions);
      let waited = 0;
      for (; stage.view === '3d' && waited < 60_000; waited += frame) stage.reportFrame(frame);
      expect(stage.view, `${frame} ms`).toBe('2d');
      expect(waited, `${frame} ms`).toBeLessThanOrEqual(12_000);
      expect(t.notices).toEqual(['slow']);
    }
    // A slow second while things load is forgiven.
    const t = fakeEnv();
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    for (const frame of [900, 900, 700, ...Array.from({ length: 400 }, () => 20)]) stage.reportFrame(frame);
    expect(stage.view).toBe('3d');
  });

  it('a device that stops a few times while the characters load is not a slow device [F-M13-10]', async () => {
    for (const stops of [[1500, 1500, 1500], [2000, 2000, 2000], [800, 800, 800, 800, 800, 800]]) {
      const t = fakeEnv();
      const stage = await CharacterStage.create(t.env, t.stageOptions);
      const loading = [...Array.from({ length: 30 }, () => 33), ...stops.flatMap((stop) => [stop, 33, 33])];
      for (let i = 0; i < 1000; i += 1) stage.reportFrame(loading[i] ?? 33);
      expect(stage.view, stops.join()).toBe('3d');
      expect(t.notices).toEqual([]);
    }
    // While models are being read nothing is counted, but not for ever.
    const t = fakeEnv({ busy: () => true });
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    for (let time = 0; time < 9_000; time += 500) stage.reportFrame(500);
    expect(stage.view).toBe('3d');
    for (let time = 0; time < 12_000; time += 500) stage.reportFrame(500);
    expect(stage.view).toBe('2d');
  });

  it('a slow device draws the character lighter, step by step, and keeps it; the speed is told [F-M13-10]', async () => {
    const speeds: string[] = [];
    const t = fakeEnv({ lighter: 3 });
    const stage = await CharacterStage.create(t.env, { ...t.stageOptions, onSpeed: ({ then, typical }) => void speeds.push(`${then}:${typical}`) });
    const costs = [110, 90, 60, 40];
    let waited = 0;
    for (let i = 0; i < 2000; i += 1) {
      const cost = costs[t.log.filter((line) => line.startsWith('lighten')).length]!;
      stage.reportFrame(cost);
      if (cost > 40) waited += cost;
    }
    expect(stage.view).toBe('3d');
    expect(speeds).toEqual(['lighter:110', 'lighter:90', 'lighter:60', 'kept:40']);
    expect(waited).toBeLessThan(15_000);

    // At its lightest ten pictures a second are still the character; fewer than seven are not a dance.
    for (const [cost, view] of [[100, '3d'], [200, '2d']] as const) {
      const other = fakeEnv({ lighter: 1 });
      const last = await CharacterStage.create(other.env, other.stageOptions);
      for (let i = 0; i < 600; i += 1) last.reportFrame(cost);
      expect(last.view, `${cost} ms`).toBe(view);
      expect(other.notices).toEqual(view === '2d' ? ['slow'] : []);
    }
    // So slow that the buttons hardly answer: no steps in between.
    const frozen = fakeEnv({ lighter: 3 });
    const gone = await CharacterStage.create(frozen.env, frozen.stageOptions);
    for (let time = 0; time < 12_000; time += 500) gone.reportFrame(500);
    expect(gone.view).toBe('2d');
  });

  it('in 2D a character that cannot be painted gives way to the basic dancer; nothing happens after dispose', async () => {
    const t = fakeEnv({ webgl: false, break2dOn: ninjaTop });
    const stage = await CharacterStage.create(t.env, t.stageOptions);
    stage.setCharacter(ninja);
    expect(stage.characterId).toBe('basic');
    expect(t.notices).toEqual(['engine', 'character']);
    stage.dispose();
    const before = t.log.length;
    stage.draw(REST, false);
    stage.setCharacter(ninja);
    stage.resize(10, 10, 1);
    stage.dispose();
    expect(t.log.length).toBe(before);
  });
});

describe('characters dancing beside the coach [F-M13-06]', () => {
  it('fills the crew with the other offered characters, repeating them when there are too few', () => {
    const all = defaultCharacterCatalog();
    expect(crewCharacters('basic', all, 1)).toEqual([]);
    const three = crewCharacters('robot', all, 3).map((spec) => spec.id);
    expect(three).toHaveLength(2);
    expect(three).not.toContain('robot');
    const five = crewCharacters('idol', all, 5).map((spec) => spec.id);
    expect(new Set(five).size).toBe(4);
    expect(five).not.toContain('idol');
    expect(crewCharacters('robot', { enabled: ['basic', 'robot'], defaultId: 'basic' }, 5).map((spec) => spec.id)).toEqual(['basic', 'basic', 'basic', 'basic']);
    expect(crewCharacters('basic', { enabled: ['basic'], defaultId: 'basic' }, 3).map((spec) => spec.id)).toEqual(['basic', 'basic']);
  });
});
