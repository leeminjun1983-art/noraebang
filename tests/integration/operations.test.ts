import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../apps/server/src/db';
import { MIGRATIONS, migrate } from '../../apps/server/src/db/migrations';
import { createTestServer } from '../support/server';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function startServer(env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.ts'], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', PGLITE_DIR: 'memory', PORT: '0', HOST: '127.0.0.1', LOG_LEVEL: 'silent', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done({ code: null, output });
    }, 20_000);
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timer);
      done({ code, output });
    });
  });
}

describe('M19 start-up checks [F-M19-04]', () => {
  it('the production server exits instead of starting without required settings', async () => {
    const { code, output } = await startServer({ NODE_ENV: 'production' });
    expect(code).toBe(1);
    expect(output).toMatch(/ADMIN_PASSWORD/);
    expect(output).toMatch(/Refusing to start/);
  });
});

describe('M19 database migrations [F-M19-05]', () => {
  it('are applied automatically, once, in order', async () => {
    const db = await createDb({ pgliteDir: 'memory' });
    try {
      expect(await migrate(db)).toEqual(MIGRATIONS.map((m) => m.id));
      expect(await migrate(db)).toEqual([]);
      const recorded = await db.query<{ id: string }>('SELECT id FROM schema_migrations ORDER BY id');
      expect(recorded.map((row) => row.id)).toEqual(MIGRATIONS.map((m) => m.id).sort());
      // The schema is usable straight away.
      await db.query(`INSERT INTO settings (key, value) VALUES ('probe', '{"ok":true}'::jsonb)`);
      expect(await db.query('SELECT key FROM settings')).toEqual([{ key: 'probe' }]);
    } finally {
      await db.close();
    }
  });

  it('a failing migration changes nothing and is retried on the next start', async () => {
    const db = await createDb({ pgliteDir: 'memory' });
    try {
      await migrate(db);
      const broken = [...MIGRATIONS, { id: '999_broken', sql: 'CREATE TABLE half_done (id integer); SELECT * FROM table_that_does_not_exist;' }];
      await expect(migrate(db, broken)).rejects.toThrow();
      const tables = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'half_done'`);
      expect(tables[0]?.n).toBe(0);
      const recorded = await db.query<{ id: string }>(`SELECT id FROM schema_migrations WHERE id = '999_broken'`);
      expect(recorded).toEqual([]);
      const fixed = [...MIGRATIONS, { id: '999_broken', sql: 'CREATE TABLE half_done (id integer);' }];
      expect(await migrate(db, fixed)).toEqual(['999_broken']);
    } finally {
      await db.close();
    }
  });
});

describe('M18 secrets stay on the server [F-M18-07]', () => {
  it('no API response contains the API key or the admin password', async () => {
    const apiKey = 'unit-test-api-key-not-a-real-one';
    const password = 'unit-test-admin-password';
    const server = await createTestServer({ env: { YOUTUBE_API_KEY: apiKey, ADMIN_PASSWORD: password, SEARCH_PROVIDER: 'youtube' } });
    try {
      const admin = await server.admin();
      const bodies: string[] = [];
      for (const url of ['/api/health', '/api/version', '/api/config']) bodies.push((await server.app.inject({ method: 'GET', url })).body);
      for (const url of ['/api/admin/status', '/api/admin/settings', '/api/admin/audit', '/api/admin/errors', '/api/admin/usage', '/api/admin/qa', '/api/admin/session']) {
        const response = await admin({ method: 'GET', url });
        expect(response.statusCode, url).toBe(200);
        bodies.push(response.body);
      }
      for (const body of bodies) {
        expect(body).not.toContain(apiKey);
        expect(body).not.toContain(password);
      }
    } finally {
      await server.close();
    }
  });
});

describe('M19 serving the exported apps [F-M19-01]', () => {
  it('the short address /tv opens the TV screen in the language of the visitor [F-M07-09]', async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const webDir = mkdtempSync(join(tmpdir(), 'gk-web-'));
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>app</title>');
    const server = await createTestServer({ env: { STATIC_WEB_DIR: webDir } });
    try {
      const open = (url: string, headers: Record<string, string>) => server.app.inject({ method: 'GET', url, headers });
      for (const url of ['/tv', '/tv/']) {
        const korean = await open(url, { 'accept-language': 'ko-KR,ko;q=0.9' });
        expect(korean.statusCode, url).toBe(302);
        expect(korean.headers.location, url).toBe('/ko/tv/');
        expect(korean.headers['cache-control']).toBe('no-store');
      }
      expect((await open('/tv', { 'accept-language': 'ko-KR', cookie: 'gk_locale=ja' })).headers.location).toBe('/ja/tv/');
      expect((await open('/', { 'accept-language': 'ko-KR' })).headers.location).toBe('/ko/');
    } finally {
      await server.close();
      rmSync(webDir, { recursive: true, force: true });
    }
  });

  it('sends pre-compressed files when the browser supports them and never lets pages go stale', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { brotliCompressSync, gzipSync } = await import('node:zlib');
    const webDir = mkdtempSync(join(tmpdir(), 'gk-web-'));
    const page = `<!doctype html><title>app</title>${'<p>hello karaoke</p>'.repeat(200)}`;
    const script = `console.info(${JSON.stringify('x'.repeat(4000))});`;
    mkdirSync(join(webDir, 'en'));
    mkdirSync(join(webDir, '_next/static/chunks'), { recursive: true });
    writeFileSync(join(webDir, 'index.html'), page);
    for (const [file, text] of [['en/index.html', page], ['_next/static/chunks/app.js', script]] as const) {
      writeFileSync(join(webDir, file), text);
      writeFileSync(join(webDir, `${file}.br`), brotliCompressSync(Buffer.from(text)));
      writeFileSync(join(webDir, `${file}.gz`), gzipSync(Buffer.from(text)));
    }
    const server = await createTestServer({ env: { STATIC_WEB_DIR: webDir } });
    try {
      const get = (url: string, encoding?: string) => server.app.inject({ method: 'GET', url, headers: encoding ? { 'accept-encoding': encoding } : {} });

      const brotli = await get('/en/', 'gzip, br');
      expect(brotli.statusCode).toBe(200);
      expect(brotli.headers['content-encoding']).toBe('br');
      expect(brotli.headers['content-type']).toMatch(/text\/html/);
      expect(brotli.headers['cache-control']).toBe('no-cache');
      expect(brotli.rawPayload.length).toBeLessThan(page.length / 4);

      const gzip = await get('/en/', 'gzip');
      expect(gzip.headers['content-encoding']).toBe('gzip');
      expect(gzip.headers['cache-control']).toBe('no-cache');

      // Old browsers and TVs without compression support still get the plain file.
      const plain = await get('/en/');
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(plain.body).toBe(page);
      expect(plain.headers['cache-control']).toBe('no-cache');

      // Fingerprinted files are cached for good, compressed or not.
      const chunk = await get('/_next/static/chunks/app.js', 'br');
      expect(chunk.headers['content-encoding']).toBe('br');
      expect(chunk.headers['content-type']).toMatch(/javascript/);
      expect(chunk.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    } finally {
      await server.close();
      rmSync(webDir, { recursive: true, force: true });
    }
  });
});
