import { describe, expect, it } from 'vitest';
import { readRouteAnswer, readRouteRequest } from './route';

describe('M09 ways of playing a voice on the screen [F-M09-08]', () => {
  it('reads only messages it knows', () => {
    expect(readRouteRequest('{"route":"direct","rate":44100,"keep":true}')).toEqual({ route: 'direct', rate: 44_100, keep: true });
    expect(readRouteRequest('{"route":"context","rate":1}')).toEqual({ route: 'context', rate: 48_000, keep: false });
    for (const bad of ['{"route":"loud"}', 'x', '[]', null, `{"route":"direct","x":"${'a'.repeat(600)}"}`]) expect(readRouteRequest(bad)).toBeNull();
    expect(readRouteAnswer('{"route":"element","note":"Tizen 8.0 <b>"}')).toEqual({ route: 'element', note: 'Tizen 8.0 b' });
    expect(readRouteAnswer('{"note":"x"}')).toBeNull();
  });
});
