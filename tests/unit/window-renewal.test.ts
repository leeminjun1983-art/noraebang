import { afterEach, describe, expect, it, vi } from 'vitest';

const OWN = 'thisbuild0000001';
const NEXT = 'nextbuild0000001';

/** The module reads which program it belongs to once, when it is loaded. */
async function load(parent: object | null, answers: { version?: object | null; page?: boolean } = {}) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_BUILD', OWN);
  const own: Record<string, unknown> = { location: { pathname: '/admin/' } };
  own.parent = parent ?? own;
  vi.stubGlobal('window', own);
  const fetched = vi.fn(async (url: string) => {
    if (url.endsWith('/api/version')) return answers.version === null ? Promise.reject(new Error('down')) : { ok: true, json: async () => answers.version ?? { fingerprint: NEXT } };
    return { ok: answers.page ?? true };
  });
  vi.stubGlobal('fetch', fetched);
  return { renewal: await import('../../apps/admin/src/lib/window-renewal'), own, fetched };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('[F-M12-102] the window takes up a new version by itself (D-219)', () => {
  it('changes only when the server runs another program, and that can be loaded', async () => {
    const { renewal, fetched } = await load(null);
    expect(await renewal.changeDue()).toBeNull();
    renewal.heardBuild(OWN);
    expect(await renewal.changeDue()).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
    renewal.heardBuild(NEXT);
    expect(await renewal.changeDue()).toBe(`${OWN}>${NEXT}`);
    // An unknown program on either side is not another one.
    expect(renewal.changeBetween('', NEXT)).toBeNull();
    expect(renewal.changeBetween(OWN, '')).toBeNull();
  });

  it('waits while the new server or its page does not answer, or the servers still change over', async () => {
    for (const answers of [{ version: null }, { page: false }, { version: { fingerprint: OWN } }]) {
      const { renewal } = await load(null, answers);
      renewal.heardBuild(NEXT);
      expect(await renewal.changeDue()).toBeNull();
    }
  });

  it('the first page keeps the shared tab and makes room; the one in its frame takes it once', async () => {
    const first = await load(null);
    const room = vi.fn();
    first.renewal.onMakeRoom(room);
    const share = { stream: {} as MediaStream, to: 'factory' as const, ends: [] };
    first.renewal.renewWindow(share, `${OWN}>${NEXT}`);
    expect(room).toHaveBeenCalledOnce();
    expect(first.renewal.takeKept()).toBeNull();
    const inside = await load(first.own);
    expect(inside.renewal.takeKept()).toBe(share);
    expect(inside.renewal.takeKept()).toBeNull();
  });

  it('one change that does not help is made twice at most; another version is another change', async () => {
    const around = { __gkKeeper: { share: null, here: () => undefined, renew: vi.fn(), changes: { [`${OWN}>${NEXT}`]: 2 } } };
    const { renewal } = await load(around, { version: { fingerprint: 'laterbuild000001' } });
    renewal.heardBuild(NEXT);
    expect(await renewal.changeDue()).toBeNull();
    renewal.heardBuild('laterbuild000001');
    expect(await renewal.changeDue()).toBe(`${OWN}>laterbuild000001`);
    renewal.renewWindow({ stream: {} as MediaStream, to: 'videos', ends: [] }, 'x>y');
    expect(around.__gkKeeper.renew).toHaveBeenCalledOnce();
  });
});
