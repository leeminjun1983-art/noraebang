import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, TEST_ADMIN_PASSWORD, type TestServer } from '../support/server';

let server: TestServer;

beforeAll(async () => {
  server = await createTestServer();
});
afterAll(async () => {
  await server.close();
});

describe('M18/M19 service basics [F-M19-01]', () => {
  it('reports health and version', async () => {
    const health = await server.app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ ok: true, db: 'ok' });

    const version = await server.app.inject({ method: 'GET', url: '/api/version' });
    expect(version.json()).toHaveProperty('version');
    expect(version.json()).toHaveProperty('gitSha');
  });

  it('says how many forwarding proxies a request passed, never an address [F-M18-05]', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/diag/forwarded', headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.4', 'cf-connecting-ip': '203.0.113.9' } });
    expect(res.json()).toEqual({ forwardedFor: 2, cfConnectingIp: true, trueClientIp: false, xRealIp: false });
    expect(res.body).not.toContain('203.0.113');
  });

  it('sends security headers [F-M18-04]', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['content-security-policy']).toContain('https://www.youtube.com');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toContain('camera=(self)');
  });

  it('only the admin may be shown in a frame, and only by this site itself (D-219) [F-M18-04][F-M12-102]', async () => {
    for (const url of ['/admin/', '/admin/?window=2']) {
      const { headers } = await server.app.inject({ method: 'GET', url });
      expect(headers['content-security-policy']).toContain("frame-ancestors 'self'");
      expect(headers['content-security-policy']).toContain("frame-src 'self' https://www.youtube.com");
      expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    }
    for (const url of ['/ko/', '/administrator', '/api/admin/session', '/']) {
      const { headers } = await server.app.inject({ method: 'GET', url });
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['content-security-policy']).not.toContain("frame-src 'self'");
      expect(headers['x-frame-options']).toBe('DENY');
    }
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('serves public config with defaults', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/config', headers: { 'cf-ipcountry': 'kr' } });
    expect(res.statusCode).toBe(200);
    const config = res.json();
    expect(config.features.search).toBe(true);
    expect(config.themes.defaultSkin).toBe('premium-dark');
    expect(config.geo.country).toBe('KR');
    expect(JSON.stringify(config)).not.toContain(TEST_ADMIN_PASSWORD);
  });
});

