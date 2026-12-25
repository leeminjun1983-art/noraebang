import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patientApi } from '../../apps/admin/src/lib/api';

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('work that runs by itself waits for the server (D-170) [F-M12-65]', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a server that is away is asked again until it answers', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(answer(503)).mockResolvedValueOnce(answer(200, { ok: 1 }));
    vi.stubGlobal('fetch', fetcher);
    const away: boolean[] = [];
    const call = patientApi('/x', {}, () => true, (waiting) => away.push(waiting));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await call).toEqual({ ok: 1 });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(away).toEqual([true, true, false]);
  });

  it('a refusal is told at once; a server away for good, or a press of stop, ends it', async () => {
    const fetcher = vi.fn(async () => answer(500));
    vi.stubGlobal('fetch', fetcher);
    await expect(patientApi('/x', {}, () => true)).rejects.toMatchObject({ status: 500 });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const gone = vi.fn(async () => answer(502));
    vi.stubGlobal('fetch', gone);
    const forGood = expect(patientApi('/x', {}, () => true)).rejects.toMatchObject({ status: 502 });
    await vi.advanceTimersByTimeAsync(400_000);
    await forGood;
    expect(gone).toHaveBeenCalledTimes(10);

    let on = true;
    const stopped = expect(patientApi('/x', {}, () => on)).rejects.toMatchObject({ status: 502 });
    await vi.advanceTimersByTimeAsync(500);
    on = false;
    await vi.advanceTimersByTimeAsync(3000);
    await stopped;
    expect(gone).toHaveBeenCalledTimes(12);
  });
});
