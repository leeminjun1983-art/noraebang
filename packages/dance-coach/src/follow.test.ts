import { describe, expect, it } from 'vitest';
import { FollowTrack, PersonFollower, type FollowStep } from './follow';
import { DanceRecorder, decodeLearned, encodeLearned } from './learned';
import { STANCE, solvePose } from './rig';
import { landmarksFromRig, type Landmark } from './scoring';

const ASPECT = 16 / 9;
const at = (x: number, armRaiseL = 20): Landmark[] => {
  const points = landmarksFromRig(solvePose({ ...STANCE, armRaiseL }), { aspect: ASPECT, scale: 0.5 });
  const hip = (points[23]!.x + points[24]!.x) / 2;
  return points.map((point) => ({ ...point, x: point.x - hip + x }));
};
const STEP = 1 / 30;
/** Pictures from `from` to `to`; stops at the first question. `x` of who was read is collected. */
function play(follower: PersonFollower, from: number, to: number, people: (sec: number) => Landmark[][]): { sec: number; step: FollowStep; read: Array<{ sec: number; x: number }> } {
  const read: Array<{ sec: number; x: number }> = [];
  let step: FollowStep = { person: -1 };
  let sec = from;
  for (; sec <= to; sec += STEP) {
    const now = people(sec);
    step = follower.look(sec, now);
    if (step.ask) break;
    if (step.person >= 0) read.push({ sec, x: (now[step.person]![23]!.x + now[step.person]![24]!.x) / 2 });
  }
  return { sec, step, read };
}

describe('M12 one person picked among several [F-M12-60]', () => {
  it('asks at the start and then stays with the one pressed, whatever order the people come in', () => {
    const follower = new PersonFollower(new FollowTrack(), ASPECT);
    const people = (sec: number) => {
      const all = [at(0.2 + 0.05 * Math.sin(sec * 3)), at(0.5), at(0.8)];
      return Math.round(sec * 30) % 2 ? all : all.reverse();
    };
    const first = play(follower, 0, 5, people);
    expect(first.step.ask).toBe('start');
    expect(first.sec).toBeLessThan(0.5);
    const now = people(first.sec);
    follower.answer({ person: now.findIndex((points) => points[23]!.x < 0.35) });
    const rest = play(follower, first.sec + STEP, 5, people);
    expect(rest.step.ask).toBeUndefined();
    expect(rest.read.length).toBeGreaterThan(130);
    expect(Math.max(...rest.read.map((one) => one.x))).toBeLessThan(0.3);
  });

  it('asks again once two people who covered each other are apart, and gives back what was read of the wrong one', () => {
    const track = new FollowTrack();
    const follower = new PersonFollower(track, ASPECT);
    const people = (sec: number) => [at(0.3 + 0.1 * sec), at(0.7 - 0.1 * sec)];
    const first = play(follower, 0, 5, people);
    follower.answer({ person: 0 });
    const crossed = play(follower, first.sec + STEP, 4, people);
    expect(crossed.step.ask).toBe('crossed');
    expect(crossed.sec).toBeGreaterThan(2);
    const suggested = crossed.step.ask ? crossed.step.suggested : -1;
    const other = follower.answer({ person: 1 - suggested });
    expect(other.dropFrom).not.toBeNull();
    expect(other.dropFrom!).toBeLessThan(2.1);
    expect([...track.places.keys()].some((slot) => slot > other.dropFrom! * 30 + 1 && slot < crossed.sec * 30 - 1)).toBe(false);
  });

  it('asks after a camera cut and when the person left; "not in this scene" reads nobody; "do not ask" goes on by itself', () => {
    const track = new FollowTrack();
    const follower = new PersonFollower(track, ASPECT);
    const two = () => [at(0.3), at(0.7)];
    const first = play(follower, 0, 2, two);
    follower.answer({ person: 0 });
    play(follower, first.sec + STEP, 1, two);
    expect(follower.look(1.1, two(), true)).toEqual({ person: -1 });
    const cut = play(follower, 1.1 + STEP, 3, two);
    expect(cut.step.ask).toBe('cut');
    expect(follower.answer('absent').person).toBe(-1);
    expect(play(follower, cut.sec + STEP, 5, two)).toMatchObject({ read: [], step: { person: -1 } });
    const again = play(follower, 5, 20, two);
    expect(again.step.ask).toBe('lost');
    follower.answer({ person: 1 });
    const gone = play(follower, again.sec + STEP, 30, () => [at(0.2)]);
    expect(gone.step.ask).toBe('lost');
    follower.answer('auto');
    follower.look(gone.sec + STEP, two(), true);
    const rest = play(follower, gone.sec + 2 * STEP, gone.sec + 3, two);
    expect(rest.step.ask).toBeUndefined();
    expect(rest.read.length).toBeGreaterThan(60);
  });

  it('a slower pass over the same video knows the person without asking', () => {
    const track = new FollowTrack();
    const people = (sec: number) => [at(0.3 + 0.1 * Math.min(sec, 1)), at(0.7)];
    const one = new PersonFollower(track, ASPECT);
    const first = play(one, 0, 4, people);
    one.answer({ person: 1 });
    play(one, first.sec + STEP, 4, people);
    const second = play(new PersonFollower(track, ASPECT), 0.17, 4, people);
    expect(second.step.ask).toBeUndefined();
    expect(new Set(second.read.map((entry) => entry.x.toFixed(2)))).toEqual(new Set(['0.70']));
  });

  it('the recorder reads the person given, not the centre, says so with the stored dance, and drops what was of another', () => {
    const recorder = new DanceRecorder();
    for (let slot = 0; slot < 90; slot += 1) recorder.add(slot / 30, [at(0.5, 20), at(0.8, 120)], ASPECT, false, 1);
    expect(recorder.frameCount).toBe(90);
    recorder.dropFrom(2);
    expect(recorder.frameCount).toBe(60);
    expect(recorder.add(2.1, [at(0.5)], ASPECT, false, -1)).toBeNull();
    const dance = decodeLearned(encodeLearned(recorder.finish('aaaaaaaaaaa')!))!;
    expect(dance.frames[30]!.armRaiseL).toBeGreaterThan(90);
    expect(dance.quality!.picked).toBe(1);
    expect(dance.quality!.switchesPerMin).toBe(0);
  });
});
