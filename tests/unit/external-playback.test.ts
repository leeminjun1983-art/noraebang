import { beforeEach, describe, expect, it } from 'vitest';
import type { QueueEntry } from '@gk/queue';
import {
  EXTERNAL_GRACE_SEC,
  expectExternal,
  extendExternal,
  externalElapsed,
  externalFor,
  externalRemaining,
  startExternal,
  stopExternal,
  useExternal,
} from '../../apps/web/src/state/external';
import { browserStore } from '../../apps/web/src/state/prefs';

const entry = (id: string, videoId: string, durationSec: number | null): QueueEntry =>
  ({ id, video: { videoId, durationSec } }) as unknown as QueueEntry;
const T0 = 1_700_000_000_000;

describe('M03 a song sung on YouTube itself [F-M03-09]', () => {
  beforeEach(() => stopExternal());

  it('estimates the end from the length of the video, counted from the moment it was opened', () => {
    const song = entry('e1', 'ERR150lantn', 200);
    expect(externalFor(song, T0)).toBeNull();
    startExternal(song, T0);
    const active = externalFor(song, T0)!;
    expect(active).toMatchObject({
      entryId: 'e1',
      videoId: 'ERR150lantn',
      startedAt: T0,
      lengthSec: 200 + EXTERNAL_GRACE_SEC,
    });
    expect(externalRemaining(active, T0)).toBe(205);
    expect(externalElapsed(active, T0 + 60_000)).toBe(60);
    expect(externalRemaining(active, T0 + 60_000)).toBe(145);
    // Never negative, however long the page was away.
    expect(externalRemaining(active, T0 + 3_600_000)).toBe(0);
    // Another reservation — also of the same video — is not "on YouTube".
    expect(externalFor(entry('e2', 'ERR150lantn', 200), T0)).toBeNull();
  });

  it('has no countdown when the length of the video is unknown', () => {
    const song = entry('e1', 'abcdefghijk', null);
    startExternal(song, T0);
    expect(externalRemaining(externalFor(song, T0)!, T0 + 999_000)).toBeNull();
    extendExternal(30, T0);
    expect(useExternal.getState().active?.lengthSec).toBeNull();
  });

  it('gives the full extra time, also after the estimate has run out', () => {
    const song = entry('e1', 'ERR150lantn', 100);
    startExternal(song, T0);
    extendExternal(30, T0 + 10_000);
    expect(externalRemaining(useExternal.getState().active!, T0 + 10_000)).toBe(125);
    extendExternal(30, T0 + 600_000);
    expect(externalRemaining(useExternal.getState().active!, T0 + 600_000)).toBe(30);
  });

  it('turns a link opened from a list into the state of the reservation that comes on screen for it', () => {
    expectExternal('ERR150lantn', T0);
    expect(externalFor(entry('e9', 'otherVideo1', 100), T0 + 100)).toBeNull();
    const active = externalFor(entry('e3', 'ERR150lantn', 100), T0 + 500);
    // Counted from the tap on the link, not from when the reservation appeared.
    expect(active).toMatchObject({ entryId: 'e3', startedAt: T0 });
    expect(useExternal.getState().pending).toBeNull();
    // A link opened long ago without its song coming on screen is forgotten.
    stopExternal();
    expectExternal('ERR150lantn', T0);
    expect(externalFor(entry('e4', 'ERR150lantn', 100), T0 + 60_000)).toBeNull();
  });

  it('survives a reload of the page and is forgotten when stopped', () => {
    startExternal(entry('e1', 'ERR150lantn', 100), T0);
    expect(JSON.parse(browserStore().getItem('gk.external.v1')!)).toMatchObject({
      entryId: 'e1',
      startedAt: T0,
      lengthSec: 105,
    });
    stopExternal();
    expect(browserStore().getItem('gk.external.v1')).toBeNull();
    expect(useExternal.getState().active).toBeNull();
  });
});
