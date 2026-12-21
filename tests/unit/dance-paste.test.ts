import { describe, expect, it } from 'vitest';
import { isChannelText } from '../../apps/admin/src/lib/learn/paste';

describe('D-125 what the dance coach box takes for a channel [F-M12-27]', () => {
  it('a bare channel id, a handle in any script, or a channel address; not video links', () => {
    expect(isChannelText('UCx5Kb-lOOmVxgh9PsdTV5Yg')).toBe(true);
    expect(isChannelText('  UCx5Kb-lOOmVxgh9PsdTV5Yg ')).toBe(true);
    expect(isChannelText('@MinaDance')).toBe(true);
    expect(isChannelText('@나윤댄스')).toBe(true);
    expect(isChannelText('https://www.youtube.com/channel/UCx5Kb-lOOmVxgh9PsdTV5Yg')).toBe(true);
    expect(isChannelText('https://www.youtube.com/@MinaDance/videos')).toBe(true);
    expect(isChannelText('https://youtu.be/fxdancecov1')).toBe(false);
    expect(isChannelText('fxdancecov1')).toBe(false);
    expect(isChannelText('https://notyoutube.com/@MinaDance')).toBe(false);
    expect(isChannelText('https://www.youtube.com/channel/')).toBe(false);
    expect(isChannelText('https://www.youtube.com/watch?v=fxdancecov1')).toBe(false);
    // Too short or long for a channel id.
    expect(isChannelText('UCx5Kb')).toBe(false);
    expect(isChannelText('UCx5Kb-lOOmVxgh9PsdTV5Ygxx')).toBe(false);
  });
});
