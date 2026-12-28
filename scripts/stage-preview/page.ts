import { DEFAULT_RENDER_OPTIONS, CHARACTERS, buildFigure, createThreeRenderer, shadowUnder, type EffectName, type Mood, type StageId, type Tier } from '@gk/dance-characters';
import { practiceTimeline, solvePose, timelinePerformPose } from '@gk/dance-coach';

/** The page behind scripts/stage-preview.mjs: one dancer on one stage, at any moment, on a clock that is set by hand. */
interface Setup {
  stage: StageId | 'classic';
  tier: Tier;
  without: EffectName[];
  character: string;
  width: number;
  height: number;
  ratio: number;
  calm: boolean;
  mood: Mood;
}

let clock = 0;
performance.now = () => clock * 1000;

const api = {
  async start(setup: Setup) {
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const spec = CHARACTERS.find((one) => one.id === setup.character)!;
    let ready: (tier: Tier | 'none') => void = () => undefined;
    const built = new Promise<Tier | 'none'>((resolve) => (ready = resolve));
    const renderer = await createThreeRenderer(canvas, {
      modelUrl: (id) => `/models/${id}.glb`,
      scenery: setup.stage === 'classic' ? undefined : { stage: setup.stage, tier: setup.tier, fixed: true, without: setup.without, calm: setup.calm, mood: setup.mood, now: () => clock, onTier: (tier) => ready(tier) },
    });
    renderer.resize(setup.width, setup.height, setup.ratio);
    const timeline = practiceTimeline('hard');
    const out = document.createElement('canvas');
    const paper = out.getContext('2d')!;
    const draw = (time: number) => {
      clock = time;
      const rig = solvePose(timelinePerformPose(timeline, time * 2), spec.proportions);
      renderer.render(buildFigure(spec, rig), { ...DEFAULT_RENDER_OPTIONS, shadow: shadowUnder(rig), figure: { characterId: spec.id, rig, proportions: spec.proportions } });
    };
    const tier = setup.stage === 'classic' ? 'none' : await built;
    draw(0);
    // The model of the character arrives a little later than the simple shapes.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return {
      tier,
      at(time: number, type: string) {
        draw(time);
        out.width = canvas.width;
        out.height = canvas.height;
        const light = paper.createRadialGradient(out.width / 2, out.height * 0.35, 0, out.width / 2, out.height * 0.35, out.height * 0.7);
        light.addColorStop(0, '#3a3f58');
        light.addColorStop(1, '#1b1e2e');
        paper.fillStyle = light;
        paper.fillRect(0, 0, out.width, out.height);
        paper.drawImage(canvas, 0, 0);
        return out.toDataURL(type, 0.93);
      },
    };
  },
};
(window as unknown as { preview: typeof api }).preview = api;
