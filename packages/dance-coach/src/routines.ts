/**
 * M12 — the practice routine every song can use when no choreography was registered for it
 * (work order §14.4 "기본 연습 동작만 지원"). Four parts of four bars; it starts again after the
 * last part for as long as the song plays.
 *
 * The three levels are the same routine, part by part, built from different moves — the easy
 * level keeps the core arm movements, the middle level adds the steps, the hard level is the
 * whole thing with turns, jumps and accents between the beats (work order §14.2). The tempo is
 * the same for all three: it comes from the song.
 */

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const isDifficulty = (value: unknown): value is Difficulty => typeof value === 'string' && (DIFFICULTIES as readonly string[]).includes(value);

export interface RoutinePart {
  /** Stable id of the part; the same in every difficulty. */
  id: string;
  /** Move references, one bar each ("@m" = mirrored). */
  moves: Readonly<Record<Difficulty, readonly string[]>>;
}

export const PRACTICE_PARTS: readonly RoutinePart[] = [
  {
    id: 'a',
    moves: {
      easy: ['sway-clap', 'sway-clap', 'wave-hands', 'wave-hands'],
      medium: ['step-touch', 'step-touch', 'twist', 'twist'],
      hard: ['step-touch', 'step-turn', 'twist', 'body-wave'],
    },
  },
  {
    id: 'b',
    moves: {
      easy: ['arms-up-down', 'arms-up-down', 'side-point', 'side-point'],
      medium: ['reach-step', 'reach-step', 'diagonal-point', 'diagonal-point@m'],
      hard: ['jump-reach', 'jump-reach@m', 'spin-point', 'spin-point@m'],
    },
  },
  {
    id: 'c',
    moves: {
      easy: ['push-front', 'push-front', 'arms-up-down', 'sway-clap'],
      medium: ['knee-punch', 'knee-punch', 'step-touch', 'reach-step'],
      hard: ['kick-step', 'kick-step', 'run-pose', 'jump-reach'],
    },
  },
  {
    id: 'd',
    moves: {
      easy: ['wave-hands', 'side-point', 'heart-sway', 'heart-sway'],
      medium: ['twist', 'diagonal-point', 'knee-punch', 'hip-pop'],
      hard: ['body-wave', 'spin-point', 'kick-step', 'run-pose'],
    },
  },
];
