import { describe, expect, it } from 'vitest';
import { RunningWorkService } from '../../apps/server/src/services/running-work';

describe('who works right now (D-166) [F-M14-07]', () => {
  it('a window that ended, or fell silent, is not running any more', () => {
    let now = 0;
    const running = new RunningWorkService(() => now);
    running.say('a', { step: 'scan', name: 'One' });
    running.say('b', { step: 'timing', name: 'Two' });
    expect(running.list()).toEqual([{ step: 'scan', name: 'One' }, { step: 'timing', name: 'Two' }]);
    running.say('b', null);
    now = 60_000;
    expect(running.list()).toEqual([{ step: 'scan', name: 'One' }]);
    // Closed without a word.
    now = 80_000;
    expect(running.list()).toEqual([]);
  });

  it('switched off on the live board: each window that works is told once, whatever step it is at by then (D-193)', () => {
    let now = 0;
    const running = new RunningWorkService(() => now);
    running.say('a1', { step: 'scan', name: '' }, 'laptop');
    expect(running.stopAll()).toBe(1);
    expect(running.say('a1', null, 'laptop')).toBe(false);
    expect(running.say('a2', { step: 'mv', name: '' }, 'laptop')).toBe(true);
    expect(running.say('a2', { step: 'mv', name: '' }, 'laptop')).toBe(false);
    // Started later, or silent too long: not meant.
    expect(running.say('b1', { step: 'scan', name: '' }, 'other')).toBe(false);
    running.stopAll();
    now = 80_000;
    expect(running.say('b2', { step: 'scan', name: '' }, 'other')).toBe(false);
  });

  it('a late "ended" of one stretch leaves the next one; the number kept is limited', () => {
    const running = new RunningWorkService(() => 0);
    running.say('first', { step: 'dance', name: '' });
    running.say('second', { step: 'timing', name: '' });
    running.say('first', null);
    expect(running.list().map((one) => one.step)).toEqual(['timing']);
    for (let i = 0; i < 50; i += 1) running.say(`w${i}`, { step: 'scan', name: String(i) });
    expect(running.list()).toHaveLength(20);
    expect(running.list().at(-1)!.name).toBe('49');
  });
});