describe('M14 admin authentication [F-M14-01]', () => {
  it('rejects unauthenticated access to admin APIs', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/admin/settings' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
    const session = await server.app.inject({ method: 'GET', url: '/api/admin/session' });
    expect(session.json()).toEqual({ configured: true, authenticated: false });
  });

  it('rejects a wrong password and accepts the right one with an httpOnly strict cookie', async () => {
    const bad = await server.app.inject({ method: 'POST', url: '/api/admin/login', headers: { 'x-gk-csrf': '1' }, payload: { password: 'wrong' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('ADMIN_LOGIN_FAILED');

    const good = await server.app.inject({ method: 'POST', url: '/api/admin/login', headers: { 'x-gk-csrf': '1' }, payload: { password: TEST_ADMIN_PASSWORD } });
    expect(good.statusCode).toBe(200);
    const cookie = good.cookies.find((c) => c.name === 'gk_admin');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/admin' });
    expect(cookie!.value.length).toBeGreaterThan(30);

    const session = await server.app.inject({ method: 'GET', url: '/api/admin/session', cookies: { gk_admin: cookie!.value } });
    expect(session.json()).toEqual({ configured: true, authenticated: true });
  });

  it('requires the CSRF header and an allowed origin for state changes', async () => {
    const admin = await server.admin();
    const noHeader = await admin({ method: 'PUT', url: '/api/admin/settings/features', headers: { 'x-gk-csrf': '0' }, payload: { value: {} } });
    expect(noHeader.statusCode).toBe(403);
    const evilOrigin = await admin({
      method: 'PUT', url: '/api/admin/settings/features', headers: { origin: 'https://evil.example', host: 'karaoke.example' }, payload: { value: {} },
    });
    expect(evilOrigin.statusCode).toBe(403);
    const sameOrigin = await admin({
      method: 'PUT', url: '/api/admin/settings/features', headers: { origin: 'https://karaoke.example', host: 'karaoke.example' }, payload: { value: {} },
    });
    expect(sameOrigin.statusCode).toBe(200);
  });

  it('logs out and invalidates the session', async () => {
    const login = await server.app.inject({ method: 'POST', url: '/api/admin/login', headers: { 'x-gk-csrf': '1' }, payload: { password: TEST_ADMIN_PASSWORD } });
    const token = login.cookies.find((c) => c.name === 'gk_admin')!.value;
    await server.app.inject({ method: 'POST', url: '/api/admin/logout', headers: { 'x-gk-csrf': '1' }, cookies: { gk_admin: token } });
    const after = await server.app.inject({ method: 'GET', url: '/api/admin/settings', cookies: { gk_admin: token } });
    expect(after.statusCode).toBe(401);
  });

  it('locks an address out after repeated failures', async () => {
    const isolated = await createTestServer();
    try {
      for (let i = 0; i < 5; i++) {
        const res = await isolated.app.inject({ method: 'POST', url: '/api/admin/login', headers: { 'x-gk-csrf': '1' }, payload: { password: `wrong-${i}` } });
        expect(res.statusCode).toBe(401);
      }
      const locked = await isolated.app.inject({ method: 'POST', url: '/api/admin/login', headers: { 'x-gk-csrf': '1' }, payload: { password: TEST_ADMIN_PASSWORD } });
      expect(locked.statusCode).toBe(429);
      expect(locked.json().error.code).toBe('ADMIN_LOCKED');
    } finally {
      await isolated.close();
    }
  });

  it('disables admin login when no password is configured', async () => {
    const open = await createTestServer({ env: { ADMIN_PASSWORD: '' } });
    try {
      const session = await open.app.inject({ method: 'GET', url: '/api/admin/session' });
      expect(session.json()).toEqual({ configured: false, authenticated: false });
      const login = await open.app.inject({ method: 'POST', url: '/api/admin/login', headers: { 'x-gk-csrf': '1' }, payload: { password: 'anything' } });
      expect(login.statusCode).toBe(503);
      expect(login.json().error.code).toBe('ADMIN_NOT_CONFIGURED');
    } finally {
      await open.close();
    }
  });
});

describe('M14 settings management [F-M14-02] [F-M14-03]', () => {
  it('lists settings with metadata', async () => {
    const admin = await server.admin();
    const res = await admin({ method: 'GET', url: '/api/admin/settings' });
    expect(res.statusCode).toBe(200);
    const keys = res.json().settings.map((s: { key: string }) => s.key);
    expect(keys).toContain('features');
    expect(keys).toContain('themes.config');
  });

  it('rejects invalid values without changing anything [F-M18-06]', async () => {
    const admin = await server.admin();
    const res = await admin({ method: 'PUT', url: '/api/admin/settings/features', payload: { value: { search: 'maybe' } } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
    expect(res.json().error.details[0].path).toBe('search');
    const config = await server.app.inject({ method: 'GET', url: '/api/config' });
    expect(config.json().features.search).toBe(true);
  });

  it('applies valid changes to the public config, records history, and restores defaults', async () => {
    const admin = await server.admin();
    const put = await admin({ method: 'PUT', url: '/api/admin/settings/features', payload: { value: { microphone: false }, note: 'disable mic' } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ usingDefault: false, updatedBy: 'admin', value: { microphone: false, search: true } });

    const config = await server.app.inject({ method: 'GET', url: '/api/config' });
    expect(config.json().features.microphone).toBe(false);

    const audit = await admin({ method: 'GET', url: '/api/admin/audit?target=features' });
    const entry = audit.json().entries[0];
    expect(entry).toMatchObject({ action: 'setting.update', target: 'features', actor: 'admin', note: 'disable mic' });
    expect(entry.after.microphone).toBe(false);

    const reset = await admin({ method: 'POST', url: '/api/admin/settings/features/reset' });
    expect(reset.json()).toMatchObject({ usingDefault: true, value: { microphone: true } });
    const after = await server.app.inject({ method: 'GET', url: '/api/config' });
    expect(after.json().features.microphone).toBe(true);
  });

  it('keeps serving defaults when a stored value is corrupt [F-M14-05]', async () => {
    await server.db.query(
      `INSERT INTO settings (key, value) VALUES ('themes.config', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ enabled: 'not-an-array', defaultSkin: 42 })],
    );
    server.ctx.settings.invalidate();
    const config = await server.app.inject({ method: 'GET', url: '/api/config' });
    expect(config.statusCode).toBe(200);
    expect(config.json().themes.defaultSkin).toBe('premium-dark');

    const admin = await server.admin();
    const meta = await admin({ method: 'GET', url: '/api/admin/settings/themes.config' });
    expect(meta.json().usingDefault).toBe(true);
    expect(meta.json().storedIssues.length).toBeGreaterThan(0);

    const resetAll = await admin({ method: 'POST', url: '/api/admin/settings/reset-all', payload: { confirm: 'RESET' } });
    expect(resetAll.statusCode).toBe(200);
    const clean = await admin({ method: 'GET', url: '/api/admin/settings/themes.config' });
    expect(clean.json().storedIssues).toEqual([]);
  });

  it('returns 404 for unknown setting keys [F-M18-06]', async () => {
    const admin = await server.admin();
    expect((await admin({ method: 'GET', url: '/api/admin/settings/nope' })).statusCode).toBe(404);
    expect((await admin({ method: 'PUT', url: '/api/admin/settings/__proto__', payload: { value: {} } })).statusCode).toBe(404);
  });
});

describe('M18 error log [F-M18-01]', () => {
  it('stores client error reports and shows them to the admin', async () => {
    const report = await server.app.inject({
      method: 'POST', url: '/api/errors',
      payload: { module: 'M03', code: 'PLAYER_EMBED_BLOCKED', message: 'embed blocked', context: { path: '/ko/', extra: { videoId: 'TESTVIDEO01' } } },
    });
    expect(report.statusCode).toBe(204);

    const admin = await server.admin();
    const list = await admin({ method: 'GET', url: '/api/admin/errors?source=client' });
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.entries[0]).toMatchObject({ source: 'client', module: 'M03', code: 'PLAYER_EMBED_BLOCKED', message: 'embed blocked' });
    expect(body.entries[0].context.extra.videoId).toBe('TESTVIDEO01');
    expect(body.stats.total).toBeGreaterThanOrEqual(1);

    const status = await admin({ method: 'GET', url: '/api/admin/status' });
    expect(status.json()).toMatchObject({ database: { ok: true }, environment: 'test' });
  });

  it('never stores secrets that slipped into a report', async () => {
    const report = await server.app.inject({
      method: 'POST', url: '/api/errors',
      payload: { message: 'join failed token=SUPERSECRETVALUE1', context: { stack: 'at ws https://x.test/ws?t=k3J9sLq0PzX81mNa72Bv5Q', extra: { note: 'key=abc123' } } },
    });
    expect(report.statusCode).toBe(204);
    const admin = await server.admin();
    const body = (await admin({ method: 'GET', url: '/api/admin/errors?source=client&limit=5' })).json();
    const stored = JSON.stringify(body.entries[0]);
    expect(stored).not.toContain('SUPERSECRETVALUE1');
    expect(stored).not.toContain('k3J9sLq0PzX81mNa72Bv5Q');
    expect(stored).not.toContain('abc123');
    expect(body.entries[0].message).toBe('join failed token=[redacted]');
  });

  it('rejects malformed and oversized reports [F-M18-06]', async () => {
    const empty = await server.app.inject({ method: 'POST', url: '/api/errors', payload: { message: '' } });
    expect(empty.statusCode).toBe(400);
    const huge = await server.app.inject({ method: 'POST', url: '/api/errors', payload: { message: 'x', context: { stack: 'y'.repeat(20_000) } } });
    expect([400, 413]).toContain(huge.statusCode);
  });
});

describe('M18 request limits [F-M18-05]', () => {
  it('limits API calls per client but never the pages and their files', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const webDir = mkdtempSync(join(tmpdir(), 'gk-web-'));
    mkdirSync(join(webDir, 'en'));
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>entry</title>');
    writeFileSync(join(webDir, 'en', 'index.html'), '<!doctype html><title>app</title>');
    const limited = await createTestServer({ env: { STATIC_WEB_DIR: webDir }, app: { rateLimitMax: 5 } });
    try {
      // A party on one Wi-Fi address opening the app at the same time: far more page loads than the API limit.
      for (let i = 0; i < 30; i += 1) {
        const page = await limited.app.inject({ method: 'GET', url: '/en/' });
        expect(page.statusCode).toBe(200);
      }
      const statuses: number[] = [];
      for (let i = 0; i < 7; i += 1) statuses.push((await limited.app.inject({ method: 'GET', url: '/api/health' })).statusCode);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
      const blocked = await limited.app.inject({ method: 'GET', url: '/api/health' });
      expect(blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED', retryable: true } });
      // …and the pages still open while the API is throttled.
      expect((await limited.app.inject({ method: 'GET', url: '/en/' })).statusCode).toBe(200);
    } finally {
      await limited.close();
      rmSync(webDir, { recursive: true, force: true });
    }
  });
});
